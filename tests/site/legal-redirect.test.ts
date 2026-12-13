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
    expect(rules).toHaveLength(3);
    for (const r of rules) {
      expect(r.source.startsWith("/en/")).toBe(true);
      expect(r.source).not.toMatch(/[(*:]/);
    }
  });
});
