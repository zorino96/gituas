import { describe, expect, it } from "vitest";

import { ASSUMPTIONS, paymentFeeIqdOf, RENDER_USD, worstCaseCostUsd } from "@/lib/billing/economics";
import { usdIqdRate } from "@/lib/billing/prices";
import { COST_KEYS, PARTNER_SHARE, computeSales, sumTotals, type MonthUsage, type SaleInvoice, type UsageByMonth } from "@/lib/partners/earnings-calc";

const d = (s: string) => new Date(s);
const RATE = ASSUMPTIONS.iqdPerUsd;
const usage = (o: Record<string, Partial<MonthUsage>>): UsageByMonth =>
  new Map(Object.entries(o).map(([m, u]) => [m, { aiMicro: 0, noshopMicro: 0, images: 0, videosLite: 0, videosPro: 0, ...u }]));
const inv = (id: string, over: Partial<SaleInvoice> = {}): SaleInvoice => ({ id, product: "SHOP", plan: "MERCHANT", amountIqd: 15_500, paidAt: d("2026-10-01T00:00:00Z"), ...over });
const part = (s: { parts: { key: string; iqd: number; basis: string }[] }, key: string) => s.parts.find((p) => p.key === key)!;
const near = (a: number, b: number, tol = 2) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol);

// 2026-10-01 + 30 days ends 2026-10-31 00:00 UTC: the whole period is inside October, and "now" below is after it.
const AFTER = d("2026-12-01T00:00:00Z");

describe("one sale: half of the PROFIT, not of the revenue", () => {
  it("revenue minus the payment fee minus every cost, then half", () => {
    const [s] = computeSales([inv("a")], usage({ "2026-10": { aiMicro: 200_000, images: 2, videosLite: 1 } }), AFTER);
    expect(s.status).toBe("earned");
    expect(s.revenueIqd).toBe(15_500);
    expect(s.feeIqd).toBe(paymentFeeIqdOf(15_500));
    expect(s.costsIqd).toBe(s.parts.reduce((n, p) => n + p.iqd, 0));
    expect(s.profitIqd).toBe(s.revenueIqd - s.feeIqd - s.costsIqd);
    expect(s.shareIqd).toBe(Math.round(s.profitIqd * PARTNER_SHARE));
    // not half of the revenue, and clearly less than half of what is left after the fee alone
    expect(s.shareIqd).toBeLessThan(Math.round(s.revenueIqd * 0.5));
    expect(s.shareIqd).toBeLessThan(Math.round((s.revenueIqd - s.feeIqd) * 0.5));
  });

  it("profit is never below zero, whatever the customer cost", () => {
    const [s] = computeSales([inv("a")], usage({ "2026-10": { aiMicro: 50_000_000, images: 400, videosPro: 400 } }), AFTER);
    expect(s.costsIqd).toBeGreaterThan(s.revenueIqd);
    expect(s.profitIqd).toBe(0);
    expect(s.shareIqd).toBe(0);
  });

  it("every cost part is counted, with how it was known", () => {
    const [s] = computeSales([inv("a")], usage({ "2026-10": { aiMicro: 300_000, noshopMicro: 20_000, images: 3, videosLite: 2, videosPro: 1 } }), AFTER);
    expect(s.parts.map((p) => p.key)).toEqual([...COST_KEYS]);
    const w = worstCaseCostUsd("MERCHANT");
    // October has 31 days and the period covers 30 of them: the whole month's cost falls on the covered time.
    near(part(s, "ai").iqd, 0.32 * RATE);
    near(part(s, "pictures").iqd, 3 * RENDER_USD.image * RATE);
    near(part(s, "videos").iqd, 3 * RENDER_USD.video * RATE);
    near(part(s, "voice").iqd, w.notes * RATE);
    near(part(s, "infra").iqd, w.infra * RATE);
    expect(part(s, "ai").basis).toBe("recorded");
    expect(part(s, "pictures").basis).toBe("counted");
    expect(part(s, "videos").basis).toBe("counted");
    expect(part(s, "voice").basis).toBe("assumed");
    expect(part(s, "infra").basis).toBe("assumed");
    for (const p of s.parts) expect(p.iqd, p.key).toBeGreaterThan(0);
  });

  it("on a paid AI plan the renders are already inside the AI figure (not counted twice)", () => {
    const [s] = computeSales([inv("a", { product: "AI", plan: "PRO", amountIqd: 29_000 })], usage({ "2026-10": { aiMicro: 1_000_000, images: 5, videosLite: 5 } }), AFTER);
    expect(part(s, "pictures")).toMatchObject({ iqd: 0, basis: "included" });
    expect(part(s, "videos")).toMatchObject({ iqd: 0, basis: "included" });
    expect(part(s, "voice")).toMatchObject({ iqd: 0, basis: "included" });
    near(part(s, "ai").iqd, 1 * RATE);
  });

  it("a month with no counters costs only the assumed parts, not nothing and not a crash", () => {
    const [s] = computeSales([inv("a")], new Map(), AFTER);
    expect(part(s, "ai").iqd).toBe(0);
    expect(s.costsIqd).toBeGreaterThan(0);
    expect(s.shareIqd).toBeGreaterThan(0);
  });

  it("a payment with no paid date is no sale", () => {
    expect(computeSales([{ ...inv("a"), paidAt: null as unknown as Date }], new Map(), AFTER)).toEqual([]);
  });
});

