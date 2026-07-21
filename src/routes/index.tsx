import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useState } from "react";

// ── Types ──────────────────────────────────────────────────────────────────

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

// ── Server function ────────────────────────────────────────────────────────

const searchBusinessGaps = createServerFn({ method: "POST" }).handler(
  async ({ data }: { data: { city: string } }) => {
    const city = (data as { city: string }).city.trim();
    if (!city) {
      throw new Error("Please enter a city name.");
    }

    // Graceful fallback when no API key is configured
    if (!process.env.OPENAI_API_KEY) {
      return getPlaceholderResults(city);
    }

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

    try {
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

      return parsed as SearchResults;
    } catch (err) {
      if (err instanceof SyntaxError) {
        console.error("JSON parse error:", err);
        throw new Error("Failed to parse results. Please try again.");
      }
      throw err;
    }
  }
);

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

// ── Page component ─────────────────────────────────────────────────────────

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const [city, setCity] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = city.trim();
    if (!trimmed) return;

    setLoading(true);
    setError(null);
    setResults(null);

    try {
      const data = await searchBusinessGaps({ data: { city: trimmed } });
      setResults(data);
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

  return (
    <div className="flex min-h-dvh flex-col">
      {/* ── Header ──────────────────────────────────────────────── */}
      <header className="border-b border-gray-200 bg-gray-950 text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <a href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <span className="text-emerald-400">⬡</span>
            Steal This Business
          </a>
          <span className="rounded-full bg-emerald-900 px-3 py-1 text-xs font-medium text-emerald-300">
            MVP
          </span>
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
          {!results && !loading && !error && (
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
