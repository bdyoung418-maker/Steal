import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

const getCountersFn = createServerFn({ method: "GET" }).handler(async () => {
  const { readCounters } = await import("../../lib/counters");
  return readCounters();
});

export const Route = createFileRoute("/api/counters")({
  loader: async () => {
    const counters = await getCountersFn();
    return new Response(JSON.stringify(counters), {
      headers: { "Content-Type": "application/json" },
    });
  },
  component: () => null,
});
