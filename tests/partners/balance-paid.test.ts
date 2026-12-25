// B5: AI paid from a customer's top-up is the top-up sale's cost only, not also the plan sale's.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => (await import("../ai/fake-billing-db")).fakeDbModule());

import { recordCostUsd, TOTAL } from "@/lib/ai/meter";
import { ASSUMPTIONS } from "@/lib/billing/economics";
import { monthKey } from "@/lib/billing/month";
import { computeSales, type SaleInvoice } from "@/lib/partners/earnings-calc";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { count, onPlan, reset } from "../ai/fake-billing-db";

describe("a referred workspace that used its plan and then its top-up", () => {
  it("charges the plan sale only the allowance part", async () => {
    reset({ ...onPlan("BASIC"), aiCreditUsd: 10 });
    const plan = AI_PLAN_LIMITS.BASIC.aiUsd;
    // Essential work uses the whole allowance, then the balance.
    await recordCostUsd({ scope: "t1", essential: true }, plan);
    await recordCostUsd({ scope: "t1", essential: true }, 7.6);

    const month = monthKey();
    const usage = new Map([[month, { aiMicro: count(TOTAL), noshopMicro: 0, images: 0, videosLite: 0, videosPro: 0 }]]);
    const paidAt = new Date(`${month}-01T00:00:00Z`);
    const sale = (id: string, product: string, p: string, amountIqd: number): SaleInvoice => ({ id, product, plan: p, amountIqd, paidAt });
    const after = new Date(paidAt.getTime() + 40 * 86_400_000);
    const sales = computeSales([sale("plan", "AI", "BASIC", 14_000), sale("pack", "CREDITS", "TOPUP10", 15_700)], usage, after);
    const ai = sales.find((s) => s.invoiceId === "plan")!;
    const cost = ai.parts.find((x) => x.key === "ai")!.iqd;
    expect(cost).toBeLessThanOrEqual(Math.round(plan * ASSUMPTIONS.iqdPerUsd) + 1);
    expect(cost).toBeGreaterThan(plan * ASSUMPTIONS.iqdPerUsd * 0.9);
    expect(ai.shareIqd).toBeGreaterThan(0);
  });

  it("charges the plan sale only up to the optional share when optional work went on from the top-up", async () => {
    reset({ ...onPlan("BASIC"), aiCreditUsd: 10 });
    const plan = AI_PLAN_LIMITS.BASIC.aiUsd;
    await recordCostUsd({ scope: "t1" }, plan);
    expect(count(TOTAL)).toBe(Math.round(plan * 1e6 * 0.7));
  });
});
