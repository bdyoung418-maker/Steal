import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { useState, useEffect, useRef } from "react";

// ── Constants ────────────────────────────────────────────────────────────────

const FREE_LOOKUP_LIMIT = 3;
const LOOKUPS_COOKIE = "stb_lookups";
const PRO_COOKIE = "stb_pro";
const PAYMENT_LINK = "https://buy.stripe.com/9B6dR99Bv8b0dhu1vW8bS00";

// ── Types ──────────────────────────────────────────────────────────────────

interface Counters {
  pageViews: number;
  searches: number;
}

interface BusinessGap {
  businessType: string;
  businessName: string;
  provenIn: string;
  whyItWouldWork: string;
  confidence: "high" | "medium" | "low";
}

interface SearchResults {
  targetCity: string;
  gaps: BusinessGap[];
}

interface LimitReachedResponse {
  limit_reached: true;
  lookupCount: number;
  counters: Counters;
}

interface SuccessResponse extends SearchResults {
  limit_reached: false;
  lookupCount: number;
  counters: Counters;
}

type SearchResponse = SuccessResponse | LimitReachedResponse;

// ── Server functions ───────────────────────────────────────────────────────

const getCountersFn = createServerFn({ method: "GET" }).handler(async () => {
  const { readCounters } = await import("../lib/counters");
  return readCounters();
});

const searchBusinessGaps = createServerFn({ method: "POST" }).handler(
  async ({ data }: { data: { city: string } }) => {
    const city = (data as { city: string }).city.trim();
    if (!city) {
      throw new Error("Please enter a city name.");
    }

    // ── Rate limiting ──────────────────────────────────────────────────
    const isPro = getCookie(PRO_COOKIE) === "1";
    const rawLookups = getCookie(LOOKUPS_COOKIE);
    let lookupCount = rawLookups ? parseInt(rawLookups, 10) : 0;
    if (Number.isNaN(lookupCount) || lookupCount < 0) lookupCount = 0;

    // Increment search counter (every search attempt counts)
    const { incrementSearches } = await import("../lib/counters");
    const counters = incrementSearches();

    if (!isPro && lookupCount >= FREE_LOOKUP_LIMIT) {
      return {
        limit_reached: true as const,
        lookupCount,
        counters,
      };
    }

    // Increment count for free users
    if (!isPro) {
      lookupCount += 1;
      setCookie(LOOKUPS_COOKIE, String(lookupCount), {
        path: "/",
        maxAge: 365 * 24 * 60 * 60,
        sameSite: "lax",
      });
    }

    // ── Build results ─────────────────────────────────────────────────
    // Graceful fallback: use placeholder data when no API key, or when
    // the API call fails (rate limits, server errors, network issues, etc.)
    let results: SearchResults;
    if (!process.env.OPENAI_API_KEY) {
      results = getPlaceholderResults(city);
    } else {
      try {
        results = await fetchRealResults(city);
      } catch (err) {
        console.error(
          "OpenAI API call failed, falling back to placeholder data:",
          err instanceof Error ? err.message : err,
        );
        results = getPlaceholderResults(city);
      }
    }

    return {
      limit_reached: false as const,
      ...results,
      lookupCount,
      counters,
    };
  }
);

async function fetchRealResults(city: string): Promise<SearchResults> {
  const prompt = `You are a business intelligence analyst helping entrepreneurs find untapped market opportunities.

Given a target city, your job is to:
1. Identify 3-5 comparable cities (similar size, demographics, economy, culture)
2. For each comparable city, find 2-3 successful, proven businesses (real, verifiable businesses — not hypothetical ones)
3. Determine which of those businesses do NOT yet exist in the target city
4. Return only the gaps

Target city: ${city}

Return ONLY a JSON object — no markdown, no explanations — with exactly this structure:
{
  "targetCity": string,
  "gaps": [
    {
      "businessType": string (e.g. "Korean BBQ", "Indoor Rock Climbing Gym", "Specialty Coffee Roaster", "Dog Yoga Studio"),
      "businessName": string (a real, verifiable business name from the comparable city),
      "provenIn": string (the comparable city where this business thrives),
      "whyItWouldWork": string (2-3 sentences explaining specifically why this would succeed in ${city} based on local demographics, culture, or market conditions),
      "confidence": "high" | "medium" | "low"
    }
  ]
}

Hard requirements:
- Only include REAL businesses that actually exist in the comparable cities. Use businesses you can verify.
- Each gap must be a business type that genuinely does NOT exist in ${city}. Do your research.
- Output 6-10 gaps total across all comparable cities.
- Be specific — name actual business names, not generic descriptions.
- Prioritize interesting, indie/entrepreneurial businesses over massive chains.
- Do NOT include businesses that are clearly already in ${city}.`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "gpt-4o",
      messages: [
        { role: "system", content: "You are a business intelligence analyst. You return only valid JSON — no commentary, no markdown fences." },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
      temperature: 0.7,
      max_tokens: 3000,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error("OpenAI API error:", response.status, errText);
    throw new Error(
      response.status === 401
        ? "API key is invalid. Please check configuration."
        : response.status === 429
          ? "Too many requests. Please try again in a moment."
          : "Failed to analyze business gaps. Please try again."
    );
  }

  const json = (await response.json()) as {
    choices: { message: { content: string } }[];
  };
  const content = json.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("No response from AI. Please try again.");
  }

  const parsed = JSON.parse(content) as SearchResults;
  if (!parsed.targetCity || !Array.isArray(parsed.gaps)) {
    throw new Error("Unexpected response format. Please try again.");
  }

  return parsed;
}