describe("overlapping periods of one workspace split the costs by time", () => {
  it("two invoices that overlap share the overlap equally and the total is the month's cost once", () => {
    // A: Oct 1 .. Oct 31, B: Oct 16 .. Nov 15. October's AI is $3.10, so $0.10 a day; November has none.
    const u = usage({ "2026-10": { aiMicro: 3_100_000 } });
    const [a, b] = computeSales([inv("a"), inv("b", { paidAt: d("2026-10-16T00:00:00Z") })], u, AFTER);
    near(part(a, "ai").iqd, (1.5 + 0.75) * RATE); // 15 days alone + half of the 15 shared
    near(part(b, "ai").iqd, (0.75 + 0.1) * RATE); // half of the 15 shared + Oct 31 alone
    near(part(a, "ai").iqd + part(b, "ai").iqd, 3.1 * RATE); // all of October, once
  });

  it("the same invoice alone carries the whole cost of the month, also of the day it does not cover", () => {
    const u = usage({ "2026-10": { aiMicro: 3_100_000 } });
    const [a] = computeSales([inv("a")], u, AFTER);
    near(part(a, "ai").iqd, 3.1 * RATE);
  });

  it("infrastructure belongs to each invoice (each plan has its own share), the recorded costs are what is split", () => {
    const [a, b] = computeSales([inv("a"), inv("b", { paidAt: d("2026-10-01T00:00:00Z"), id: "b" })], new Map(), AFTER);
    near(part(a, "infra").iqd, worstCaseCostUsd("MERCHANT").infra * RATE);
    near(part(b, "infra").iqd, worstCaseCostUsd("MERCHANT").infra * RATE);
  });
});

