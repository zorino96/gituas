import { describe, expect, it, vi } from "vitest";

import { aiPlanCostShare, aiPlanNetAtMarketUsd, aiPlanNetUsd, aiPlanWorstCase, aiPlanWorstCaseUsd, ASSUMPTIONS, costShare, netRevenueUsd, paymentFeeIqdOf, RENDER_USD, speechUsd, topupPackLeftIqd, worstCaseCostUsd, worstCaseStoryCostUsd, worstCaseStraddleUsd } from "@/lib/billing/economics";
import { AI_USD, checkoutPrice, maxPlanOpen, planLabel, priceFor, SHOP_USD, TOPUP_USD, usdToIqd } from "@/lib/billing/prices";
import { computeSales } from "@/lib/partners/earnings-calc";
import { countRenders } from "@/lib/ai/render-spend";
import { AI_PLAN_LIMITS, AI_PLANS, AI_TIER_CAPS, AI_VOICE_NOTES_PER_SHOP_PER_DAY, SHOP_LIMITS, STORE_PLANS, planUsesOpus, storeCaps, tenantLimits } from "@/lib/shop/plans";

// render-spend.ts is here for its pure counting only.
vi.mock("@/lib/db", () => ({ db: {} }));

describe("a store that uses every limit of its plan", () => {
  it("leaves a margin on every paid plan", () => {
    for (const plan of STORE_PLANS) {
      if (!SHOP_USD[plan]) continue;
      const share = costShare(plan);
      expect(share, `${plan}: ${(share * 100).toFixed(0)}% of the net price`).toBeLessThanOrEqual(ASSUMPTIONS.maxCostShare);
    }
  });

  it("costs a free store next to nothing", () => {
    expect(worstCaseCostUsd("FREE").total).toBeLessThanOrEqual(ASSUMPTIONS.maxFreeUsd);
  });

  it("is still above water when a paid period straddles two calendar months", () => {
    for (const plan of ["MERCHANT", "PRO", "MAX"] as const) expect(worstCaseStraddleUsd(plan), plan).toBeLessThan(netRevenueUsd(plan));
  });

  it("is paid for: the net price is above the worst case on every paid plan", () => {
    for (const plan of ["MERCHANT", "PRO", "MAX"] as const) expect(netRevenueUsd(plan)).toBeGreaterThan(worstCaseCostUsd(plan).total * 2);
  });
});

describe("the plans' limits", () => {
  it("grow with the plan", () => {
    const L = SHOP_LIMITS;
    expect(L.MERCHANT.aiUsd).toBeGreaterThan(L.FREE.aiUsd);
    expect(L.PRO.aiUsd).toBeGreaterThan(L.MERCHANT.aiUsd);
    expect(L.MAX.aiUsd).toBeGreaterThan(L.PRO.aiUsd);
    expect(L.PRO.smartPerMonth).toBeGreaterThan(L.MERCHANT.smartPerMonth);
    expect(L.MAX.smartPerMonth).toBeGreaterThan(L.PRO.smartPerMonth);
  });

  it("never allow more videos a month than one a day on average (there is no per-day count, so the month is the whole bound)", () => {
    for (const plan of STORE_PLANS) expect(SHOP_LIMITS[plan].videosPerMonth).toBeLessThanOrEqual(30);
  });

  it("give Opus to one plan only, and never more Opus than the whole allowance", () => {
    expect(STORE_PLANS.filter(planUsesOpus)).toEqual(["MAX"]);
    for (const plan of STORE_PLANS) expect(SHOP_LIMITS[plan].aiOpusUsd).toBeLessThanOrEqual(SHOP_LIMITS[plan].aiUsd);
  });
});

describe("what a workspace gets from several stores", () => {
  it("is the sum of its paid stores' plans, and one free allowance only when there is no paid store", () => {
    const one = tenantLimits(["PRO"]);
    expect(tenantLimits(["PRO", "FREE", "FREE", "FREE", "FREE"])).toEqual(one);
    const two = tenantLimits(["PRO", "MERCHANT"]);
    expect(two.aiUsd).toBeCloseTo(SHOP_LIMITS.PRO.aiUsd + SHOP_LIMITS.MERCHANT.aiUsd);
    expect(two.videos.LITE).toBe(SHOP_LIMITS.PRO.videosPerMonth + SHOP_LIMITS.MERCHANT.videosPerMonth);
    const free = tenantLimits(["FREE", "FREE", "FREE"]);
    expect(free.aiUsd).toBe(SHOP_LIMITS.FREE.aiUsd);
    // No shop at all: nothing to spend a free allowance on.
    expect(tenantLimits([]).aiUsd).toBe(0);
    expect(tenantLimits([]).images).toBe(0);
    expect(tenantLimits([]).videos).toEqual({ LITE: 0, PRO: 0 });
  });

  it("puts the Opus plan's videos in the Opus tier", () => {
    const l = tenantLimits(["MAX", "MERCHANT"]);
    expect(l.videos.PRO).toBe(SHOP_LIMITS.MAX.videosPerMonth);
    expect(l.videos.LITE).toBe(SHOP_LIMITS.MERCHANT.videosPerMonth);
    expect(l.aiOpusUsd).toBe(SHOP_LIMITS.MAX.aiOpusUsd);
  });
});

