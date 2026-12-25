import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
// llms.txt lists the MCP tools, so the MCP tool modules load: stub what they reach for.
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import { MCP_YEAR_PRICE_LABEL, mcpPriceLabel } from "@/lib/billing/pay-link";
import { AI_USD, MCP_LATER_USD, MCP_USD, TOPUP_USD } from "@/lib/billing/prices";
import { planUnits, topUpUnits } from "@/lib/billing/units";
import { CHROME } from "@/lib/site/chrome";
import { landingFor } from "@/lib/site/content";
import { SITE_LANGS } from "@/lib/site/langs";
import { llmsFullTxt, llmsTxt } from "@/lib/site/llms";
import { fillFacts, moneyIn, numberIn, pricingFacts, usdIn } from "@/lib/site/pricing";
import { softwareApplication } from "@/lib/site/seo";
import { aiPlanFacts } from "@/lib/assistant/knowledge";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

// Owner rule (2026-12-06): every price is shown in US dollars only, for every user and language. A dinar amount, a
// dinar word beside a price or an exchange rate never appears in the copy below.
const DINAR = /IQD|dinar|دینار|دينار|1530|١٥٣٠/i;

describe("pricing facts are in dollars only", () => {
  it("carry no dinar amount and no rate", () => {
    const f = pricingFacts();
    expect(f).not.toHaveProperty("rate");
    for (const r of [...f.plans, ...f.mcp, ...f.topups]) expect(r).not.toHaveProperty("iqd");
  });

  it("label the monthly credit in units, rounded down", () => {
    const f = pricingFacts();
    for (const r of f.plans) expect(r.units).toEqual(planUnits(AI_PLAN_LIMITS[r.plan].aiUsd));
    const basic = f.plans.find((p) => p.plan === "BASIC")!;
    expect(basic.units).toEqual({ replies: 3000, videos: 25 });
    for (const t of f.topups) expect(t.units).toEqual(topUpUnits(t.usd));
  });
});

describe("the price line of the site", () => {
  it("is the dollar price in the language's words and digits", () => {
    expect(moneyIn("en", 19)).toBe("$19");
    expect(moneyIn("ku", 19)).toBe("١٩ دۆلار");
    expect(moneyIn("ar", 19)).toBe("١٩ دولاراً");
    expect(usdIn("ar", 9)).toBe("٩ دولارات");
  });

  it("is what the chrome writes for a price, and the pricing page has no dinar in any language", () => {
    const f = pricingFacts();
    for (const lang of SITE_LANGS) {
      const c = CHROME[lang].pricing;
      for (const r of f.plans.filter((p) => p.price > 0)) {
        expect(c.money(f, r.price), `${lang}/${r.plan}`).toBe(usdIn(lang, r.price));
        expect(c.faq(f)[0].a, `${lang}/${r.plan}`).toContain(usdIn(lang, r.price));
        expect(c.intro(f), `${lang}/${r.plan}`).toContain(usdIn(lang, r.price));
      }
      for (const t of f.topups) expect(c.topup.intro(f), `${lang}/${t.code}`).toContain(usdIn(lang, t.usd));
      const all = [c.metaDescription(f), c.intro(f), c.payBody, c.topup.intro(f), c.mcp.intro(f), ...c.notes(f), ...c.faq(f).flatMap((q) => [q.q, q.a])].join("\n");
      expect(all, lang).not.toMatch(DINAR);
      // Payment: dollars, with Wayl taking it.
      expect(c.payBody, lang).toContain("Wayl");
    }
  });

  it("states the credit as plain units in every language and never as dollars alone", () => {
    const f = pricingFacts();
    const basic = f.plans.find((p) => p.plan === "BASIC")!;
    for (const lang of SITE_LANGS) {
      const c = CHROME[lang].pricing;
      const cell = c.rows.perMonthCredit(c.credit(basic.units));
      expect(cell, lang).toContain(numberIn(lang, basic.units.replies));
      expect(cell, lang).toContain(numberIn(lang, basic.units.videos));
      expect(c.plans.BASIC.blurb(basic), lang).toContain(numberIn(lang, basic.units.replies));
      // The replies and videos are alternatives: the notes or the answer say so.
      const text = [...c.notes(f), ...c.faq(f).map((q) => q.a)].join(" ");
      expect(text, lang).toMatch(/not both|وليست معاً|نەک هەردووکیان|جێگرەوەی یەکترن/);
    }
    expect(CHROME.en.pricing.credit(basic.units)).toBe("about 3,000 AI replies or about 25 AI videos");
  });

  it("keeps the dollar price of every plan unchanged", () => {
    expect(AI_USD).toEqual({ BASIC: 9, PRO: 19, MAX: 39 });
    expect(MCP_USD).toEqual({ UNLIMITED: 4, UNLIMITED_YEAR: 110 });
    expect(TOPUP_USD).toEqual({ CREDITS_5: 5, CREDITS_10: 10, CREDITS_25: 25 });
  });
});

