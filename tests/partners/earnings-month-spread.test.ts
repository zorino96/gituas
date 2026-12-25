import { describe, expect, it } from "vitest";

import { ASSUMPTIONS, RENDER_USD, aiPlanWorstCase } from "@/lib/billing/economics";
import { TOPUP_USD, priceFor, usdIqdRate } from "@/lib/billing/prices";
import { computeSales, expectedUsd, type MonthUsage, type Sale, type SaleInvoice, type UsageByMonth } from "@/lib/partners/earnings-calc";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

// A partner gets half of the REAL profit on whatever day the customer pays, and a month's recorded cost is charged exactly once.

const DAY = 86_400_000;
const RATE = ASSUMPTIONS.iqdPerUsd;
const usage = (o: Record<string, Partial<MonthUsage>>): UsageByMonth =>
  new Map(Object.entries(o).map(([m, u]) => [m, { aiMicro: 0, noshopMicro: 0, images: 0, videosLite: 0, videosPro: 0, ...u }]));
const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);
const ai = (id: string, plan: "BASIC" | "PRO" | "MAX", paidAt: Date): SaleInvoice => ({ id, product: "AI", plan, amountIqd: priceFor("AI", plan)!, paidAt });
const aiIqd = (s: Sale) => s.parts.find((p) => p.key === "ai")!.iqd;
const near = (a: number, b: number, tol: number, what = "") => expect(Math.abs(a - b), `${what} ${a} vs ${b}`).toBeLessThanOrEqual(tol);

/** Gituas must keep half of the real profit of a sale whose plan allowance was used in full, and never less than zero. */
function keepsHalf(s: Sale, plan: "BASIC" | "PRO" | "MAX", what: string): void {
  const real = s.revenueIqd - s.feeIqd - (AI_PLAN_LIMITS[plan].aiUsd + aiPlanWorstCase(plan).infra) * RATE;
  expect(real, what).toBeGreaterThan(0);
  near(s.shareIqd, real / 2, 2, what);
  expect(real - s.shareIqd, what).toBeGreaterThanOrEqual(0);
}

describe("paid on any day of a month, the allowance used right after paying", () => {
  // January, a 31-day month and a 28-day month of 2027.
  const months: [string, number, number][] = [
    ["2027-01", 0, 31],
    ["2027-03", 2, 31],
    ["2027-02", 1, 28],
  ];
  for (const plan of ["BASIC", "PRO", "MAX"] as const) {
    it(`${plan}: Gituas keeps half of the real profit on every payment day`, () => {
      for (const [key, m, days] of months) {
        const used = usage({ [key]: { aiMicro: AI_PLAN_LIMITS[plan].aiUsd * 1e6 } });
        for (let day = 1; day <= days; day++) {
          for (const at of [Date.UTC(2027, m, day), Date.UTC(2027, m, day, 23, 59, 59)]) {
            const paidAt = new Date(at);
            const [done] = computeSales([ai("a", plan, paidAt)], used, new Date(at + 70 * DAY));
            expect(done.status).toBe("earned");
            keepsHalf(done, plan, `${plan} ${paidAt.toISOString()}`);
            // while it runs, the month's whole cost is on it from the first hour
            const [running] = computeSales([ai("a", plan, paidAt)], used, new Date(at + 1000));
            expect(aiIqd(running)).toBeGreaterThanOrEqual(Math.round(AI_PLAN_LIMITS[plan].aiUsd * RATE));
          }
        }
      }
    });
  }
});

