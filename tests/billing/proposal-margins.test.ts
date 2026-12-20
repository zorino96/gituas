// Guards the UNPUBLISHED pricing proposal (src/lib/billing/proposal.ts): every proposed plan keeps the worst-case cost share
// at or under ASSUMPTIONS.maxAiPlanCostShare, using the formula of economics.ts aiPlanCostShare (credit plus infra over net price).
import { describe, expect, it } from "vitest";

import { ASSUMPTIONS } from "@/lib/billing/economics";
import { PAYMENT_FEE, PROPOSED_MAX_VARIANTS, PROPOSED_PLANS, proposedAnnualCostShare, proposedCostShare } from "@/lib/billing/proposal";

describe("pricing proposal margins", () => {
  it("uses the same payment fee as economics.ts", () => {
    expect(PAYMENT_FEE).toBe(ASSUMPTIONS.paymentFee);
  });

  it("every proposed plan stays at or under the maximum cost share", () => {
    for (const p of [...PROPOSED_PLANS, ...PROPOSED_MAX_VARIANTS]) {
      expect(proposedCostShare(p), p.code).toBeLessThanOrEqual(ASSUMPTIONS.maxAiPlanCostShare);
    }
  });

  it("matches the shares written in the proposal document", () => {
    const share = (code: string) => Math.round(proposedCostShare(PROPOSED_PLANS.find((p) => p.code === code)!) * 1000) / 10;
    expect(share("BASIC")).toBe(48.7);
    expect(share("PRO")).toBe(57.0);
    expect(share("MAX")).toBe(67.4);
    expect(share("AGENCY_S")).toBe(47.9);
    expect(share("AGENCY_M")).toBe(46.0);
    expect(share("AGENCY_L")).toBe(46.6);
  });

  it("annual is ten times monthly, and annual Max is the thin one", () => {
    for (const p of PROPOSED_PLANS) expect(p.annualUsd).toBe(p.monthlyUsd * 10);
    const max = PROPOSED_PLANS.find((p) => p.code === "MAX")!;
    expect(proposedAnnualCostShare(max)).toBeGreaterThan(0.8);
  });
});
