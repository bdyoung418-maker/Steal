import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import type { ReactNode } from "react";

import appCss from "~/styles/app.css?url";

// ── Server functions ──────────────────────────────────────────────────────────

const incrementPageViewFn = createServerFn({ method: "POST" }).handler(
  async () => {
    const { incrementPageViews } = await import("../lib/counters");
    return incrementPageViews();
  }
);

// ── Route ─────────────────────────────────────────────────────────────────────

export const Route = createRootRoute({
  loader: async () => {
    const counters = await incrementPageViewFn();
    return { counters };
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      {
        title: "Steal This Business — Find proven businesses missing in your city",
      },
      {
        name: "description",
        content:
          "Type any city. Find proven businesses from other markets that don't exist there yet. Stop guessing what business to start.",
      },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  notFoundComponent: () => <div>Page not found</div>,
  component: RootComponent,
});

function RootComponent() {
  return (
    <RootDocument>
      <Outlet />
    </RootDocument>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="bg-gray-50 text-gray-900 antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}