describe("a month's recorded cost is charged exactly once", () => {
  const u = usage({ "2027-01": { aiMicro: 6_000_000 } });
  const total = 6 * RATE;
  const later = new Date("2027-06-01T00:00:00Z");

  it("a gap between two paid periods in one month", () => {
    // A ends on 4 January, B starts on 25 January: three covered days of A, seven of B.
    const [a, b] = computeSales([ai("a", "PRO", new Date("2026-12-05T00:00:00Z")), ai("b", "PRO", new Date("2027-01-25T00:00:00Z"))], u, later);
    near(aiIqd(a), total * 0.3, 1);
    near(aiIqd(b), total * 0.7, 1);
  });

  it("several overlapping invoices", () => {
    const sales = computeSales(["01", "05", "09", "20"].map((d) => ai(d, "BASIC", new Date(`2027-01-${d}T00:00:00Z`))), u, later);
    near(sales.reduce((n, s) => n + aiIqd(s), 0), total, sales.length);
  });

  it("a running month: the cost so far, over the covered time so far", () => {
    const paidAt = new Date("2027-01-31T00:00:00Z");
    const [s] = computeSales([ai("a", "PRO", paidAt)], u, new Date("2027-01-31T06:00:00Z"));
    // the recorded cost, then the rest of the period at the plan's expected rate
    near(aiIqd(s), total + AI_PLAN_LIMITS.PRO.aiUsd * ((30 * DAY - DAY / 4) / (30 * DAY)) * RATE, 2);
  });

  it("a month in which nothing was covered is charged to nobody", () => {
    const [s] = computeSales([ai("a", "PRO", new Date("2027-02-01T00:00:00Z"))], u, later);
    expect(aiIqd(s)).toBe(0);
  });

  it("random lives: what the sales carry is the recorded cost of the months that had any covered time", () => {
    let seed = 7;
    const rnd = (n: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    for (let life = 0; life < 400; life++) {
      const shop = life % 2 === 1;
      const plans = shop ? ["MERCHANT", "PRO"] : ["BASIC", "PRO", "MAX"];
      const product = shop ? "SHOP" : "AI";
      const invoices: SaleInvoice[] = Array.from({ length: 1 + rnd(5) }, (_, k) => {
        const plan = plans[rnd(plans.length)];
        return { id: `i${k}`, product, plan, amountIqd: priceFor(product, plan)!, paidAt: new Date(Date.UTC(2027, 0, 1) + rnd(200) * DAY + rnd(DAY)) };
      });
      const counters: Record<string, Partial<MonthUsage>> = {};
      for (let m = 0; m < 9; m++) {
        counters[monthOf(Date.UTC(2027, m, 1))] = { aiMicro: rnd(9_000_000), noshopMicro: rnd(100_000), images: shop ? rnd(20) : 0, videosLite: shop ? rnd(5) : 0 };
      }
      const now = Date.UTC(2027, 0, 1) + rnd(280) * DAY + rnd(DAY);
      const sales = computeSales([...invoices, { id: "top", product: "CREDITS", plan: "CREDITS_5", amountIqd: 7750, paidAt: new Date(Date.UTC(2027, 1, 1)) }], usage(counters), new Date(now));

      let recordedUsd = 0;
      for (const [key, c] of Object.entries(counters)) {
        const from = Date.parse(`${key}-01T00:00:00Z`);
        const to = Math.min(Date.UTC(2027, Number(key.slice(5)), 1), now);
        const covered = from < to && invoices.some((i) => i.paidAt.getTime() < to && i.paidAt.getTime() + 30 * DAY > from);
        if (covered) recordedUsd += (c.aiMicro! + c.noshopMicro!) / 1e6 + c.images! * RENDER_USD.image + c.videosLite! * RENDER_USD.video;
      }
      let charged = 0;
      for (const s of sales.filter((x) => x.product !== "CREDITS")) {
        const rest = (Math.max(0, s.periodEnd.getTime() - Math.max(now, s.paidAt.getTime())) / (30 * DAY)) * RATE;
        const e = expectedUsd(s.product, s.plan);
        for (const p of s.parts) {
          if (p.key === "ai" || p.key === "pictures" || p.key === "videos") charged += p.iqd - e[p.key] * rest;
        }
      }
      near(charged, recordedUsd * RATE, 3 * invoices.length, `life ${life}`);
    }
  });
});

describe("a top-up costs what its dollars cost at the market rate, not what its dinar were worth", () => {
  const paidAt = new Date("2027-01-10T00:00:00Z");
  const later = new Date("2027-06-01T00:00:00Z");
  const top = (plan: string, amountIqd: number) => computeSales([{ id: "t", product: "CREDITS", plan, amountIqd, paidAt }], new Map(), later)[0];

  it("every pack: Gituas keeps half of the real profit", () => {
    for (const [plan, usd] of Object.entries(TOPUP_USD)) {
      const s = top(plan, priceFor("CREDITS", plan)!);
      const real = s.revenueIqd - s.feeIqd - (usd / 1.3) * RATE;
      expect(s.costsIqd).toBe(Math.round((usd / 1.3) * RATE));
      near(s.shareIqd, Math.max(0, real) / 2, 1, plan);
    }
  });

  it("the pack's dollars count, whatever dinar were charged; an unknown pack is read from the amount at the checkout rate", () => {
    expect(top("CREDITS_5", 9_000).costsIqd).toBe(Math.round((5 / 1.3) * RATE));
    expect(top("GONE", 7_750).costsIqd).toBe(Math.round((7_750 / usdIqdRate() / 1.3) * RATE));
  });

  it("a STUDIO pack is a dinar balance and stays as it was", () => {
    const [s] = computeSales([{ id: "s", product: "STUDIO", plan: "STUDIO_5K", amountIqd: 5_000, paidAt }], new Map(), later);
    expect(s.costsIqd).toBe(Math.round(5_000 / 1.3));
  });
});
