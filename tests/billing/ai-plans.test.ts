import { afterEach, describe, expect, it, vi } from "vitest";

import { aiPlanCostShare, ASSUMPTIONS, freeAiWorstCaseUsd, topupMarginPerUsd, trialAiWorstCaseUsd } from "@/lib/billing/economics";
import { TRIAL } from "@/lib/billing/trial-limits";
import { WELCOME_USD } from "@/lib/billing/welcome";
import { AI_USD, STARTER_CREDIT_USD, TOPUP_USD, MCP_USD, usdToIqd } from "@/lib/billing/prices";
import { accountCap } from "@/lib/oauth/account-limit";
import { AI_PLAN_LIMITS, AI_PLANS, aiPlanOpusUsd, SHOP_LIMITS, STORE_PLANS, tenantLimits, type StorePlan } from "@/lib/shop/plans";

afterEach(() => vi.unstubAllEnvs());

describe("the approved AI plan table", () => {
  it("has the approved prices, credits, packs and MCP price", () => {
    expect(AI_USD).toEqual({ BASIC: 9, PRO: 19, MAX: 39 });
    expect([AI_PLAN_LIMITS.FREE.aiUsd, AI_PLAN_LIMITS.BASIC.aiUsd, AI_PLAN_LIMITS.PRO.aiUsd, AI_PLAN_LIMITS.MAX.aiUsd]).toEqual([0, 4, 10, 25]);
    expect(STARTER_CREDIT_USD).toBe(0.25);
    expect(Object.values(TOPUP_USD)).toEqual([5, 10, 25]);
    expect(MCP_USD).toEqual({ UNLIMITED: 4, UNLIMITED_YEAR: 110 });
    expect(usdToIqd(9, 1530)).toBe(14_000);
  });

  it("grows with the plan and never gives more Opus than the whole credit", () => {
    for (let i = 1; i < AI_PLANS.length; i++) expect(AI_PLAN_LIMITS[AI_PLANS[i]].aiUsd).toBeGreaterThan(AI_PLAN_LIMITS[AI_PLANS[i - 1]].aiUsd);
    for (const p of AI_PLANS) expect(AI_PLAN_LIMITS[p].aiOpusUsd).toBeLessThanOrEqual(AI_PLAN_LIMITS[p].aiUsd);
  });
});

describe("tenantLimits with only store plans", () => {
  const combos: StorePlan[][] = [[], ["FREE"], ["FREE", "FREE"], ["MERCHANT"], ["PRO", "FREE"], ["MAX"], ["MAX", "MERCHANT"], ["UNLIMITED", "UNLIMITED"]];
  it("is the same with no AI plan, null or Free (nothing changes for legacy payers)", () => {
    for (const c of combos) {
      expect(tenantLimits(c, null)).toEqual(tenantLimits(c));
      expect(tenantLimits(c, "FREE")).toEqual(tenantLimits(c));
    }
  });

  it("keeps today's numbers", () => {
    expect(tenantLimits(["MERCHANT"])).toEqual({ aiUsd: 1.25, aiOpusUsd: 0, videos: { LITE: 16, PRO: 0 }, images: 6 });
    expect(tenantLimits(["PRO", "FREE"])).toEqual({ aiUsd: 2, aiOpusUsd: 0, videos: { LITE: 24, PRO: 0 }, images: 12 });
    expect(tenantLimits(["MAX"])).toEqual({ aiUsd: 7.5, aiOpusUsd: 5, videos: { LITE: 0, PRO: 30 }, images: 30 });
    expect(tenantLimits(["FREE"]).aiUsd).toBe(0.08);
    expect(tenantLimits([]).aiUsd).toBe(0);
    expect(tenantLimits(["UNLIMITED"]).aiUsd).toBe(100);
  });
});