describe("the landing copy", () => {
  it("fills the dollar and unit tokens from the facts", () => {
    const f = pricingFacts();
    for (const lang of SITE_LANGS) {
      expect(fillFacts("{usd:PRO}", lang, f)).toBe(numberIn(lang, AI_USD.PRO));
      expect(fillFacts("{usd:MCP}", lang, f)).toBe(numberIn(lang, MCP_LATER_USD));
      expect(fillFacts("{topup:MIN} {topup:MAX}", lang, f)).toBe(`${numberIn(lang, 5)} ${numberIn(lang, 25)}`);
      expect(fillFacts("{replies:BASIC} {videos:BASIC}", lang, f)).toBe(`${numberIn(lang, 3000)} ${numberIn(lang, 25)}`);
      // The old dinar tokens are gone: they stay unfilled so a stray one is caught by the next test.
      expect(fillFacts("{iqd:PRO}", lang, f)).toBe("{iqd:PRO}");
    }
  });

  it("shows the dollar price and the units in the pricing section of every language, with no dinar", () => {
    for (const lang of SITE_LANGS) {
      const l = landingFor(lang);
      const text = l.pricing.title + l.pricing.intro + l.pricing.note + JSON.stringify(l.faq);
      expect(text, lang).toContain(numberIn(lang, AI_USD.BASIC));
      expect(text, lang).toContain(numberIn(lang, 3000));
      expect(text, lang).toContain(numberIn(lang, 25));
      expect(text, lang).not.toMatch(/\{[A-Za-z:]+\}/);
      expect(l.pricing.title + l.pricing.intro + l.pricing.note, lang).not.toMatch(DINAR);
      // The answer about using Gituas outside Iraq may say that Wayl charges in Iraqi dinar (owner decision 2026-12-12); no amount, no rate.
      expect(JSON.stringify(l.faq.filter((q) => /\$|دۆلار|دولار/.test(JSON.stringify(q)))), lang).not.toMatch(/IQD|\d\s*(dinar|دینار|دينار)|1530|١٥٣٠/i);
    }
  });
});

describe("llms.txt, structured data and the assistant's facts", () => {
  it("name only the dollar price, and keep the schema price in dollars", () => {
    const full = llmsFullTxt();
    const f = pricingFacts();
    for (const r of f.plans.filter((p) => p.price > 0)) expect(full).toContain(`${r.price} US dollars per month, including an AI credit`);
    expect(full).toContain("about 3,000 AI replies or about 25 AI videos");
    // The guides may talk about an ad budget in dinar; every line that names a plan or a price is dollars only.
    for (const text of [full, llmsTxt()]) expect(text.split(/\r?\n/).filter((l) => /US dollars|per month|Top-up pack|^- (Free|Basic|Pro|Max|MCP)/.test(l)).join(" | ")).not.toMatch(/dinar|IQD/i);
    const offers = (softwareApplication("en", landingFor("en"), f) as { offers: { offers: { price: string; priceCurrency: string; description: string }[] } }).offers.offers;
    for (const o of offers) {
      expect(o.priceCurrency).toBe("USD");
      expect(o.description).not.toMatch(DINAR);
    }
    expect(offers.filter((o) => o.price !== "0").length).toBeGreaterThan(0);
  });

  it("tell the assistant the dollar price and the units, never a dinar amount", () => {
    const facts = aiPlanFacts();
    expect(facts).toContain("about 3,000 AI replies or about 25 AI videos");
    expect(facts).toContain(`${AI_USD.BASIC} US dollars per workspace per month`);
    expect(facts).not.toMatch(/Iraqi dinar:|\d IQD|\d Iraqi dinar/);
  });

  it("tells an AI app the MCP price in dollars only", () => {
    expect(mcpPriceLabel(4)).toBe("$4 for the first month, then $10/month");
    expect(mcpPriceLabel(10)).toBe("$10/month");
    expect(MCP_YEAR_PRICE_LABEL).toBe("$110/year (one month free)");
  });
});
