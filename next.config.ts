import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
  // The server-side page renderer (src/lib/cards/server-render.ts, used by the Studio): both are loaded from
  // node_modules at run time, never bundled. @sparticuz/chromium finds its packed browser
  // next to its own files.
  serverExternalPackages: ["puppeteer-core", "@sparticuz/chromium"],
  // That packed browser (bin/*.br) is read from disk, not imported, so it is named here
  // for the routes that render a Studio page (src/lib/studio/jobs.ts). A new route that
  // imports the Studio's jobs or the renderer must be added here.
  // The English legal pages are the originals at /privacy, /terms and /data-deletion (registered with the platforms); there is no /en copy.
  // A link or a habit that adds the language to them lands on the original, for good. /ku/... and /ar/... are the real translations and stay.
  // Checked before the proxy, on every host; the query string is passed on, and the saved language (gm_lang) is not touched.
  async redirects() {
    return [
      { source: "/en/privacy", destination: "/privacy", permanent: true },
      { source: "/en/terms", destination: "/terms", permanent: true },
      { source: "/en/data-deletion", destination: "/data-deletion", permanent: true },
      // The Spanish and Portuguese website has no legal pages of its own: the English originals, not for good (a translation may follow).
      ...["es", "pt"].flatMap((l) => ["privacy", "terms", "data-deletion"].map((p) => ({ source: `/${l}/${p}`, destination: `/${p}`, permanent: false }))),
      // /features, /compare and /answers have pages under them and none of their own: the guides of that language.
      ...["en", "ku", "ar", "es", "pt"].flatMap((l) => ["features", "compare", "answers"].map((p) => ({ source: `/${l}/${p}`, destination: `/${l}/guides`, permanent: false }))),
      // Addresses people type by hand: a website page without its language (the saved language, else English), and the MCP address copied with the full stop of its sentence.
      ...["pricing", "about", "features", "guides", "connect-ai", "compare", "answers", "facts", ...["facebook", "instagram", "whatsapp", "tiktok", "youtube", "telegram"].map((p) => `mcp/${p}`)].flatMap((p) => {
        const page = ["features", "compare", "answers"].includes(p) ? "guides" : p;
        return [
          { source: `/${p}`, has: [{ type: "cookie" as const, key: "gm_lang", value: "ckb" }], destination: `/ku/${page}`, permanent: false },
          { source: `/${p}`, has: [{ type: "cookie" as const, key: "gm_lang", value: "ar" }], destination: `/ar/${page}`, permanent: false },
          // The Spanish and Portuguese website choice (gm_site), as "/" reads it (rootLang): not in Iraq, and only the pages they have.
          ...(p === "facts" ? [] : ["es", "pt"]).map((l) => ({
            source: `/${p}`, has: [{ type: "cookie" as const, key: "gm_site", value: l }], missing: [{ type: "header" as const, key: "cf-ipcountry", value: "IQ" }], destination: `/${l}/${page}`, permanent: false,
          })),
          { source: `/${p}`, destination: `/en/${page}`, permanent: false },
        ];
      }),
      { source: "/mcp.", destination: "/mcp", permanent: false },
    ];
  },
  // The website's pages say which language they are in with a header too (Bing reads it; the document element
  // belongs to the one root layout). Files and API routes are not touched.
  async headers() {
    return [
      // Every route: no framing (nothing in the app is embedded in an iframe), HTTPS only, no MIME sniffing.
      // The CSP carries frame-ancestors only: a script/style CSP would break the app.
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      { source: "/en/:path*", headers: [{ key: "Content-Language", value: "en" }] },
      { source: "/ku/:path*", headers: [{ key: "Content-Language", value: "ckb" }] },
      { source: "/ar/:path*", headers: [{ key: "Content-Language", value: "ar" }] },
      { source: "/es/:path*", headers: [{ key: "Content-Language", value: "es-419" }] },
      { source: "/pt/:path*", headers: [{ key: "Content-Language", value: "pt-BR" }] },
      // Share pictures and brand files: a file keeps its name for a week at least. (Names are versioned by hand when a picture changes; Facebook and others re-fetch on their own schedule.)
      { source: "/og/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=604800, immutable" }] },
      { source: "/brand/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=604800, immutable" }] },
    ];
  },
  outputFileTracingIncludes: {
    "/api/cron/scheduled": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/webhooks/higgsfield": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/app/studio": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
