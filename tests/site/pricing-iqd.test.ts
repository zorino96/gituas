import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { AI_USD, MCP_USD, priceFor, TOPUP_USD, usdToIqd } from "@/lib/billing/prices";
import { unitsFor } from "@/lib/billing/units";
import { CHROME } from "@/lib/site/chrome";
import { landingFor } from "@/lib/site/content";
import { SITE_LANGS } from "@/lib/site/langs";
import { llmsFullTxt } from "@/lib/site/llms";
import { fillFacts, iqdIn, moneyIn, moneyParts, numberIn, pricingFacts } from "@/lib/site/pricing";
import { softwareApplication } from "@/lib/site/seo";
import { aiPlanFacts } from "@/lib/assistant/knowledge";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

const RATES = [1530, 1400];

describe("pricing facts in dinar", () => {
  it("carry the rate and the dinar a checkout charges, for every plan, pack and the MCP plan, at two rates", () => {
    for (const rate of RATES) {
      const f = pricingFacts(rate);
      expect(f.rate).toBe(rate);
      for (const r of f.plans.filter((p) => p.price > 0)) expect(r.iqd, `${r.plan}@${rate}`).toBe(priceFor("AI", r.plan, rate));
      expect(f.plans[0].iqd).toBe(0);
      for (const t of f.topups) expect(t.iqd, `${t.code}@${rate}`).toBe(priceFor("CREDITS", t.code, rate));
      expect(f.mcp[1].iqd).toBe(priceFor("MCP", "UNLIMITED", rate));
      expect(f.mcp[0].iqd).toBe(0);
    }
  });

  it("read the server's rate (USD_IQD_RATE), never a typed 1530", () => {
    vi.stubEnv("USD_IQD_RATE", "1400");
    try {
      const f = pricingFacts();
      expect(f.rate).toBe(1400);
      expect(f.plans.find((p) => p.plan === "PRO")!.iqd).toBe(usdToIqd(AI_USD.PRO, 1400));
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("label the monthly credit in units, rounded down", () => {
    const f = pricingFacts(1530);
    for (const r of f.plans) expect(r.units).toEqual(unitsFor(AI_PLAN_LIMITS[r.plan].aiUsd));
    const basic = f.plans.find((p) => p.plan === "BASIC")!;
    expect(basic.units).toEqual({ replies: 1666, videos: 32 });
    for (const t of f.topups) expect(t.units).toEqual(unitsFor(t.usd));
  });
});

describe("the price line of the site", () => {
  it("is the dinar first, the dollar price beside it, in the digits of the page's language", () => {
    expect(moneyIn("en", 19, 1530)).toBe("29,250 IQD ($19)");
    expect(moneyIn("ku", 19, 1530)).toBe("٢٩٬٢٥٠ دینار (١٩ دۆلار)");
    expect(moneyIn("ar", 19, 1530)).toBe("٢٩٬٢٥٠ دينار (١٩ دولاراً)");
    expect(moneyParts("en", 9, 1400)).toEqual({ iqd: `${numberIn("en", usdToIqd(9, 1400))} IQD`, usd: "$9" });
    expect(iqdIn("ku", 14000)).toBe("١٤٬٠٠٠ دینار");
  });

  it("is what the chrome writes for a price, at the facts' rate (two rates)", () => {
    for (const rate of RATES) {
      const f = pricingFacts(rate);
      for (const lang of SITE_LANGS) {
        const c = CHROME[lang].pricing;
        for (const r of f.plans.filter((p) => p.price > 0)) {
          expect(c.money(f, r.price), `${lang}/${r.plan}@${rate}`).toBe(moneyIn(lang, r.price, rate));
          expect(c.faq(f)[0].a, `${lang}/${r.plan}@${rate}`).toContain(numberIn(lang, priceFor("AI", r.plan, rate)!));
          expect(c.intro(f), `${lang}/${r.plan}@${rate}`).toContain(numberIn(lang, priceFor("AI", r.plan, rate)!));
        }
        for (const t of f.topups) expect(c.topup.intro(f), `${lang}/${t.code}@${rate}`).toContain(numberIn(lang, priceFor("CREDITS", t.code, rate)!));
      }
    }
  });

  it("states the credit as plain units in every language and never as dollars alone", () => {
    const f = pricingFacts(1530);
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
    expect(CHROME.en.pricing.credit(basic.units)).toBe("about 1,666 AI replies or about 32 AI videos");
  });

  it("keeps the dollar price of every plan unchanged", () => {
    expect(AI_USD).toEqual({ BASIC: 9, PRO: 19, MAX: 39 });
    expect(MCP_USD).toEqual({ UNLIMITED: 4 });
    expect(TOPUP_USD).toEqual({ CREDITS_5: 5, CREDITS_10: 10, CREDITS_25: 25 });
  });
});

describe("the landing copy", () => {
  it("fills the dinar and unit tokens from the facts (two rates)", () => {
    for (const rate of RATES) {
      const f = pricingFacts(rate);
      for (const lang of SITE_LANGS) {
        expect(fillFacts("{iqd:PRO}", lang, f)).toBe(numberIn(lang, priceFor("AI", "PRO", rate)!));
        expect(fillFacts("{iqd:MCP}", lang, f)).toBe(numberIn(lang, priceFor("MCP", "UNLIMITED", rate)!));
        expect(fillFacts("{topupIqd:MIN}", lang, f)).toBe(numberIn(lang, priceFor("CREDITS", "CREDITS_5", rate)!));
        expect(fillFacts("{topupIqd:MAX}", lang, f)).toBe(numberIn(lang, priceFor("CREDITS", "CREDITS_25", rate)!));
        expect(fillFacts("{replies:BASIC} {videos:BASIC}", lang, f)).toBe(`${numberIn(lang, 1666)} ${numberIn(lang, 32)}`);
      }
    }
  });

  it("shows the dinar and the units in the pricing section of every language", () => {
    for (const lang of SITE_LANGS) {
      const l = landingFor(lang);
      const text = l.pricing.title + l.pricing.intro + l.pricing.note + JSON.stringify(l.faq);
      expect(text, lang).toContain(numberIn(lang, priceFor("AI", "BASIC")!));
      expect(text, lang).toContain(numberIn(lang, 1666));
      expect(text, lang).toContain(numberIn(lang, 32));
      expect(text, lang).not.toMatch(/\{[A-Za-z:]+\}/);
    }
  });
});

describe("llms.txt, structured data and the assistant's facts", () => {
  it("name the dinar next to the dollar price, and keep the schema price in dollars", () => {
    const full = llmsFullTxt();
    const f = pricingFacts();
    for (const r of f.plans.filter((p) => p.price > 0)) expect(full).toContain(`${r.price} US dollars per month (${numberIn("en", r.iqd)} Iraqi dinar at the current rate)`);
    expect(full).toContain("about 1,666 AI replies or about 32 AI videos");
    const offers = (softwareApplication("en", landingFor("en"), f) as { offers: { price: string; priceCurrency: string; description: string }[] }).offers;
    for (const o of offers) expect(o.priceCurrency).toBe("USD");
    const paid = offers.filter((o) => o.price !== "0");
    expect(paid.length).toBeGreaterThan(0);
    for (const o of paid) expect(o.description).toMatch(/IQD/);
  });

  it("tell the assistant the dinar price and the units", () => {
    const facts = aiPlanFacts();
    expect(facts).toContain(`${numberIn("en", priceFor("AI", "PRO")!)} Iraqi dinar`);
    expect(facts).toContain("about 1,666 AI replies or about 32 AI videos");
    expect(facts).toContain(`${AI_USD.BASIC} US dollars per workspace per month`);
  });
});