describe("the Opus plan's price", () => {
  it("is $39 a month (59,750 dinars at 1,530) and is named Max", () => {
    expect(SHOP_USD.MAX).toBe(39);
    expect(priceFor("SHOP", "MAX", 1530)).toBe(59_750);
    expect(planLabel("MAX", "en")).toBe("Max");
    expect(planLabel("MAX", "ckb")).toBe("ماکس");
  });

  it("cannot be bought until the owner switches it on", () => {
    vi.stubEnv("MAX_PLAN_ENABLED", "");
    expect(maxPlanOpen()).toBe(false);
    expect(checkoutPrice("SHOP", "MAX")).toBeNull();
    expect(checkoutPrice("SHOP", "PRO")).toBe(24_500);
    vi.stubEnv("MAX_PLAN_ENABLED", "1");
    expect(maxPlanOpen()).toBe(true);
    expect(checkoutPrice("SHOP", "MAX")).toBe(59_750);
    vi.unstubAllEnvs();
  });

  it("can still be renewed by a store that is on it, before and after the switch", () => {
    vi.stubEnv("MAX_PLAN_ENABLED", "");
    expect(checkoutPrice("SHOP", "MAX", "MAX")).toBe(59_750);
    expect(checkoutPrice("SHOP", "MAX", "PRO")).toBeNull();
    vi.unstubAllEnvs();
  });
});

describe("an AI plan at full use, with the videos, pictures and voice notes it unlocks", () => {
  it("stays inside the ceiling after the payment fee on every paid AI plan", () => {
    for (const p of AI_PLANS) {
      if (!AI_USD[p]) continue;
      const c = aiPlanWorstCase(p);
      const share = aiPlanCostShare(p);
      expect(share, `${p}: ${(share * 100).toFixed(1)}% of the net price (cost ${c.total.toFixed(2)} of ${aiPlanNetUsd(p).toFixed(2)})`).toBeLessThanOrEqual(ASSUMPTIONS.maxAiPlanCostShare);
    }
  });

  it("brings in more after the payment fee than one whole allowance plus infrastructure (one payment buys one allowance)", () => {
    const paid = AI_PLANS.filter((p) => AI_USD[p]);
    expect(paid).toEqual(["BASIC", "PRO", "MAX"]);
    for (const p of paid) expect(aiPlanNetUsd(p), p).toBeGreaterThan(aiPlanWorstCaseUsd(p));
    // Also when a dollar costs us the market rate while the checkout charges a lower one: at least a fifth is left.
    for (const p of paid) expect(aiPlanWorstCaseUsd(p) / aiPlanNetAtMarketUsd(p), p).toBeLessThan(0.8);
  });

  it("is the credit plus infrastructure: the renders are paid out of the credit, not on top of it", () => {
    for (const p of ["BASIC", "PRO", "MAX"] as const) {
      const c = aiPlanWorstCase(p);
      expect(c.ai).toBe(AI_PLAN_LIMITS[p].aiUsd);
      expect(c.videos + c.images + c.notes).toBe(0);
      expect(c.total).toBeCloseTo(c.ai + c.infra);
    }
  });

  it("leaves at least 30 % of the net price on every paid AI plan", () => {
    // 51.0 % with the fee's fixed 600 IQD, which weighs most on the cheapest plan.
    expect(aiPlanCostShare("BASIC")).toBeLessThan(0.52);
    expect(aiPlanCostShare("PRO")).toBeLessThan(0.6);
    expect(aiPlanCostShare("MAX")).toBeLessThanOrEqual(0.7);
  });

  it("gives a paid AI tier no count of its own: the runaway stop of a test account and one sending fence a day; buyer voice notes have a lower flood stop per shop", () => {
    const stop = SHOP_LIMITS.UNLIMITED;
    for (const [ai, twin] of [["BASIC", "MERCHANT"], ["PRO", "PRO"], ["MAX", "MAX"]] as const) {
      expect(AI_TIER_CAPS[ai]).toEqual({
        store: twin,
        repliesPerDay: SHOP_LIMITS.MAX.repliesPerDay,
        aiVaryPerMonth: stop.aiVaryPerMonth,
        smartPerMonth: stop.smartPerMonth,
        voiceNotesPerDay: AI_VOICE_NOTES_PER_SHOP_PER_DAY[ai],
        videosPerMonth: stop.videosPerMonth,
        imagesPerMonth: stop.imagesPerMonth,
      });
    }
    expect(AI_TIER_CAPS.FREE).toMatchObject({ smartPerMonth: 0, voiceNotesPerDay: 0, videosPerMonth: 0, imagesPerMonth: 0 });
  });

  it("never lets a plan's renders cost more than its credit, far under the runaway stop, and keeps the price above credit and infrastructure", () => {
    for (const p of ["BASIC", "PRO", "MAX"] as const) {
      const aiUsd = AI_PLAN_LIMITS[p].aiUsd;
      // Each render is taken out of the credit before it is made (render-spend.ts), so the credit bounds them without a count.
      const bought = (cost: number) => countRenders({ allowanceUsd: aiUsd, spentMicro: 0, creditUsd: 0, costUsd: cost });
      for (const cost of Object.values(RENDER_USD)) expect(bought(cost) * cost, p).toBeLessThanOrEqual(aiUsd + 1e-9);
      expect(bought(RENDER_USD.video), p).toBeLessThan(AI_TIER_CAPS[p].videosPerMonth);
      expect(bought(RENDER_USD.image), p).toBeLessThan(AI_TIER_CAPS[p].imagesPerMonth);
      expect(bought(RENDER_USD.note), p).toBeLessThan(AI_TIER_CAPS[p].voiceNotesPerDay * 30);
      expect(aiPlanWorstCaseUsd(p), p).toBeLessThan(AI_USD[p]);
    }
  });

  it("gives an AI tier no less of anything than the store plan it stands for (its credit, not a count, is the limit)", () => {
    for (const p of ["BASIC", "PRO", "MAX"] as const) {
      const t = AI_TIER_CAPS[p];
      const s = SHOP_LIMITS[t.store];
      for (const k of ["repliesPerDay", "aiVaryPerMonth", "smartPerMonth", "voiceNotesPerDay", "videosPerMonth", "imagesPerMonth"] as const) {
        expect(t[k], `${p} ${k}`).toBeGreaterThanOrEqual(s[k]);
      }
    }
  });
});

