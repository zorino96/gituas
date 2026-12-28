// Spanish and Portuguese through the same loaders as the three full languages: their own files, every {token} filled, "US$".

import { describe, expect, it } from "vitest";

import { mcpFirstMonth, mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import { MCP_LATER_USD, MCP_USD, MCP_YEAR_PLAN } from "@/lib/billing/prices";
import { aeoFor } from "@/lib/site/aeo";
import { AEO_UI } from "@/lib/site/aeo-ui";
import type { AeoPageKey } from "@/lib/site/aeo-types";
import { CHROME } from "@/lib/site/chrome";
import { guideFor, guideSlugs, guideSlugsFor, guidesFor, landingFor, mcpHubFor, mcpPlatformFor, mcpUiFor } from "@/lib/site/content";
import { PARTIAL_LANGS, SITE_PLATFORMS } from "@/lib/site/langs";
import { numberIn, pricingFacts, usdIn } from "@/lib/site/pricing";

const ARABIC = /[\u0600-\u06FF]/;
// {n} and {platform} are filled by the page that shows the MCP words.
const leftover = (v: unknown) => (JSON.stringify(v).match(/\{[A-Za-z]+(?::[A-Z]+)?\}/g) ?? []).filter((t) => t !== "{n}" && t !== "{platform}");

describe("the partial languages' loaders and formats", () => {
  it("writes numbers and dollars their own way", () => {
    expect([numberIn("es", 3000), numberIn("pt", 3000), numberIn("es", 2.5), numberIn("pt", 2.5)]).toEqual(["3,000", "3.000", "2.5", "2,5"]);
    expect([usdIn("es", 9), usdIn("pt", 9)]).toEqual(["US$9", "US$9"]);
    expect([usdIn("en", 9), numberIn("en", 3000)]).toEqual(["$9", "3,000"]);
  });

  it("has the offer lines once, and the price pages use them", () => {
    for (const lang of PARTIAL_LANGS) {
      const num = (n: number) => numberIn(lang, n);
      const offer = mcpOfferLine(lang, num);
      const year = mcpYearLine(lang, num);
      expect(offer).toContain(usdIn(lang, MCP_USD.UNLIMITED!));
      expect(offer).toContain(usdIn(lang, MCP_LATER_USD));
      expect(year).toContain(usdIn(lang, MCP_USD[MCP_YEAR_PLAN]!));
      expect(mcpFirstMonth(lang, "US$4")).toContain("US$4");
      expect(ARABIC.test(offer + year + mcpFirstMonth(lang, "US$4"))).toBe(false);
      const said = JSON.stringify(CHROME[lang].pricing.faq(pricingFacts()));
      expect(said).toContain(offer);
      expect(said).toContain(year);
    }
  });

  it("reads each language's own copy with every token filled", () => {
    for (const lang of PARTIAL_LANGS) {
      const slugs = guideSlugsFor(lang);
      expect(slugs.length).toBeGreaterThanOrEqual(5);
      expect(guidesFor(lang).map((g) => g.slug)).toEqual(slugs);
      for (const slug of slugs) {
        expect(guideSlugs()).toContain(slug);
        expect(guideFor(lang, slug)!.title).not.toBe(guideFor("en", slug)!.title);
      }
      expect(guideFor(lang, guideSlugs()[0])).toBeNull();
      expect(landingFor(lang).h1).not.toBe(landingFor("en").h1);
      expect(AEO_UI[lang].guides).toBeTruthy();
      const keys: AeoPageKey[] = ["home", "pricing", "about", "connect-ai", "mcp", ...SITE_PLATFORMS.map((p) => `mcp/${p}` as const), ...slugs.map((s) => `guides/${s}` as const)];
      for (const key of keys) expect(aeoFor(lang, key).blocks.length, `${lang} ${key}`).toBeGreaterThan(0);
      expect(aeoFor(lang, "facts")).toEqual({ blocks: [] });
      const all = [landingFor(lang), guidesFor(lang), mcpHubFor(lang), mcpUiFor(lang), SITE_PLATFORMS.map((p) => mcpPlatformFor(lang, p)), keys.map((k) => aeoFor(lang, k))];
      expect(leftover(all), lang).toEqual([]);
    }
    expect(guideSlugsFor("en")).toEqual(guideSlugs());
    expect(guideSlugs().length).toBeGreaterThan(5);
  });
});
