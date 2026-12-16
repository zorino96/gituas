import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";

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
    expect(rules.filter((r) => r.source.startsWith("/en/"))).toHaveLength(3);
    for (const r of rules) {
      expect(r.source).not.toMatch(/^\/(ku|ar)\//);
      expect(r.source).not.toMatch(/[(*:]/);
    }
  });

  it("a website page typed without its language goes to the saved language, else English, and never for good", async () => {
    const rules = await nextConfig.redirects!();
    const to = rules.filter((r) => r.source === "/pricing");
    expect(to.map((r) => [r.has?.[0]?.value, r.destination])).toEqual([["ckb", "/ku/pricing"], ["ar", "/ar/pricing"], [undefined, "/en/pricing"]]);
    expect(to.every((r) => "permanent" in r && r.permanent === false)).toBe(true);
    expect(rules).toContainEqual({ source: "/mcp.", destination: "/mcp", permanent: false });
  });
});
