import { describe, expect, it } from "vitest";

import { hasPage } from "@/lib/site/coverage";
import { SITE_PLATFORMS, type SitePath } from "@/lib/site/langs";

import nextConfig from "../../next.config";

// Addresses with pages under them and no index page of their own.
const NO_INDEX = ["/features", "/compare", "/answers"];

// /en/terms, /en/privacy and /en/data-deletion do not exist (the English originals are at /terms, /privacy and /data-deletion, the addresses
// the platforms have registered); they redirect there for good. The Kurdish and Arabic translations are real pages and are not redirected.
describe("the language-prefixed English legal addresses", () => {
  it("redirect permanently to the originals", async () => {
    const rules = await nextConfig.redirects!();
    for (const page of ["privacy", "terms", "data-deletion"]) {
      expect(rules).toContainEqual({ source: `/en/${page}`, destination: `/${page}`, permanent: true });
    }
  });

  it("leave the Kurdish and Arabic translations and every other page alone", async () => {
    const rules = await nextConfig.redirects!();
    const moved = rules.filter((r) => !/^\/(en|ku|ar)\/(features|compare|answers)$/.test(r.source));
    expect(moved.filter((r) => r.source.startsWith("/en/"))).toHaveLength(3);
    for (const r of moved) {
      expect(r.source).not.toMatch(/^\/(ku|ar)\//);
      expect(r.source).not.toMatch(/[(*:]/);
    }
  });

  it("a website page typed without its language goes to the saved language, else English, and never for good", async () => {
    const rules = await nextConfig.redirects!();
    const to = rules.filter((r) => r.source === "/pricing");
    expect(to.map((r) => [r.has?.[0]?.value, r.destination])).toEqual([["ckb", "/ku/pricing"], ["ar", "/ar/pricing"], ["es", "/es/pricing"], ["pt", "/pt/pricing"], [undefined, "/en/pricing"]]);
    expect(to.every((r) => "permanent" in r && r.permanent === false)).toBe(true);
    expect(rules).toContainEqual({ source: "/mcp.", destination: "/mcp", permanent: false });
  });
  it("honours the Spanish and Portuguese website choice as \"/\" does: only where that language has the page, and not in Iraq", async () => {
    const rules = await nextConfig.redirects!();
    for (const lang of ["es", "pt"] as const) {
      const chosen = rules.filter((r) => r.has?.[0]?.key === "gm_site" && r.has[0].value === lang);
      expect(chosen.map((r) => r.source)).toContain("/about");
      for (const r of chosen) {
        const page = NO_INDEX.includes(r.source) ? "/guides" : r.source;
        expect(r.destination).toBe(`/${lang}${page}`);
        expect(hasPage(lang, page as SitePath)).toBe(true);
        expect(r.missing).toEqual([{ type: "header", key: "cf-ipcountry", value: "IQ" }]);
      }
    }
  });

  it("sends /features, /compare and /answers, which have no page of their own, to the guides of the language", async () => {
    const rules = await nextConfig.redirects!();
    for (const source of NO_INDEX) {
      expect(rules.filter((r) => r.source === source).map((r) => r.destination)).toEqual(["/ku/guides", "/ar/guides", "/es/guides", "/pt/guides", "/en/guides"]);
      for (const lang of ["en", "ku", "ar", "es", "pt"]) expect(rules).toContainEqual({ source: `/${lang}${source}`, destination: `/${lang}/guides`, permanent: false });
    }
  });

  it("sends a platform page typed without its language to that page, not to a 404", async () => {
    const rules = await nextConfig.redirects!();
    for (const p of SITE_PLATFORMS) {
      expect(rules).toContainEqual({ source: `/mcp/${p}`, destination: `/en/mcp/${p}`, permanent: false });
    }
    // The server itself and its card are not moved.
    expect(rules.filter((r) => r.source === "/mcp" || r.source === "/mcp/server-card")).toEqual([]);
  });
});