describe("the fee of one payment", () => {
  it("is the share plus the fixed part, nothing on nothing and never more than the payment", () => {
    // The real payment: 756 to Wayl and 55 to the payout (811); the model is a little above it.
    expect(paymentFeeIqdOf(6_250)).toBe(819);
    expect(paymentFeeIqdOf(0)).toBe(0);
    expect(paymentFeeIqdOf(-250)).toBe(0);
    expect(paymentFeeIqdOf(500)).toBe(500);
  });
});

describe("a top-up pack whose balance is all used", () => {
  it("leaves more than zero, also after a partner's half and with a foreign card's extra point", () => {
    expect(Object.keys(TOPUP_USD).length).toBeGreaterThan(0);
    for (const [pack, usd] of Object.entries(TOPUP_USD)) {
      const amountIqd = usdToIqd(usd);
      const left = topupPackLeftIqd(usd);
      expect(left, pack).toBeGreaterThan(0);
      const [sale] = computeSales([{ id: pack, product: "CREDITS", plan: pack, amountIqd, paidAt: new Date("2027-01-01T00:00:00Z") }], new Map(), new Date("2027-03-01T00:00:00Z"));
      expect(Math.abs(sale.profitIqd - left), pack).toBeLessThanOrEqual(1);
      expect(left - sale.shareIqd - amountIqd * 0.01, pack).toBeGreaterThan(0);
    }
  });
});

describe("an AI story video", () => {
  it("costs about twice an ad's voice", () => {
    const voice = (r: number) => r - ASSUMPTIONS.storageUsdPerVideo;
    expect(voice(RENDER_USD.story) / voice(RENDER_USD.video)).toBeGreaterThanOrEqual(2);
    expect(voice(RENDER_USD.story) / voice(RENDER_USD.video)).toBeLessThan(2.2);
  });

  it("a month of stories costs a store plan no more than its priced worst case: a story's extra voice comes out of the AI allowance", () => {
    for (const plan of ["MERCHANT", "PRO", "MAX"] as const) {
      const c = worstCaseStoryCostUsd(plan);
      expect(c.total, plan).toBeCloseTo(worstCaseCostUsd(plan).total);
      expect(c.total, plan).toBeLessThan(netRevenueUsd(plan));
      expect(RENDER_USD.story).toBeGreaterThan(RENDER_USD.video);
    }
  });
});

