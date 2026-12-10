import { beforeEach, describe, expect, it, vi } from "vitest";

// A workspace with no shop has no AI allowance: its chat, assistant and titles are booked against a small fixed monthly budget.

const st = vi.hoisted(() => ({ rows: new Map<string, number>(), fail: false }));
vi.mock("@/lib/db", () => ({
  db: {
    usage: {
      findUnique: vi.fn(async ({ where }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } } }) => {
        if (st.fail) throw new Error("db down");
        const w = where.tenantId_month_metric;
        const c = st.rows.get(`${w.tenantId}|${w.month}|${w.metric}`);
        return c === undefined ? null : { count: c };
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
        const w = where.tenantId_month_metric;
        const k = `${w.tenantId}|${w.month}|${w.metric}`;
        st.rows.set(k, st.rows.has(k) ? st.rows.get(k)! + update.count.increment : create.count);
      }),
    },
  },
}));

import { ASSISTANT_QUESTION_MICRO, bookNoShop, NO_SHOP_AI_USD, noShopRoom, noShopSpentMicro, TITLE_MICRO } from "@/lib/chat/no-shop-budget";
import { ASSUMPTIONS } from "@/lib/billing/economics";

beforeEach(() => {
  st.rows.clear();
  st.fail = false;
});

describe("the no-shop AI budget", () => {
  it("is small: no more than a free store may cost a month, plus one call over", () => {
    expect(NO_SHOP_AI_USD).toBeLessThanOrEqual(ASSUMPTIONS.maxFreeUsd + 0.1);
    expect(ASSISTANT_QUESTION_MICRO).toBeGreaterThan(0);
    expect(TITLE_MICRO).toBeGreaterThan(0);
  });

  it("records every booking and stops once the month's budget is spent", async () => {
    expect(await noShopRoom("w1")).toBe(true);
    await bookNoShop("w1", 1000);
    await bookNoShop("w1", 2000);
    expect(await noShopSpentMicro("w1")).toBe(3000);
    await bookNoShop("w1", NO_SHOP_AI_USD * 1e6);
    expect(await noShopRoom("w1")).toBe(false);
    // Another workspace has its own budget.
    expect(await noShopRoom("w2")).toBe(true);
  });

  it("never books a call as free, and a failed read says no room", async () => {
    await bookNoShop("w1", 0);
    expect(await noShopSpentMicro("w1")).toBe(1);
    st.fail = true;
    expect(await noShopRoom("w1")).toBe(false);
  });
});
