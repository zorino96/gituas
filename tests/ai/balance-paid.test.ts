// What the top-up balance paid is kept apart from the allowance (B1), and a refund never gives the same money twice.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => (await import("./fake-billing-db")).fakeDbModule());

import { allowanceOf, CREDIT_PAID, chooseTier, recordCostUsd, takeCredit, TOTAL } from "@/lib/ai/meter";
import { chargeAllowance, refundAllowance } from "@/lib/ai/render-spend";
import { TOPUP_MARGIN } from "@/lib/billing/prices";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { balance, count, key, onPlan, reset, st } from "./fake-billing-db";

const FULL = AI_PLAN_LIMITS.BASIC.aiUsd * 1e6;
const withMargin = (usd: number) => usd * (1 + TOPUP_MARGIN);
// Essential work: the allowance to its end, then the balance. (Optional work leaves it earlier: optional-share.test.ts.)
const meter = { scope: "t1", essential: true };

beforeEach(() => {
  reset({ ...onPlan("BASIC"), aiCreditUsd: 10 });
});

describe("what the balance pays is not counted in the allowance", () => {
  it("counts the allowance up to its end and keeps the rest apart", async () => {
    st.usage.set(key(TOTAL), FULL - 100_000);
    await recordCostUsd(meter, 0.4);
    await recordCostUsd(meter, 0.2);
    expect(count(TOTAL)).toBe(FULL);
    expect(count(CREDIT_PAID)).toBe(500_000);
    expect(balance()).toBeCloseTo(10 - withMargin(0.5), 9);
    expect((await allowanceOf(meter)).usedUsd).toBe(AI_PLAN_LIMITS.BASIC.aiUsd);
    expect(await chooseTier(meter, "haiku")).toBe("haiku");
  });

  it("does the same for a render", async () => {
    st.usage.set(key(TOTAL), FULL);
    expect(await chargeAllowance("t1", 0.3)).toEqual({ ok: true, charged: true });
    expect(count(TOTAL)).toBe(FULL);
    expect(count(CREDIT_PAID)).toBe(300_000);
    expect(balance()).toBeCloseTo(10 - withMargin(0.3), 9);
  });

  it("counts what the balance could not pay, and a refund then creates no money", async () => {
    st.tenant.aiCreditUsd = 0.01;
    st.usage.set(key(TOTAL), FULL);
    await recordCostUsd(meter, 0.1);
    expect(balance()).toBe(0);
    const paid = Math.floor((0.01 / (1 + TOPUP_MARGIN)) * 1e6);
    expect(count(CREDIT_PAID)).toBe(paid);
    expect(count(TOTAL)).toBe(FULL + 100_000 - paid);
    await refundAllowance("t1", 0.1);
    expect(balance()).toBeLessThanOrEqual(0.01);
    expect(balance()).toBeCloseTo(0.01, 5);
    expect(count(TOTAL)).toBe(FULL);
    expect(count(CREDIT_PAID)).toBe(0);
  });

  it("takes the whole price or nothing", async () => {
    st.tenant.aiCreditUsd = 1;
    expect(await takeCredit("t1", 2)).toBe(false);
    expect(balance()).toBe(1);
    expect(await takeCredit("t1", 1)).toBe(true);
    expect(balance()).toBe(0);
  });
});

describe("refunds", () => {
  it("gives a balance-paid render back to the balance, and only once", async () => {
    st.usage.set(key(TOTAL), FULL);
    await chargeAllowance("t1", 0.3);
    await refundAllowance("t1", 0.3);
    expect(balance()).toBeCloseTo(10, 9);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(count(TOTAL)).toBe(FULL);
  });

  it("gives a render paid half and half back to both", async () => {
    st.usage.set(key(TOTAL), FULL);
    st.usage.set(key(CREDIT_PAID), 100_000);
    await refundAllowance("t1", 0.3);
    expect(balance()).toBeCloseTo(10 + withMargin(0.1), 9);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(count(TOTAL)).toBe(FULL - 200_000);
  });

  it("gives no balance money for an allowance-paid render after the plan became smaller", async () => {
    reset({ aiCreditUsd: 1 }); // the plan has lapsed: the limit is now far under what was used
    st.usage.set(key(TOTAL), 2_000_000);
    await refundAllowance("t1", 0.5);
    expect(balance()).toBe(1);
    expect(count(TOTAL)).toBe(1_500_000);
  });

  it("two refunds at once give back no more than was paid, and no counter goes below zero", async () => {
    st.usage.set(key(TOTAL), 100_000);
    st.usage.set(key(CREDIT_PAID), 300_000);
    await Promise.all([refundAllowance("t1", 0.3), refundAllowance("t1", 0.3)]);
    expect(balance()).toBeCloseTo(10 + withMargin(0.3), 9);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(count(TOTAL)).toBe(0);
  });
});

describe("two renders at once", () => {
  it("cannot share one balance: the second is refused and counts nothing", async () => {
    st.tenant.aiCreditUsd = withMargin(0.3);
    st.usage.set(key(TOTAL), FULL);
    const r = await Promise.all([chargeAllowance("t1", 0.3), chargeAllowance("t1", 0.3)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(balance()).toBeCloseTo(0, 9);
    expect(count(CREDIT_PAID)).toBe(300_000);
    expect(count(TOTAL)).toBe(FULL);
  });
});
