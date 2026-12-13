import { createFileRoute } from "@tanstack/react-router";

/** Stable, public 1200×630 homepage share image. No database or matchup dependency. */
export const Route = createFileRoute("/api/public/og/home")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async () => {
        try {
          const { renderHomeCard } = await import("@/lib/og/render.server");
          const png = await renderHomeCard();
          return new Response(png as BodyInit, {
            headers: {
              "Content-Type": "image/png",
              "Cache-Control": "public, max-age=3600, s-maxage=86400",
              "Content-Disposition": 'inline; filename="tugg-home.png"',
            },
          });
        } catch (e) {
          console.error("homepage share image failed", e instanceof Error ? e.message : e);
          return new Response("Image unavailable", {
            status: 500,
            headers: { "Cache-Control": "no-store" },
          });
        }
      },
    },
  },
});
