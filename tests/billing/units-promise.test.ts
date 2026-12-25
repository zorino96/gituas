import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
// llms.txt lists the MCP tools, so the MCP tool modules load: stub what they reach for.
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("@/app/app/billing/actions", () => ({ startAiCheckoutAction: vi.fn(), startShopCheckoutAction: vi.fn() }));

import { AiBilling, type AiBillingView } from "@/app/app/billing/ai-billing";
import { OPTIONAL_SHARE } from "@/lib/ai/optional-share";
import { aiPlanFacts } from "@/lib/assistant/knowledge";
import { ANSWER_USD, planUnits, topUpUnits } from "@/lib/billing/units";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { LangProvider } from "@/lib/i18n/client";
import { en } from "@/lib/i18n/en";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { CHROME } from "@/lib/site/chrome";
import { factsFor, landingFor } from "@/lib/site/content";
import { SITE_LANGS } from "@/lib/site/langs";
import { llmsFullTxt, llmsTxt } from "@/lib/site/llms";
import { numberIn, pricingFacts } from "@/lib/site/pricing";

/** The most answered messages a plan's credit really pays for: its optional share at the measured cost of one. */
const truth = (aiUsd: number) => (aiUsd * OPTIONAL_SHARE) / ANSWER_USD;
const PAID = ["BASIC", "PRO", "MAX"] as const;
const BIGGEST = truth(AI_PLAN_LIMITS.MAX.aiUsd);

/** Every number a text gives as a number of AI replies, in the three languages' own words and digits. */
function repliesSaid(text: string): number[] {
  const western = text
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/(\d)[,٬](?=\d{3})/g, "$1");
  return [...western.matchAll(/(\d+)\s*(?:AI replies|smart replies|replies or|وەڵامی AI|وەڵام یان|رداً|رد(?![ء-ي]))/g)].map((m) => Number(m[1]));
}

describe("no page promises more replies than a credit pays for", () => {
  it("the reader of numbers finds them in each language (so the checks below look at something)", () => {
    expect(repliesSaid("about 16,666 AI replies or about 36 AI videos")).toEqual([16_666]);
    expect(repliesSaid("about 3,000 replies or about 25 videos")).toEqual([3000]);
    for (const lang of SITE_LANGS) {
      const units = planUnits(AI_PLAN_LIMITS.BASIC.aiUsd);
      expect(repliesSaid(CHROME[lang].pricing.credit(units)), lang).toContain(units.replies);
      expect(repliesSaid(landingFor(lang).pricing.note), lang).toContain(units.replies);
    }
  });

  it("each plan's number is at or under the true one, everywhere it is written", () => {
    const f = pricingFacts();
    for (const plan of PAID) {
      const row = f.plans.find((r) => r.plan === plan)!;
      expect(row.units.replies, plan).toBeLessThanOrEqual(truth(AI_PLAN_LIMITS[plan].aiUsd));
      for (const lang of SITE_LANGS) {
        const c = CHROME[lang].pricing;
        for (const said of repliesSaid([c.rows.perMonthCredit(c.credit(row.units)), c.plans[plan].blurb(row)].join(" "))) {
          expect(said, `${lang} ${plan}`).toBeLessThanOrEqual(truth(AI_PLAN_LIMITS[plan].aiUsd));
        }
      }
    }
  });

  it("no public text or assistant text says more than the biggest plan pays for", () => {
    const f = pricingFacts();
    const texts: string[] = [llmsTxt(), llmsFullTxt(), aiPlanFacts()];
    for (const lang of SITE_LANGS) {
      const c = CHROME[lang].pricing;
      texts.push(JSON.stringify(factsFor(lang, 1)), JSON.stringify(landingFor(lang)), c.metaDescription(f), c.intro(f), c.topup.intro(f), ...c.notes(f), ...c.faq(f).map((q) => q.a));
      for (const r of f.plans) texts.push(c.credit(r.units), c.plans[r.plan].blurb(r));
    }
    // A top-up pack is all usable (no reserved share), so its own number may be larger: it is checked against the balance below.
    const packs = new Set(f.topups.map((t) => t.units.replies));
    for (const text of texts) for (const said of repliesSaid(text)) if (!packs.has(said)) expect(said, text.slice(0, 80)).toBeLessThanOrEqual(BIGGEST);
  });

  it("a top-up's number is at or under what the balance pays at cost plus the margin", () => {
    for (const t of pricingFacts().topups) expect(t.units.replies).toBeLessThanOrEqual(t.usd / 1.3 / ANSWER_USD);
  });

  const view = (usedUsd: number): AiBillingView => ({
    configured: true, env: "live", result: null, aiPlan: "BASIC", aiPaidUntil: null, aiCovered: false, mcpPlan: null, mcpUsd: 10, mcpPaidUntil: null,
    mcpUnlimited: true, mcpFromAiPlan: true, mcpUsedThisMonth: 0, mcpFreeLimit: 30, mcpRepliesUsedThisMonth: 0, mcpRepliesFreeLimit: 100, mcpMessagesUsedThisMonth: 0, mcpMessagesFreeLimit: 100,
    allowance: { usedUsd, totalUsd: 4, creditUsd: 0, perPayment: true },
    leftUnits: planUnits(4, usedUsd), creditUnits: topUpUnits(0), perDollar: topUpUnits(1),
    plans: PAID.map((code) => ({ code, aiUsd: AI_PLAN_LIMITS[code].aiUsd, units: planUnits(AI_PLAN_LIMITS[code].aiUsd), opusUsd: 0, accounts: 5, mcp: true, models: [], chats: 100 })),
  });
  const screen = (lang: "en" | "ckb" | "ar", usedUsd: number) =>
    renderToStaticMarkup(createElement(LangProvider, { lang } as Parameters<typeof LangProvider>[0], createElement(AiBilling, { view: view(usedUsd) })));

  it("the plan screen says no more than is true, and no 'left' line when nothing is left", () => {
    for (const [lang, d] of [["en", en], ["ckb", ckb], ["ar", ar]] as const) {
      const fresh = screen(lang, 0);
      for (const said of repliesSaid(fresh)) expect(said, lang).toBeLessThanOrEqual(BIGGEST);
      expect(fresh, lang).toContain(d.aiPlan.leftPaidUnits(d.aiPlan.unitsEither(d.fmt.num(3000), d.fmt.num(25))));
      // At 70 percent used, replies and videos have nothing left of the plan.
      expect(screen(lang, 2.8), lang).not.toContain(d.aiPlan.leftPaidUnits(d.aiPlan.unitsEither(d.fmt.num(0), d.fmt.num(0))));
    }
  });

  it("says the same numbers in every language's digits", () => {
    for (const lang of SITE_LANGS) expect(landingFor(lang).pricing.note, lang).toContain(numberIn(lang, 3000));
  });
});
