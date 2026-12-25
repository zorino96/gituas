// One date for the public site (CONTENT_UPDATED), and one set of credit numbers (planUnits): the facts, MCP and pricing pages
// must not carry a hand-typed date or a typed credit number that can drift from the code.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planUnits } from "@/lib/billing/units";
import { mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { CHROME } from "@/lib/site/chrome";
import { CONTENT_UPDATED, FACTS_UPDATED, factsFor, landingFor, MCP_UPDATED, mcpHubFor, mcpPlatformFor } from "@/lib/site/content";
import { SITE_LANGS } from "@/lib/site/langs";
import { SITE_PAGES } from "@/lib/site/pages";
import { fillFacts, numberIn, pricingFacts } from "@/lib/site/pricing";

describe("one content date", () => {
  it("is a real ISO date", () => {
    expect(CONTENT_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("is not older than the last change of the public numbers", () => {
    expect(CONTENT_UPDATED >= "2026-12-26").toBe(true);
  });

  it("is the date of the facts page, the MCP pages and the home, pricing, MCP and facts entries of the sitemap", () => {
    expect(FACTS_UPDATED).toBe(CONTENT_UPDATED);
    expect(MCP_UPDATED).toBe(CONTENT_UPDATED);
    for (const path of ["", "/pricing", "/mcp", "/facts"]) {
      expect(SITE_PAGES.find((p) => p.path === path)?.updated, path || "/").toBe(CONTENT_UPDATED);
    }
  });

  it("is not typed a second time in facts.json or mcp.json", () => {
    for (const file of ["facts", "mcp"]) {
      const json = JSON.parse(readFileSync(`src/lib/site/content/${file}.json`, "utf8")) as Record<string, unknown>;
      expect(json.updated, file).toBeUndefined();
    }
  });
});

describe("the MCP offer sentences", () => {
  it("are on the facts page and the MCP pages in every language, written by code", () => {
    for (const lang of SITE_LANGS) {
      const num = (n: number) => numberIn(lang, n);
      const facts = JSON.stringify(factsFor(lang, 1));
      const hub = JSON.stringify(mcpHubFor(lang));
      expect(facts, lang).toContain(mcpOfferLine(lang, num));
      expect(facts, lang).toContain(mcpYearLine(lang, num));
      expect(hub, lang).toContain(mcpOfferLine(lang, num));
      expect(hub, lang).toContain(mcpYearLine(lang, num));
      expect(facts, lang).not.toMatch(/\{mcp(Offer|Year)\}/);
    }
  });

  it("never says four dollars a month", () => {
    for (const lang of SITE_LANGS) {
      expect(JSON.stringify(factsFor(lang, 1)) + JSON.stringify(mcpHubFor(lang)) + JSON.stringify(mcpPlatformFor(lang, "facebook"))).not.toMatch(/\$4 a month/i);
    }
  });
});

describe("credit numbers on the public pages", () => {
  const plans = ["BASIC", "PRO", "MAX"] as const;

  it("are filled from planUnits of each plan's credit, in every language", () => {
    for (const lang of SITE_LANGS) {
      for (const p of plans) {
        const u = planUnits(AI_PLAN_LIMITS[p].aiUsd);
        expect(fillFacts(`{replies:${p}}|{videos:${p}}|{ai:${p}}`, lang), `${lang} ${p}`).toBe(`${numberIn(lang, u.replies)}|${numberIn(lang, u.videos)}|${numberIn(lang, AI_PLAN_LIMITS[p].aiUsd)}`);
      }
    }
  });

  it("appear in the facts, landing and pricing text of each language, with no token left", () => {
    const f = pricingFacts();
    for (const lang of SITE_LANGS) {
      const l = landingFor(lang);
      const c = CHROME[lang].pricing;
      const text = [JSON.stringify(factsFor(lang, 1)), JSON.stringify(l.pricing), JSON.stringify(l.faq), c.intro(f), ...c.faq(f).map((q) => q.a), ...c.notes(f)].join(" ");
      expect(text, lang).not.toMatch(/\{[A-Za-z:]+\}/);
      for (const p of plans) {
        const u = planUnits(AI_PLAN_LIMITS[p].aiUsd);
        expect(text, `${lang} ${p} replies`).toContain(numberIn(lang, u.replies));
        expect(text, `${lang} ${p} videos`).toContain(numberIn(lang, u.videos));
      }
    }
  });

  it("are never typed as digits next to the words replies or videos in the copy source", () => {
    for (const file of ["facts", "landing"]) {
      const raw = readFileSync(`src/lib/site/content/${file}.json`, "utf8");
      expect(raw, file).not.toMatch(/about \d[\d,]* (AI )?(replies|videos)/i);
    }
  });
});
