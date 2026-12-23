import { describe, expect, it, vi } from "vitest";

import { aiPlanCostShare, aiPlanNetAtMarketUsd, aiPlanNetUsd, aiPlanWorstCase, aiPlanWorstCaseUsd, ASSUMPTIONS, costShare, netRevenueUsd, RENDER_USD, speechUsd, worstCaseCostUsd, worstCaseStoryCostUsd, worstCaseStraddleUsd } from "@/lib/billing/economics";
import { AI_USD, checkoutPrice, maxPlanOpen, planLabel, priceFor, SHOP_USD } from "@/lib/billing/prices";
import { AI_PLAN_LIMITS, AI_PLANS, AI_TIER_CAPS, SHOP_LIMITS, STORE_PLANS, planUsesOpus, storeCaps, tenantLimits } from "@/lib/shop/plans";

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
    expect(aiPlanCostShare("BASIC")).toBeLessThan(0.5);
    expect(aiPlanCostShare("PRO")).toBeLessThan(0.6);
    expect(aiPlanCostShare("MAX")).toBeLessThanOrEqual(0.7);
  });

  it("gives every AI tier exactly the counts of its store twin (they are fences, the credit is the limit)", () => {
    for (const [ai, twin] of [["BASIC", "MERCHANT"], ["PRO", "PRO"], ["MAX", "MAX"]] as const) {
      expect(AI_TIER_CAPS[ai]).toEqual({
        store: twin,
        voiceNotesPerDay: SHOP_LIMITS[twin].voiceNotesPerDay,
        videosPerMonth: SHOP_LIMITS[twin].videosPerMonth,
        imagesPerMonth: SHOP_LIMITS[twin].imagesPerMonth,
      });
    }
    expect(AI_TIER_CAPS.FREE).toMatchObject({ voiceNotesPerDay: 0, videosPerMonth: 0, imagesPerMonth: 0 });
  });

  it("keeps a plan's own price above a full month of every render at the pessimistic unit costs plus its credit (the fences cannot out-spend the credit)", () => {
    // Even if every render were paid by the shop alone (no credit), a full month of the twin's counts stays below the whole price.
    for (const p of ["BASIC", "PRO", "MAX"] as const) {
      const t = AI_TIER_CAPS[p];
      // Every video may be a story (the dearer one).
      const renders = t.videosPerMonth * Math.max(RENDER_USD.video, RENDER_USD.story) + t.imagesPerMonth * RENDER_USD.image + t.voiceNotesPerDay * 30 * RENDER_USD.note;
      expect(renders + aiPlanWorstCase(p).infra, p).toBeLessThan(AI_USD[p]);
    }
  });

  it("never gives an AI tier more of a feature than the store plan it stands for", () => {
    for (const p of ["BASIC", "PRO", "MAX"] as const) {
      const t = AI_TIER_CAPS[p];
      const s = SHOP_LIMITS[t.store];
      expect(t.videosPerMonth).toBeLessThanOrEqual(s.videosPerMonth);
      expect(t.imagesPerMonth).toBeLessThanOrEqual(s.imagesPerMonth);
      expect(t.voiceNotesPerDay).toBeLessThanOrEqual(s.voiceNotesPerDay);
      expect(t.videosPerMonth).toBeLessThanOrEqual(30);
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
  it("brings the equivalent tier's caps to a Free store", () => {
    expect(storeCaps("FREE", "BASIC")).toMatchObject({ posts: 25, repliesPerDay: 1000, aiVaryPerMonth: 150, smartPerMonth: 400, voiceNotesPerDay: AI_TIER_CAPS.BASIC.voiceNotesPerDay });
    expect(storeCaps("FREE", "PRO")).toMatchObject({ posts: null, repliesPerDay: 5000, aiVaryPerMonth: 300, smartPerMonth: 800, voiceNotesPerDay: AI_TIER_CAPS.PRO.voiceNotesPerDay });
    expect(storeCaps("FREE", "MAX").aiVaryPerMonth).toBe(1000);
    expect(storeCaps("FREE", null)).toEqual(SHOP_LIMITS.FREE);
  });

  it("takes the higher of the store plan and the AI tier, never the sum", () => {
    expect(storeCaps("PRO", "BASIC").repliesPerDay).toBe(5000);
    expect(storeCaps("PRO", "BASIC").posts).toBeNull();
    expect(storeCaps("MERCHANT", "PRO").smartPerMonth).toBe(800);
    expect(storeCaps("MAX", "MAX").voiceNotesPerDay).toBe(SHOP_LIMITS.MAX.voiceNotesPerDay);
    const both = tenantLimits(["MAX"], "MAX");
    const alone = tenantLimits(["MAX"]);
    expect(both.videos).toEqual(alone.videos);
    expect(both.images).toBe(alone.images);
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
    const free = tenantLimits(["FREE"], null);
    expect(free.videos).toEqual({ LITE: 0, PRO: 0 });
    expect(free.images).toBe(0);
  });

  it("keeps the larger of two when a store plan has more than the AI tier", () => {
    const l = tenantLimits(["PRO"], "BASIC");
    expect(l.videos.LITE).toBe(SHOP_LIMITS.PRO.videosPerMonth);
    expect(l.images).toBe(SHOP_LIMITS.PRO.imagesPerMonth);
  });
});
