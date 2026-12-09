import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
// llms.txt lists the MCP tools, so the MCP tool modules load: stub what they reach for.
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import { TRIAL } from "@/lib/billing/trial-limits";
import { MODEL_CATALOG } from "@/lib/ai/catalog";
import { AI_USD, MCP_USD, TOPUP_MARGIN, TOPUP_USD } from "@/lib/billing/prices";
import { CHROME } from "@/lib/site/chrome";
import { landingFor } from "@/lib/site/content";
import { SITE_LANGS } from "@/lib/site/langs";
import { llmsFullTxt, llmsTxt } from "@/lib/site/llms";
import { fillFacts, mcpRows, numberIn, planRows, pricingFacts, topupRows } from "@/lib/site/pricing";
import { softwareApplication } from "@/lib/site/seo";
import { FREE_MCP_MESSAGES_PER_MONTH, FREE_MCP_POSTS_PER_MONTH, FREE_MCP_READS_PER_DAY, FREE_MCP_REPLIES_PER_MONTH } from "@/lib/mcp/limits";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

afterEach(() => vi.unstubAllEnvs());

describe("pricing rows", () => {
  it("are the AI plans, read from the billing constants", () => {
    const rows = planRows();
    expect(rows.map((r) => r.plan)).toEqual(["FREE", "BASIC", "PRO", "MAX"]);
    expect(rows.find((r) => r.plan === "FREE")).toMatchObject({ price: 0, aiUsd: 0, trialOrders: TRIAL.orders, trialReplies: TRIAL.replies, accounts: 2 });
    for (const p of ["BASIC", "PRO", "MAX"] as const) {
      expect(rows.find((r) => r.plan === p)).toMatchObject({ price: AI_USD[p], aiUsd: AI_PLAN_LIMITS[p].aiUsd, accounts: AI_PLAN_LIMITS[p].accounts, trialOrders: 0, trialReplies: 0 });
    }
    expect(rows.map((r) => r.mcpUnlimited)).toEqual([false, false, true, true]);
  });

  it("never lists a store plan", () => {
    const plans = planRows().map((r) => r.plan as string);
    for (const legacy of ["MERCHANT", "UNLIMITED"]) expect(plans).not.toContain(legacy);
    vi.stubEnv("MAX_PLAN_ENABLED", "1");
    expect(planRows().map((r) => r.plan as string)).not.toContain("MERCHANT");
  });

  it("shows the Opus part only while Opus is on", () => {
    vi.stubEnv("AI_OPUS_ENABLED", "0");
    expect(planRows().every((r) => r.opusUsd === 0)).toBe(true);
  });

  it("reads the chat models of each plan from the model catalog (Opus included, whatever AI_OPUS_ENABLED says)", () => {
    const rows = planRows();
    const count = (plan: string) => MODEL_CATALOG.filter((m) => m.minPlan === plan).length;
    for (const p of ["FREE", "BASIC", "PRO", "MAX"] as const) expect(rows.find((r) => r.plan === p)!.chatModels).toHaveLength(count(p));
    expect(rows[0].chatModels).toHaveLength(4);
    expect(rows[3].chatModels).toEqual(["Claude Opus", "Claude Fable", "GPT-6.2 Astra"]);
    vi.stubEnv("AI_OPUS_ENABLED", "0");
    expect(planRows()[3].chatModels).toContain("Claude Opus");
    for (const lang of ["en", "ku", "ar"] as const) {
      const c = CHROME[lang].pricing.rows;
      expect(c.models(rows[1], CHROME[lang].pricing.plans.FREE.name)).toContain("Llama");
    }
  });

  it("has the MCP and top-up tables", () => {
    expect(mcpRows()).toEqual([
      { plan: "FREE", price: 0, writesPerMonth: FREE_MCP_POSTS_PER_MONTH, repliesPerMonth: FREE_MCP_REPLIES_PER_MONTH, messagesPerMonth: FREE_MCP_MESSAGES_PER_MONTH, readsPerDay: FREE_MCP_READS_PER_DAY },
      { plan: "UNLIMITED", price: MCP_USD.UNLIMITED, writesPerMonth: null, repliesPerMonth: null, messagesPerMonth: null, readsPerDay: null },
    ]);
    expect(topupRows().map((t) => t.usd)).toEqual(Object.values(TOPUP_USD));
    expect(pricingFacts().marginPct).toBe(Math.round(TOPUP_MARGIN * 100));
  });
});

describe("copy has no typed price", () => {
  it("fills landing tokens from the constants in every language", () => {
    for (const lang of SITE_LANGS) {
      const l = landingFor(lang);
      const text = JSON.stringify(l.pricing) + JSON.stringify(l.faq) + JSON.stringify(l.audience);
      expect(text, lang).not.toMatch(/\{[A-Za-z:]+\}/);
      expect(text, lang).toContain(numberIn(lang, AI_USD.BASIC));
      expect(text, lang).toContain(numberIn(lang, MCP_USD.UNLIMITED));
      expect(text, lang).toContain(numberIn(lang, TRIAL.orders));
      expect(text, lang).toContain(numberIn(lang, TRIAL.replies));
    }
    expect(fillFacts("{usd:PRO}", "en")).toBe(String(AI_USD.PRO));
    expect(fillFacts("{unknown}", "en")).toBe("{unknown}");
  });

  it("keeps price numbers out of the written pricing text", () => {
    const src = readFileSync("src/lib/site/chrome.ts", "utf8");
    expect(src).not.toMatch(/\$\d/);
    expect(src).not.toMatch(/[\d٠-٩]+ ?(دۆلار|دولار|USD)/);
    const raw = readFileSync("src/lib/site/content/landing.json", "utf8");
    expect(raw).not.toMatch(/\$\d/);
    expect(raw).not.toMatch(/[\d٠-٩]+ ?(دۆلار|دولار)/);
  });

  it("states the same prices in the page copy, the structured data and llms.txt", () => {
    const f = pricingFacts();
    const full = llmsFullTxt();
    const short = llmsTxt();
    for (const r of f.plans.filter((p) => p.price > 0)) {
      expect(full).toContain(`${r.price} US dollars per month`);
      expect(short).toContain(`${r.price} US dollars per month`);
    }
    expect(full).toContain(`${MCP_USD.UNLIMITED} US dollars per month`);
    for (const t of f.topups) expect(full).toContain(`${t.usd} US dollars of AI credit`);
    const section = full.slice(full.indexOf("## Gituas pricing"), full.indexOf("## About"));
    expect(section).not.toMatch(/Merchant/);
    expect(short).not.toMatch(/Merchant/);
    const offers = (softwareApplication("en", landingFor("en"), f) as { offers: { offers: { price: string; priceCurrency: string }[] } }).offers.offers;
    expect(offers.map((o) => o.price)).toEqual([...f.plans.map((p) => String(p.price)), String(MCP_USD.UNLIMITED)]);
    expect(new Set(offers.map((o) => o.priceCurrency))).toEqual(new Set(["USD"]));
    for (const lang of SITE_LANGS) {
      const c = CHROME[lang].pricing;
      const text = [c.intro(f), c.metaDescription(f), ...c.faq(f).map((q) => q.a), ...c.notes(f)].join(" ");
      for (const r of f.plans.filter((p) => p.price > 0)) expect(text, lang).toContain(numberIn(lang, r.price));
      expect(text, lang).toContain(numberIn(lang, MCP_USD.UNLIMITED));
      expect(c.metaDescription(f).length, lang).toBeLessThanOrEqual(200);
    }
  });
});
