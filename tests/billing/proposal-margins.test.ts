// Guards the UNPUBLISHED pricing proposal (src/lib/billing/proposal.ts): every proposed plan keeps the worst-case cost share
// at or under ASSUMPTIONS.maxAiPlanCostShare, using the formula of economics.ts aiPlanCostShare (credit plus infra over net price).
import { describe, expect, it } from "vitest";

import { aiPlanCostShare, ASSUMPTIONS } from "@/lib/billing/economics";
import { PROPOSED_MAX_VARIANTS, PROPOSED_PLANS, proposedAnnualCostShare, proposedCostShare } from "@/lib/billing/proposal";

describe("pricing proposal margins", () => {
  it("counts the payment fee as economics.ts does: today's plans get the same share", () => {
    for (const code of ["BASIC", "PRO", "MAX"] as const) expect(proposedCostShare(PROPOSED_PLANS.find((p) => p.code === code)!), code).toBeCloseTo(aiPlanCostShare(code), 10);
  });

  it("every proposed plan stays at or under the maximum cost share", () => {
    for (const p of [...PROPOSED_PLANS, ...PROPOSED_MAX_VARIANTS]) {
      expect(proposedCostShare(p), p.code).toBeLessThanOrEqual(ASSUMPTIONS.maxAiPlanCostShare);
    }
  });

  it("matches the shares written in the proposal document", () => {
    const share = (code: string) => Math.round(proposedCostShare(PROPOSED_PLANS.find((p) => p.code === code)!) * 1000) / 10;
    expect(share("BASIC")).toBe(51.0);
    expect(share("PRO")).toBe(58.4);
    expect(share("MAX")).toBe(68.4);
    expect(share("AGENCY_S")).toBe(48.3);
    expect(share("AGENCY_M")).toBe(46.3);
    expect(share("AGENCY_L")).toBe(46.9);
  });

  it("annual is ten times monthly, and annual Max is the thin one", () => {
    for (const p of PROPOSED_PLANS) expect(p.annualUsd).toBe(p.monthlyUsd * 10);
    const max = PROPOSED_PLANS.find((p) => p.code === "MAX")!;
    expect(proposedAnnualCostShare(max)).toBeGreaterThan(0.8);
  });
});