describe("tenantLimits with an AI plan", () => {
  it("adds the plan's credit on top of the store plans, and opens videos and pictures without a count: the credit is their limit", () => {
    const base = tenantLimits(["MERCHANT"]);
    const withPro = tenantLimits(["MERCHANT"], "PRO");
    expect(withPro.aiUsd).toBeCloseTo(base.aiUsd + AI_PLAN_LIMITS.PRO.aiUsd);
    // The runaway stop, not a number anybody is told (byCredit).
    const stop = SHOP_LIMITS.UNLIMITED;
    expect(withPro.byCredit).toBe(true);
    // One kind stays open, the better one: the store plan's lesser kind closes beside it.
    expect(aiPlanOpusUsd("PRO")).toBeGreaterThan(0);
    expect(withPro.videos).toEqual({ LITE: 0, PRO: stop.videosPerMonth });
    expect(withPro.images).toBe(stop.imagesPerMonth);
    const withBasic = tenantLimits(["MERCHANT"], "BASIC");
    expect(withBasic.videos).toEqual({ LITE: stop.videosPerMonth, PRO: 0 });
    expect(withBasic.images).toBe(stop.imagesPerMonth);
    expect(base.byCredit).toBeUndefined();
    expect(tenantLimits([], "BASIC").aiUsd).toBe(AI_PLAN_LIMITS.BASIC.aiUsd);
  });

  it("keeps one kind of video open: PRO with Opus money or an older plan's PRO, else LITE", () => {
    const n = SHOP_LIMITS.UNLIMITED.videosPerMonth;
    expect(tenantLimits(["MAX"], "BASIC").videos).toEqual({ LITE: 0, PRO: n });
    expect(tenantLimits(["MAX", "MERCHANT"], "BASIC").videos).toEqual({ LITE: 0, PRO: n });
    expect(tenantLimits(["MERCHANT"], "MAX").videos).toEqual({ LITE: 0, PRO: n });
    expect(tenantLimits(["PRO"], "BASIC").videos).toEqual({ LITE: n, PRO: 0 });
    vi.stubEnv("AI_OPUS_ENABLED", "0");
    expect(tenantLimits(["MERCHANT"], "PRO").videos).toEqual({ LITE: n, PRO: 0 });
  });

  it("gives the Opus part only while Opus is switched on", () => {
    expect(tenantLimits([], "MAX").aiOpusUsd).toBe(AI_PLAN_LIMITS.MAX.aiOpusUsd);
    expect(aiPlanOpusUsd("PRO")).toBe(AI_PLAN_LIMITS.PRO.aiOpusUsd);
    vi.stubEnv("AI_OPUS_ENABLED", "0");
    expect(tenantLimits([], "MAX").aiOpusUsd).toBe(0);
    expect(tenantLimits([], "MAX").aiUsd).toBe(AI_PLAN_LIMITS.MAX.aiUsd);
    expect(aiPlanOpusUsd("PRO")).toBe(0);
    // The legacy MAX shop plan keeps its figure here; chooseTier already refuses Opus while it is off.
    expect(tenantLimits(["MAX"]).aiOpusUsd).toBe(SHOP_LIMITS.MAX.aiOpusUsd);
  });
});

describe("economics of the AI plans", () => {
  it("keeps a margin on every paid plan at full use of the monthly credit", () => {
    for (const p of AI_PLANS) {
      if (!AI_USD[p]) continue;
      const share = aiPlanCostShare(p);
      expect(share, `${p}: ${(share * 100).toFixed(0)}% of the net price`).toBeLessThanOrEqual(ASSUMPTIONS.maxAiPlanCostShare);
      expect(share).toBeLessThan(1);
    }
  });

  // ML-4: a new Free workspace has the result-based trial (first 15 orders or 300 AI replies) instead of the starter credit.
  // The worst case is deliberately larger than the old $0.25 at these pessimistic list prices (the real Haiku 5.5 price is about
  // a tenth), so the fence is checked against its own one-time limit, and the old starter stays what an existing workspace costs.
  it("costs a free workspace no more than the trial's one-time fence (a new one) or the starter credit (an existing one)", () => {
    expect(trialAiWorstCaseUsd()).toBe(TRIAL.aiCeilingUsd);
    expect(freeAiWorstCaseUsd()).toBeCloseTo(Math.max(TRIAL.aiCeilingUsd, STARTER_CREDIT_USD) + WELCOME_USD, 10);
    expect(freeAiWorstCaseUsd()).toBeLessThanOrEqual(ASSUMPTIONS.maxTrialUsd);
    expect(STARTER_CREDIT_USD).toBeLessThanOrEqual(ASSUMPTIONS.maxFreeUsd + 0.05);
  });

  it("keeps the trial's 300 replies inside its fence at the measured price of a reply (the dearer of the two live shops)", () => {
    expect(TRIAL.replies * 0.00046).toBeLessThanOrEqual(TRIAL.aiCeilingUsd);
  });

  it("earns on every top-up dollar spent (cost +30 % after the payment fee)", () => {
    expect(topupMarginPerUsd()).toBeGreaterThan(0);
  });
});

describe("connected-account caps", () => {
  it("are 2 / 5 / 15 for Free+Basic / Pro / Max, on top of the legacy store plans", () => {
    expect(accountCap("MERCHANT", [], null)).toBe(2);
    expect(accountCap("MERCHANT", ["FREE"], "BASIC")).toBe(2);
    expect(accountCap("MERCHANT", ["FREE"], "PRO")).toBe(5);
    expect(accountCap("MERCHANT", [], "MAX")).toBe(15);
  });

  it("never lowers a legacy payer's cap", () => {
    expect(accountCap("MERCHANT", ["MAX"], "BASIC")).toBe(30);
    expect(accountCap("MERCHANT", ["PRO"], "MAX")).toBe(15);
    for (const p of STORE_PLANS) expect(accountCap("MERCHANT", [p])).toBe(accountCap("MERCHANT", [p], null));
  });
});
