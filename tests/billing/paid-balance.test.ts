// B1: money already paid from the top-up balance is not taken out of the plan bought or renewed afterwards.
// B6: the billing page asks Wayl about this workspace's own unsettled invoices.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const wayl = vi.hoisted(() => ({ paid: new Set<string>(), asked: [] as string[], hang: false }));
vi.mock("@/lib/db", async () => (await import("../ai/fake-billing-db")).fakeDbModule());
vi.mock("@/lib/billing/wayl", async (original) => {
  const real = await original<typeof import("@/lib/billing/wayl")>();
  return {
    ...real,
    getLink: async (id: string) => {
      wayl.asked.push(id);
      if (wayl.hang) return new Promise<never>(() => undefined);
      return { id, status: wayl.paid.has(id) ? real.PAID_STATUS : "Created", total: 1000 };
    },
  };
});
vi.mock("@/app/app/data", () => ({ loadConnections: async () => [] }));

import { settlePending } from "@/app/app/billing/load";
import { allowanceOf, chooseTier, CREDIT_PAID, recordCostUsd, TOTAL } from "@/lib/ai/meter";
import { refundAllowance } from "@/lib/ai/render-spend";
import { confirmInvoice, INVOICE_TTL_MS } from "@/lib/billing/invoices";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { balance, count, onPlan, reset, st } from "../ai/fake-billing-db";

const FULL = AI_PLAN_LIMITS.BASIC.aiUsd * 1e6;
// Essential work, so that the whole allowance is used before the balance.
const meter = { scope: "t1", essential: true };

function invoice(id: string, over: Record<string, unknown> = {}): string {
  st.invoices.push({ id, tenantId: "t1", storeId: null, product: "AI", plan: "BASIC", amountIqd: 1000, status: "PENDING", env: "live", url: "https://wayl.example/x", paidAt: null, createdAt: new Date(), ...over });
  wayl.paid.add(id);
  return id;
}

beforeEach(() => {
  wayl.paid.clear();
  wayl.asked = [];
  wayl.hang = false;
});

describe("a plan paid for after the balance was used (B1)", () => {
  it("an early renewal leaves the whole new allowance", async () => {
    reset({ ...onPlan("BASIC"), aiCreditUsd: 10 });
    await recordCostUsd(meter, AI_PLAN_LIMITS.BASIC.aiUsd);
    await recordCostUsd(meter, 7.7);
    expect(await confirmInvoice(invoice("a"))).toBe("paid");
    // $7.70 with the margin is $10.01: the last cent was not paid, and only that is counted in the month's cost besides the plan.
    expect(count(TOTAL)).toBe(FULL + 7_700_000 - Math.floor((10 / 1.3) * 1e6));
    expect((await allowanceOf(meter)).usedUsd).toBe(0);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(await chooseTier(meter, "haiku")).toBe("haiku");
  });

  it("a first purchase is not eaten by what a Free workspace paid from its balance", async () => {
    reset({ aiCreditUsd: 10 });
    await recordCostUsd(meter, 0.01);
    st.usage.set(`t1|${new Date().toISOString().slice(0, 7)}|${TOTAL}`, 80_000); // Free allowance used up
    await recordCostUsd(meter, 5);
    await confirmInvoice(invoice("a"));
    expect((await allowanceOf(meter)).usedUsd).toBe(0);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(await chooseTier(meter, "haiku")).toBe("haiku");
  });

  it("a failed render of the new period is not given back as balance money from before the payment", async () => {
    reset({ ...onPlan("BASIC"), aiCreditUsd: 10 });
    await recordCostUsd(meter, AI_PLAN_LIMITS.BASIC.aiUsd);
    await recordCostUsd(meter, 2);
    await confirmInvoice(invoice("a"));
    const left = balance();
    const cost = count(TOTAL);
    await recordCostUsd(meter, 0.5);
    await refundAllowance("t1", 0.5);
    expect(balance()).toBe(left);
    expect(count(TOTAL)).toBe(cost);
    expect((await allowanceOf(meter)).usedUsd).toBe(0);
  });
});

describe("a renewal after optional work went on from the balance", () => {
  it("leaves the whole new allowance: what the balance paid past the optional share is not counted in it", async () => {
    reset({ ...onPlan("BASIC"), aiCreditUsd: 10 });
    await recordCostUsd({ scope: "t1" }, AI_PLAN_LIMITS.BASIC.aiUsd); // 70 % from the allowance, the rest from the balance
    expect(count(TOTAL)).toBe(FULL * 0.7);
    expect(count(CREDIT_PAID)).toBe(FULL * 0.3);
    expect(await confirmInvoice(invoice("a"))).toBe("paid");
    expect((await allowanceOf(meter)).usedUsd).toBe(0);
    expect(count(CREDIT_PAID)).toBe(0);
  });
});

describe("a missed webhook, the buyer opens the billing page (B6)", () => {
  beforeEach(() => reset());

  it("applies this workspace's paid invoice and leaves another workspace's alone", async () => {
    invoice("mine");
    invoice("theirs", { tenantId: "t2" });
    await settlePending("t1");
    expect(st.invoices.map((i) => i.status)).toEqual(["PAID", "PENDING"]);
    expect(st.tenant.gituasPlan).toBe("BASIC");
    expect(wayl.asked).toEqual(["mine"]);
  });

  it("asks about the newest three with a link, not older than the daily sweep's age, and not the returned one again", async () => {
    invoice("nolink", { url: null });
    invoice("old", { createdAt: new Date(Date.now() - INVOICE_TTL_MS - 60_000) });
    for (let n = 1; n <= 4; n++) invoice(`p${n}`, { createdAt: new Date(Date.now() - n * 60_000) });
    wayl.paid.clear();
    await settlePending("t1", "p1");
    expect(wayl.asked.sort()).toEqual(["p2", "p3"]);
  });

  it("does not hold the page when Wayl does not answer", async () => {
    vi.useFakeTimers();
    try {
      invoice("a");
      wayl.hang = true;
      let done = false;
      const p = settlePending("t1").then(() => (done = true));
      await vi.advanceTimersByTimeAsync(4_100);
      expect(done).toBe(true);
      await p;
    } finally {
      vi.useRealTimers();
    }
  });

  it("the billing page calls it before it reads the plan and the invoices", () => {
    const page = readFileSync("src/app/app/billing/page.tsx", "utf8");
    expect(page.indexOf("await settlePending(ws.id, sp.invoice)")).toBeGreaterThan(0);
    expect(page.indexOf("await settlePending(ws.id, sp.invoice)")).toBeLessThan(page.indexOf("loadInvoices(ws.id)"));
  });
});