describe("an AI voice note sent to a customer", () => {
  it("is priced per character at the pessimistic voice price, and is never free", () => {
    expect(speechUsd(1000)).toBeCloseTo(ASSUMPTIONS.ttsUsdPer1kChars);
    expect(speechUsd(600)).toBeGreaterThan(0);
    expect(speechUsd(0)).toBe(0);
  });
});

describe("what a paid AI plan unlocks", () => {
  it("brings the twin's posts to a Free store, and no count of what the credit pays for", () => {
    expect(storeCaps("FREE", "BASIC")).toMatchObject({ posts: 25, repliesPerDay: 5000, byCredit: true });
    expect(storeCaps("FREE", "PRO")).toMatchObject({ posts: null, repliesPerDay: 5000, byCredit: true });
    for (const p of ["BASIC", "PRO", "MAX"] as const) {
      const caps = storeCaps("FREE", p);
      expect([caps.aiVaryPerMonth, caps.smartPerMonth, caps.voiceNotesPerDay]).toEqual([AI_TIER_CAPS[p].aiVaryPerMonth, AI_TIER_CAPS[p].smartPerMonth, AI_TIER_CAPS[p].voiceNotesPerDay]);
    }
    // 400 replies was the old count of BASIC: it goes past it now.
    expect(storeCaps("FREE", "BASIC").smartPerMonth).toBeGreaterThan(401);
    expect(storeCaps("FREE", null)).toEqual(SHOP_LIMITS.FREE);
    expect(storeCaps("MERCHANT", null).byCredit).toBeUndefined();
  });

  it("takes the higher of the store plan and the AI tier, never the sum", () => {
    expect(storeCaps("PRO", "BASIC").repliesPerDay).toBe(5000);
    expect(storeCaps("PRO", "BASIC").posts).toBeNull();
    expect(storeCaps("MERCHANT", "PRO").smartPerMonth).toBe(AI_TIER_CAPS.PRO.smartPerMonth);
    expect(storeCaps("MAX", "MAX").voiceNotesPerDay).toBe(AI_TIER_CAPS.MAX.voiceNotesPerDay);
    const both = tenantLimits(["MAX"], "MAX");
    const own = planUsesOpus("MAX") ? "PRO" : "LITE";
    expect(both.videos[own]).toBe(AI_TIER_CAPS.MAX.videosPerMonth);
    expect(both.images).toBe(AI_TIER_CAPS.MAX.imagesPerMonth);
    expect(both.byCredit).toBe(true);
    expect(tenantLimits(["MAX"]).byCredit).toBeUndefined();
  });

  it("leaves a test account exactly as it was", () => {
    expect(storeCaps("UNLIMITED", "BASIC")).toBe(SHOP_LIMITS.UNLIMITED);
    const a = tenantLimits(["UNLIMITED"]);
    const b = tenantLimits(["UNLIMITED"], "MAX");
    expect({ ...b, aiUsd: 0, aiOpusUsd: 0 }).toEqual({ ...a, aiUsd: 0, aiOpusUsd: 0 });
  });

  it("gives a Free workspace its tier's videos and pictures (a lapsed plan is null and brings none)", () => {
    const l = tenantLimits(["FREE"], "PRO");
    expect(l.videos.LITE + l.videos.PRO).toBe(AI_TIER_CAPS.PRO.videosPerMonth);
    expect(l.images).toBe(AI_TIER_CAPS.PRO.imagesPerMonth);
    expect(l.byCredit).toBe(true);
    const free = tenantLimits(["FREE"], null);
    expect(free.videos).toEqual({ LITE: 0, PRO: 0 });
    expect(free.images).toBe(0);
    expect(free.byCredit).toBeUndefined();
  });

  it("keeps one kind of video open beside a store plan, the better one, so the daily video does not move down from Opus", () => {
    // PRO as a store plan makes Haiku videos; an AI plan with Opus makes Opus ones: only the Opus kind is open, not counted.
    const both = tenantLimits(["PRO"], "MAX");
    const n = AI_TIER_CAPS.MAX.videosPerMonth;
    expect(both.videos).toEqual(planUsesOpus("MAX") ? { LITE: 0, PRO: n } : { LITE: n, PRO: 0 });
    expect(both.images).toBe(AI_TIER_CAPS.MAX.imagesPerMonth);
    expect(tenantLimits(["PRO"], "BASIC").videos).toEqual({ LITE: AI_TIER_CAPS.BASIC.videosPerMonth, PRO: 0 });
  });
});