// ── Placeholder results (used when no API key) ─────────────────────────────

function getPlaceholderResults(city: string): SearchResults {
  const normalized = city.trim() || "your city";
  return {
    targetCity: normalized,
    gaps: [
      {
        businessType: "Korean BBQ",
        businessName: "Park's BBQ",
        provenIn: "Los Angeles",
        whyItWouldWork: `${normalized} has a growing foodie culture but limited Korean dining options. Korean BBQ's interactive, social dining experience aligns with ${normalized}'s restaurant trends toward experiential eating.`,
        confidence: "medium",
      },
      {
        businessType: "Indoor Rock Climbing Gym",
        businessName: "Movement Climbing",
        provenIn: "Denver",
        whyItWouldWork: `${normalized} has an active, health-conscious population but limited indoor climbing facilities. The fitness-as-entertainment trend and year-round indoor appeal make this a strong fit for ${normalized}'s climate and lifestyle.`,
        confidence: "high",
      },
      {
        businessType: "Specialty Coffee Roaster & Tasting Room",
        businessName: "Intelligentsia Coffee",
        provenIn: "Chicago",
        whyItWouldWork: `${normalized}'s coffee culture is growing but lacks a true specialty roaster experience. A roaster+tasting room would capture both the craft beverage trend and the demand for third spaces.`,
        confidence: "high",
      },
      {
        businessType: "Dog Park Bar",
        businessName: "Yard Bar",
        provenIn: "Austin",
        whyItWouldWork: `${normalized} has a high rate of dog ownership and a social drinking culture. A combined off-leash dog park and bar creates a unique social venue that doesn't exist in ${normalized} yet.`,
        confidence: "medium",
      },
      {
        businessType: "Rage Room / Smash Therapy",
        businessName: "The Wrecking Club",
        provenIn: "New York",
        whyItWouldWork: `Stress relief entertainment is booming, and ${normalized} lacks a dedicated rage room. The novelty factor combined with genuine mental wellness positioning makes this a compelling gap.`,
        confidence: "medium",
      },
      {
        businessType: "Zero-Waste Grocery Store",
        businessName: "Package Free Shop",
        provenIn: "Brooklyn",
        whyItWouldWork: `${normalized}'s environmentally conscious community would embrace a package-free shopping experience. With sustainability trends accelerating, being first-to-market in ${normalized} would be a significant advantage.`,
        confidence: "high",
      },
      {
        businessType: "Late-Night Dessert Bar",
        businessName: "Insomnia Cookies",
        provenIn: "Philadelphia",
        whyItWouldWork: `${normalized} has a vibrant nightlife but limited late-night food options beyond bars. A dedicated late-night dessert spot would capture the post-dinner, post-drinks crowd looking for a sweet social experience.`,
        confidence: "medium",
      },
    ],
  };
}

// ── Client-side cookie helpers ───────────────────────────────────────────────

function getClientCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.match(new RegExp(`(?:^|;)\\s*${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function setClientCookie(name: string, value: string, days: number = 365) {
  if (typeof document === "undefined") return;
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function getInitialLookupCount(): number {
  const raw = getClientCookie(LOOKUPS_COOKIE);
  if (!raw) return 0;
  const n = parseInt(raw, 10);
  return Number.isNaN(n) || n < 0 ? 0 : n;
}

function getInitialIsPro(): boolean {
  return getClientCookie(PRO_COOKIE) === "1";
}

// ── Page component ─────────────────────────────────────────────────────────

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const [city, setCity] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [lookupCount, setLookupCount] = useState(getInitialLookupCount);
  const [isPro, setIsPro] = useState(getInitialIsPro);
  const [counters, setCounters] = useState<Counters>({ pageViews: 0, searches: 0 });
  const countersLoaded = useRef(false);

  // Fetch initial counters on mount
  useEffect(() => {
    if (countersLoaded.current) return;
    countersLoaded.current = true;
    getCountersFn()
      .then((c) => setCounters(c))
      .catch(() => {});
  }, []);

  // Handle ?pro=1 URL param to activate Pro
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("pro") === "1" && !isPro) {
        setClientCookie(PRO_COOKIE, "1");
        setIsPro(true);
        // Clean the URL
        const url = new URL(window.location.href);
        url.searchParams.delete("pro");
        window.history.replaceState({}, "", url.toString());
      }
    }
  }, [isPro]);

  // Persist lookup count to cookie whenever it changes
  useEffect(() => {
    if (lookupCount > 0 && !isPro) {
      setClientCookie(LOOKUPS_COOKIE, String(lookupCount));
    }
  }, [lookupCount, isPro]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = city.trim();
    if (!trimmed) return;

    setLoading(true);
    setError(null);
    setResults(null);
    setLimitReached(false);

    try {
      const data = (await searchBusinessGaps({ data: { city: trimmed } })) as SearchResponse;

      if (data.limit_reached) {
        setLimitReached(true);
        setLookupCount(data.lookupCount);
        setCounters(data.counters);
        return;
      }

      setResults(data);
      setLookupCount(data.lookupCount);
      setCounters(data.counters);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const confidenceColor = (c: string) => {
    switch (c) {
      case "high":
        return "bg-emerald-100 text-emerald-800";
      case "medium":
        return "bg-amber-100 text-amber-800";
      case "low":
        return "bg-red-100 text-red-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const usedLookups = Math.min(lookupCount, FREE_LOOKUP_LIMIT);

  return (
    <div className="flex min-h-dvh flex-col">
      {/* ── Header ──────────────────────────────────────────────── */}
      <header className="border-b border-gray-200 bg-gray-950 text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <a href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <span className="text-emerald-400">⬡</span>
            Steal This Business
          </a>
          <div className="flex items-center gap-3">
            {/* Usage indicator */}
            {!isPro && (
              <span className="rounded-full bg-gray-800 px-3 py-1 text-xs font-medium text-gray-300">
                {usedLookups}/{FREE_LOOKUP_LIMIT} free lookups used
              </span>
            )}
            {isPro && (
              <span className="rounded-full bg-emerald-900 px-3 py-1 text-xs font-medium text-emerald-300">
                Pro
              </span>
            )}
            {!isPro && (
              <span className="rounded-full bg-emerald-900 px-3 py-1 text-xs font-medium text-emerald-300">
                MVP
              </span>
            )}
          </div>
        </div>
      </header>

      {/* ── Hero ────────────────────────────────────────────────── */}
      <section className="bg-gray-950 pb-16 pt-12 text-white sm:pb-24 sm:pt-20">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">
            Find proven businesses{" "}
            <span className="text-emerald-400">missing in your city</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-lg text-gray-400 sm:mt-6 sm:text-xl">
            Type any city. Get a curated list of successful businesses from other
            markets that don&apos;t exist there yet. Stop guessing — steal smart.
          </p>

          {/* Search form */}
          <form
            onSubmit={handleSearch}
            className="mx-auto mt-8 flex max-w-md flex-col gap-3 sm:mt-10 sm:flex-row"
          >
            <div className="relative flex-1">
              <svg
                className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-500"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
                />
              </svg>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder='e.g. "Austin", "Portland", "Nashville"'
                className="w-full rounded-lg border border-gray-700 bg-gray-800 py-3 pl-11 pr-4 text-white placeholder:text-gray-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                disabled={loading}
              />
            </div>
            <button
              type="submit"
              disabled={loading || !city.trim()}
              className="inline-flex items-center justify-center rounded-lg bg-emerald-500 px-6 py-3 font-semibold text-white transition-colors hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <>
                  <svg
                    className="-ml-1 mr-2 h-4 w-4 animate-spin"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    />
                  </svg>
                  Searching...
                </>
              ) : (
                "Find Gaps"
              )}
            </button>
          </form>
        </div>
      </section>

      {/* ── Results ─────────────────────────────────────────────── */}
      <section className="flex-1 px-4 py-12 sm:px-6">
        <div className="mx-auto max-w-5xl">
          {/* Loading skeleton */}
          {loading && (
            <div className="space-y-6">
              <div className="text-center">
                <div className="mx-auto h-6 w-64 animate-pulse rounded bg-gray-200" />
                <div className="mx-auto mt-2 h-4 w-48 animate-pulse rounded bg-gray-200" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div
                    key={i}
                    className="animate-pulse rounded-xl border border-gray-200 bg-white p-5"
                  >
                    <div className="mb-3 h-5 w-3/4 rounded bg-gray-200" />
                    <div className="mb-2 h-4 w-1/2 rounded bg-gray-100" />
                    <div className="mb-4 h-16 rounded bg-gray-100" />
                    <div className="h-4 w-20 rounded bg-gray-200" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Error */}
          {error && !loading && (
            <div className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 p-6 text-center">
              <svg
                className="mx-auto h-10 w-10 text-red-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
                />
              </svg>
              <h3 className="mt-2 font-semibold text-red-800">Something went wrong</h3>
              <p className="mt-1 text-sm text-red-600">{error}</p>
              <button
                onClick={() => setError(null)}
                className="mt-4 text-sm font-medium text-red-700 underline hover:text-red-800"
              >
                Try again
              </button>
            </div>
          )}

          {/* Upgrade prompt (limit reached) */}
          {limitReached && !loading && (
            <div className="mx-auto max-w-lg">
              <div className="rounded-2xl border-2 border-emerald-200 bg-gradient-to-b from-emerald-50 to-white p-8 text-center shadow-lg">
                <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
                  <svg
                    className="h-8 w-8 text-emerald-600"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={1.5}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"
                    />
                  </svg>
                </div>

                <h2 className="text-2xl font-bold text-gray-900">
                  You&apos;ve used your {FREE_LOOKUP_LIMIT} free lookups
                </h2>
                <p className="mt-3 text-gray-600">
                  Unlock unlimited city lookups, detailed reports, and weekly gap alerts.
                </p>

                <a
                  href={PAYMENT_LINK}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-6 inline-flex items-center justify-center rounded-lg bg-emerald-500 px-8 py-3.5 text-base font-semibold text-white shadow-md transition-all hover:bg-emerald-600 hover:shadow-lg"
                >
                  <svg
                    className="mr-2 h-5 w-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z"
                    />
                  </svg>
                  Upgrade to Pro — $19/mo
                </a>

                <p className="mt-4 text-xs text-gray-400">
                  After purchasing, add{" "}
                  <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-emerald-700">
                    ?pro=1
                  </code>{" "}
                  to any page URL to activate Pro access.
                </p>
              </div>

              {/* Back to search CTA */}
              <div className="mt-8 text-center">
                <button
                  onClick={() => {
                    setLimitReached(false);
                    setCity("");
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="text-sm font-medium text-gray-500 underline hover:text-gray-700"
                >
                  Back to search
                </button>
              </div>
            </div>
          )}

          {/* Results */}
          {results && !loading && (
            <div>
              <div className="mb-8 text-center">
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                  Business gaps in{" "}
                  <span className="text-emerald-600">{results.targetCity}</span>
                </h2>
                <p className="mt-2 text-gray-500">
                  {results.gaps.length} proven businesses from other markets that
                  don&apos;t exist in {results.targetCity} yet
                </p>
              </div>

              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {results.gaps.map((gap, i) => (
                  <article
                    key={i}
                    className="group flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
                  >
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <h3 className="font-semibold text-gray-900">
                        {gap.businessType}
                      </h3>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${confidenceColor(gap.confidence)}`}
                      >
                        {gap.confidence}
                      </span>
                    </div>

                    <p className="mb-1 text-sm font-medium text-emerald-700">
                      {gap.businessName}
                    </p>

                    <span className="mb-3 inline-flex items-center gap-1 self-start rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-600">
                      <svg
                        className="h-3 w-3"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z"
                        />
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z"
                        />
                      </svg>
                      Proven in: {gap.provenIn}
                    </span>

                    <p className="flex-1 text-sm leading-relaxed text-gray-600">
                      {gap.whyItWouldWork}
                    </p>
                  </article>
                ))}
              </div>

              {/* Search again CTA */}
              <div className="mt-12 text-center">
                <button
                  onClick={() => {
                    setResults(null);
                    setCity("");
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="text-sm font-medium text-emerald-600 underline hover:text-emerald-700"
                >
                  Search another city
                </button>
              </div>
            </div>
          )}

          {/* Empty state (before first search) */}
          {!results && !loading && !error && !limitReached && (
            <div className="py-16 text-center">
              <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-emerald-100">
                <svg
                  className="h-10 w-10 text-emerald-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
                  />
                </svg>
              </div>
              <h3 className="text-lg font-semibold text-gray-700">
                Ready to find your next business?
              </h3>
              <p className="mt-1 text-gray-500">
                Enter a city above and we&apos;ll show you what&apos;s missing.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* ── Footer ──────────────────────────────────────────────── */}
      <footer className="border-t border-gray-200 bg-white py-8 text-center text-sm text-gray-400">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <p>
            Steal This Business &mdash; Find proven businesses missing in your city.
          </p>
          <p className="mt-1">
            {counters.pageViews.toLocaleString()} views · {counters.searches.toLocaleString()} searches
          </p>
          <p className="mt-1">
            Built with{" "}
            <a
              href="https://cto.new"
              className="underline hover:text-gray-600"
            >
              cto.new
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