describe("pending while the period runs, earned (final) once it ended", () => {
  const u = usage({ "2026-10": { aiMicro: 600_000 } });

  it("pending: the costs so far plus the rest of the period at the plan's expected rate", () => {
    const now = d("2026-10-11T00:00:00Z"); // 10 of 30 days in
    const [s] = computeSales([inv("a")], u, now);
    expect(s.status).toBe("pending");
    expect(s.periodEnd.toISOString()).toBe("2026-10-31T00:00:00.000Z");
    // the running month is spread over the 10 days seen so far: all $0.60 belong to these 10 days
    near(part(s, "ai").iqd, 0.6 * RATE + (worstCaseCostUsd("MERCHANT").ai * (20 / 30)) * RATE);
    near(s.restIqd, worstCaseCostUsd("MERCHANT").total * (20 / 30) * RATE, 3);
    expect(s.restIqd).toBeGreaterThan(0);
    expect(s.restIqd).toBeLessThan(s.costsIqd);
  });

  it("the estimate shrinks to the real figure when the period has ended", () => {
    const pending = computeSales([inv("a")], u, d("2026-10-11T00:00:00Z"))[0];
    const earned = computeSales([inv("a")], u, AFTER)[0];
    expect(earned.status).toBe("earned");
    expect(earned.restIqd).toBe(0);
    // the worst-case rest is far above what this customer really used
    expect(earned.costsIqd).toBeLessThan(pending.costsIqd);
    expect(earned.shareIqd).toBeGreaterThan(pending.shareIqd);
  });

  it("a sale that reads the calendar counters is earned when the month its period ended in is over, not a moment before", () => {
    expect(computeSales([inv("a")], u, d("2026-10-31T00:00:00Z"))[0].status).toBe("pending"); // the period is over, October is not
    expect(computeSales([inv("a")], u, d("2026-10-31T23:59:59Z"))[0].status).toBe("pending");
    expect(computeSales([inv("a")], u, d("2026-11-01T00:00:00Z"))[0].status).toBe("earned");
  });

  it("an MCP year runs 365 days; an MCP month, a top-up and a shop plan run 30", () => {
    const year = computeSales([inv("y", { product: "MCP", plan: "UNLIMITED_YEAR", amountIqd: 168_500 })], new Map(), d("2027-01-10T00:00:00Z"))[0];
    expect(year.status).toBe("pending");
    expect(year.periodEnd.toISOString()).toBe("2027-10-01T00:00:00.000Z");
    for (const [product, plan] of [["MCP", "UNLIMITED"], ["CREDITS", "PACK_5"], ["SHOP", "PRO"]] as const) {
      const s = computeSales([inv("x", { product, plan, amountIqd: 8000 })], new Map(), AFTER)[0];
      expect(s.periodEnd.toISOString(), product).toBe("2026-10-31T00:00:00.000Z");
    }
  });
});

describe("totals and balance", () => {
  it("pending and earned are kept apart, and the balance is earned minus paid out", () => {
    const t = sumTotals(
      [
        { status: "earned", shareIqd: 5000 },
        { status: "earned", shareIqd: 2500 },
        { status: "pending", shareIqd: 4000 },
      ],
      [{ amountIqd: 3000 }, { amountIqd: 1000 }],
    );
    expect(t).toEqual({ pendingIqd: 4000, earnedIqd: 7500, paidIqd: 4000, balanceIqd: 3500 });
  });

  it("a pending share is never part of what can be paid out", () => {
    expect(sumTotals([{ status: "pending", shareIqd: 9999 }], []).balanceIqd).toBe(0);
  });
});

describe("a top-up pays its own cost and takes no share of the recorded costs", () => {
  const PRO = (id = "pro") => inv(id, { product: "SHOP", plan: "PRO", amountIqd: 24_480 });
  const TOPUP = (id = "top", over: Partial<SaleInvoice> = {}) => inv(id, { product: "CREDITS", plan: "PACK_1", amountIqd: 7_750, paidAt: d("2026-10-10T00:00:00Z"), ...over });
  const AI20 = usage({ "2026-10": { aiMicro: 20_000_000 } });

  it("the reviewer's case: a PRO month with $20 of AI on its own earns the partner nothing", () => {
    const [s] = computeSales([PRO()], AI20, AFTER);
    expect(s.profitIqd).toBe(0);
    expect(s.shareIqd).toBe(0);
  });

  it("an overlapping tiny top-up does not take half of the AI cost: the PRO row still carries (nearly) all of it", () => {
    const alone = computeSales([PRO()], AI20, AFTER)[0];
    const [pro, top] = computeSales([PRO(), TOPUP()], AI20, AFTER);
    expect(pro.invoiceId).toBe("pro");
    expect(pro.shareIqd).toBe(0);
    // its recorded AI cost is exactly what it carries alone: nothing went to the top-up
    expect(part(pro, "ai").iqd).toBe(part(alone, "ai").iqd);
    // the top-up: its own cost is the dollars it buys (an unknown pack code: the amount at the checkout rate, / 1.3) at the market
    // rate, the fee is taken as for any sale, no recorded cost, no assumed cost
    // 7,750 is the smallest pack sold: much below it the fee's fixed 600 IQD would leave no profit at all to share.
    const fee = paymentFeeIqdOf(7_750);
    const own = (7_750 / usdIqdRate() / 1.3) * RATE;
    expect(top.feeIqd).toBe(fee);
    near(top.costsIqd, own, 2);
    expect(part(top, "ai")).toMatchObject({ basis: "counted" });
    for (const k of ["pictures", "videos", "voice", "infra"]) expect(part(top, k).iqd, k).toBe(0);
    near(top.shareIqd, 0.5 * (7_750 - fee - own), 2);
    expect(top.shareIqd).toBeGreaterThan(0);
    expect(top.shareIqd).toBeLessThan(200);
  });

  it("a top-up's cost does not depend on the month's recorded usage", () => {
    const quiet = computeSales([TOPUP()], new Map(), AFTER)[0];
    const busy = computeSales([TOPUP()], AI20, AFTER)[0];
    expect(busy.costsIqd).toBe(quiet.costsIqd);
    expect(busy.shareIqd).toBe(quiet.shareIqd);
  });

  it("a STUDIO pack carries its own cost the same way, under pictures", () => {
    const [s] = computeSales([inv("st", { product: "STUDIO", plan: "STUDIO_5K", amountIqd: 5_000 })], usage({ "2026-10": { aiMicro: 9_000_000, images: 50 } }), AFTER);
    near(s.costsIqd, 5_000 / 1.3, 2);
    expect(part(s, "pictures")).toMatchObject({ basis: "counted" });
    expect(part(s, "ai").iqd).toBe(0);
  });

  it("two plan invoices split the recorded cost by their daily price, not equally", () => {
    // A: 31,000 for Oct 1 .. Oct 31 (1,033/day). B: 3,100 for Oct 1 .. Oct 31 (103/day). All of October's $3.10 of AI falls in both.
    const u = usage({ "2026-10": { aiMicro: 3_100_000 } });
    const [a, b] = computeSales([inv("a", { amountIqd: 31_000 }), inv("b", { amountIqd: 3_100 })], u, AFTER);
    const total = 3.1 * RATE;
    near(part(a, "ai").iqd, (total * 10) / 11, 2);
    near(part(b, "ai").iqd, total / 11, 2);
    near(part(a, "ai").iqd + part(b, "ai").iqd, total, 2); // still counted once
  });

  it("recorded cost of a month that no plan invoice covers is charged to no sale", () => {
    // The only plan invoice ends Oct 31; November's AI belongs to nobody (the top-ups paid for it).
    const u = usage({ "2026-10": { aiMicro: 3_100_000 }, "2026-11": { aiMicro: 50_000_000 } });
    const [plan, top] = computeSales([inv("a"), TOPUP("t", { paidAt: d("2026-11-05T00:00:00Z") })], u, AFTER);
    near(part(plan, "ai").iqd, 3.1 * RATE, 2);
    expect(top.costsIqd).toBe(Math.round((7_750 / usdIqdRate() / 1.3) * RATE));
  });

  it("a top-up alone is final the day its own period ends and its cost is known while it runs", () => {
    const running = computeSales([TOPUP()], new Map(), d("2026-10-12T00:00:00Z"))[0];
    expect(running.status).toBe("pending");
    expect(running.restIqd).toBe(0);
    expect(running.costsIqd).toBe(Math.round((7_750 / usdIqdRate() / 1.3) * RATE));
  });

  it("the profit is never below zero, whatever the combination", () => {
    for (const s of computeSales([PRO(), TOPUP(), TOPUP("t2", { amountIqd: 1_000 })], usage({ "2026-10": { aiMicro: 90_000_000, images: 900 } }), AFTER)) {
      expect(s.profitIqd).toBeGreaterThanOrEqual(0);
      expect(s.shareIqd).toBeGreaterThanOrEqual(0);
    }
  });
});
