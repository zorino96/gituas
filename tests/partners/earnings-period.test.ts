import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { PERIOD_CARRY, PERIOD_END, PERIOD_TOTAL } from "@/lib/ai/period";
import { ASSUMPTIONS, aiPlanWorstCase } from "@/lib/billing/economics";
import { nextPaidUntil, priceFor } from "@/lib/billing/prices";
import { GIVEN_BACK } from "@/lib/billing/refill";
import { COST_METRICS, computeSales, GIVEN_BACK_METRIC, PERIOD_METRICS, type MonthUsage, type PeriodUse, type Sale, type SaleInvoice, type UsageByMonth, type UsageByPeriod } from "@/lib/partners/earnings-calc";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

// Each payment of an AI plan opens a period with a counter of its own (src/lib/ai/period.ts). A partner's share is worked out from that
// counter, so it is half of the real profit whenever the allowance was used and whenever the sale is stored.

const DAY = 86_400_000;
const HOUR = 3_600_000;
const RATE = ASSUMPTIONS.iqdPerUsd;
type Plan = "BASIC" | "PRO" | "MAX";
const PLANS: readonly Plan[] = ["BASIC", "PRO", "MAX"];
const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);
const ai = (id: string, plan: Plan, at: number): SaleInvoice => ({ id, product: "AI", plan, amountIqd: priceFor("AI", plan)!, paidAt: new Date(at) });
const mcp = (id: string, at: number): SaleInvoice => ({ id, product: "MCP", plan: "MCP", amountIqd: priceFor("MCP", "MCP") ?? 15_300, paidAt: new Date(at) });
const near = (a: number, b: number, tol: number, what = "") => expect(Math.abs(a - b), `${what} ${a} vs ${b}`).toBeLessThanOrEqual(tol);
const realProfit = (s: Pick<Sale, "revenueIqd" | "feeIqd">, plan: Plan, usedUsd: number): number => s.revenueIqd - s.feeIqd - (usedUsd + aiPlanWorstCase(plan).infra) * RATE;

/** The rows of a payment that opened a period of 30 days in which this much was used. */
const row = (usedMicro: number, endMs: number | null = null, carriedMicro = 0): PeriodUse => ({ usedMicro, carriedMicro, endMs });

/** The books of a workspace, written the way the meter writes them: every use in its calendar month and in the period it was made in. */
function books() {
  const months = new Map<string, MonthUsage>();
  const periods = new Map<number, PeriodUse>();
  return {
    use(at: number, usd: number, period: number | null) {
      const m = months.get(monthOf(at)) ?? months.set(monthOf(at), { aiMicro: 0, noshopMicro: 0, images: 0, videosLite: 0, videosPro: 0 }).get(monthOf(at))!;
      m.aiMicro += Math.round(usd * 1e6);
      if (period !== null) periods.set(period, row((periods.get(period)?.usedMicro ?? 0) + Math.round(usd * 1e6)));
    },
    months: months as UsageByMonth,
    periods: periods as UsageByPeriod,
  };
}

describe("a partner's share from the counter of the payment itself", () => {
  it("twelve renewals, the whole allowance used on any day, stored by the daily run: Gituas keeps half of every sale", () => {
    for (const plan of PLANS) {
      const allowance = AI_PLAN_LIMITS[plan].aiUsd;
      for (const usedAfter of [0, 1, 5, 14, 27, 29]) {
        const first = Date.UTC(2027, 0, 15, 9);
        const invoices = Array.from({ length: 12 }, (_, k) => ai(`i${k}`, plan, first + k * 30 * DAY));
        const b = books();
        const stored = new Map<string, Sale>();
        const last = first + 13 * 30 * DAY;
        const uses = invoices.map((i) => ({ at: i.paidAt.getTime() + usedAfter * DAY + 3_600_000, period: i.paidAt.getTime() }));
        for (let day = Date.UTC(2027, 0, 15); day <= last; day += DAY) {
          for (const u of uses) if (u.at >= day - DAY && u.at < day) b.use(u.at, allowance, u.period);
          const known = invoices.filter((i) => i.paidAt.getTime() <= day);
          for (const s of computeSales(known, b.months, new Date(day), b.periods)) if (s.status === "earned" && !stored.has(s.invoiceId)) stored.set(s.invoiceId, s);
        }
        expect(stored.size, `${plan} ${usedAfter}`).toBe(12);
        for (const s of stored.values()) {
          const real = realProfit(s, plan, allowance);
          expect(real).toBeGreaterThan(0);
          near(s.shareIqd, real / 2, 2, `${plan} used ${usedAfter} days after paying`);
        }
      }
    }
  });

  it("two payments in one calendar month: each carries its own use, not the other's", () => {
    for (const plan of PLANS) {
      const allowance = AI_PLAN_LIMITS[plan].aiUsd;
      const [p1, p2] = [Date.UTC(2027, 0, 1), Date.UTC(2027, 0, 31)];
      const b = books();
      b.use(p1 + DAY, allowance, p1);
      b.use(p2 + 3_600_000, allowance, p2);
      for (const s of computeSales([ai("a", plan, p1), ai("b", plan, p2)], b.months, new Date(Date.UTC(2027, 5, 1)), b.periods)) near(s.shareIqd, realProfit(s, plan, allowance) / 2, 2, plan);
    }
  });

  it("a sale is final an hour after its period ends (the last calls are booked by then), and nothing used later moves it", () => {
    const [p1, p2] = [Date.UTC(2027, 0, 15), Date.UTC(2027, 1, 14)];
    const b = books();
    b.use(p1 + DAY, 2, p1);
    const sales = [ai("a", "PRO", p1), ai("b", "PRO", p2)];
    const at = (ms: number) => computeSales(sales.filter((i) => i.paidAt.getTime() <= ms), b.months, new Date(ms), b.periods)[0];
    expect(at(p2 - 1).status).toBe("pending");
    expect(at(p2 + HOUR - 1).status).toBe("pending");
    const done = at(p2 + HOUR);
    expect(done.status).toBe("earned");
    b.use(p2 + DAY, 10, p2);
    expect(at(p2 + 2 * DAY)).toEqual(done);
  });

  it("use before the payment or after the plan is not the sale's: a free shop's use stays with nobody", () => {
    const p = Date.UTC(2027, 0, 20);
    const b = books();
    b.use(p - 5 * DAY, 0.28, null);
    b.use(p + DAY, 1, p);
    b.use(p + 40 * DAY, 0.08, null);
    const [s] = computeSales([ai("a", "BASIC", p)], b.months, new Date(p + 90 * DAY), b.periods);
    near(s.parts.find((x) => x.key === "ai")!.iqd, 1 * RATE, 1);
  });

  it("a period that began a moment after its payment is still its own (two payments confirmed in the same instant)", () => {
    const p = Date.UTC(2027, 0, 10);
    const [a, b] = computeSales([ai("a", "PRO", p), ai("b", "MAX", p)], new Map(), new Date(p + 40 * DAY), new Map([[p, row(1_000_000)], [p + 1, row(7_000_000)]]));
    near(a.parts.find((x) => x.key === "ai")!.iqd, 1 * RATE, 1);
    near(b.parts.find((x) => x.key === "ai")!.iqd, 7 * RATE, 1);
  });

  it("a running sale expects no more than what is left of its allowance", () => {
    const p = Date.UTC(2027, 0, 10);
    const now = new Date(p + DAY);
    const ofAi = (usedMicro: number) => computeSales([ai("a", "PRO", p)], new Map(), now, new Map([[p, row(usedMicro)]]))[0].parts.find((x) => x.key === "ai")!.iqd;
    near(ofAi(10_000_000), 10 * RATE, 1); // all used on the first day: nothing more can come
    near(ofAi(1_000_000), 10 * RATE, 1); // 1 used, 29 days at the expected rate would be 9.67: the 9 that are left
  });
});

describe("another plan beside an AI plan", () => {
  it("the MCP sale carries only what the AI payment did not count, and that exactly once", () => {
    const p = Date.UTC(2027, 0, 10);
    const b = books();
    b.use(p - 2 * DAY, 0.2, null); // free use before the AI plan, while MCP already ran
    b.use(p + DAY, 4, p);
    const m = mcp("m", p - 5 * DAY);
    const [sm, sa] = computeSales([m, ai("a", "BASIC", p)], b.months, new Date(Date.UTC(2027, 5, 1)), b.periods);
    near(sa.parts.find((x) => x.key === "ai")!.iqd, 4 * RATE, 1);
    near(sm.parts.find((x) => x.key === "ai")!.iqd, 0.2 * RATE, 1);
  });

  it("a sale that reads the calendar counters waits for the end of the month its period ended in", () => {
    const p = Date.UTC(2027, 0, 10);
    const status = (at: number) => computeSales([mcp("m", p)], new Map(), new Date(at))[0].status;
    expect(status(p + 30 * DAY)).toBe("pending"); // 9 February
    expect(status(Date.UTC(2027, 2, 1) - 1)).toBe("pending");
    expect(status(Date.UTC(2027, 2, 1))).toBe("earned");
    // a period that ends exactly as a month begins has nothing to wait for
    const q = Date.UTC(2027, 2, 1) - 30 * DAY;
    expect(computeSales([mcp("m", q)], new Map(), new Date(Date.UTC(2027, 2, 1)))[0].status).toBe("earned");
  });

  it("random lives: every dollar of use is on a sale once, or on none when it was outside every paid time", () => {
    let seed = 11;
    const rnd = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let life = 0; life < 300; life++) {
      const b = books();
      const invoices: SaleInvoice[] = [];
      let at = Date.UTC(2027, 0, 1) + rnd(40) * DAY + rnd(DAY);
      let exact = 0;
      for (let k = 0; k < 1 + rnd(5); k++) {
        const plan = PLANS[rnd(3)];
        invoices.push(ai(`a${k}`, plan, at));
        const next = at + (5 + rnd(45)) * DAY; // renewed early, on time or late
        const end = Math.min(next, at + 30 * DAY);
        for (let u = 0; u < 3; u++) {
          const usd = (rnd(1000) / 1000) * (AI_PLAN_LIMITS[plan].aiUsd / 3);
          b.use(at + rnd(Math.max(1, end - at)), usd, at);
          exact += Math.round(usd * 1e6);
        }
        at = next;
      }
      const other = life % 2 ? mcp("m", Date.UTC(2027, 0, 1) + rnd(120) * DAY) : null;
      for (let u = 0; u < 4; u++) b.use(Date.UTC(2027, 0, 1) + rnd(200 * DAY), rnd(300) / 1000, null);
      const sales = computeSales(other ? [...invoices, other] : invoices, b.months, new Date(Date.UTC(2028, 0, 1)), b.periods);
      const aiOf = (s: Sale) => s.parts.find((x) => x.key === "ai")!.iqd;
      near(sales.filter((s) => s.product === "AI").reduce((n, s) => n + aiOf(s), 0), (exact / 1e6) * RATE, invoices.length + 1, `life ${life}`);
      if (other) {
        const all = [...b.months.values()].reduce((n, m) => n + m.aiMicro, 0);
        expect(aiOf(sales.find((s) => s.product === "MCP")!)).toBeLessThanOrEqual(((all - exact) / 1e6) * RATE + 1);
      }
    }
  });
});

describe("a change of plan", () => {
  const TOL = 3; // dinar: each cost part and each share is rounded by itself
  const infraOf = (s: Sale) => s.parts.find((x) => x.key === "infra")!.iqd;
  const aiOf = (s: Sale) => s.parts.find((x) => x.key === "ai")!.iqd;
  const sum = (sales: Iterable<Sale>, f: (s: Sale) => number) => [...sales].reduce((n, s) => n + f(s), 0);
  /** Half of what really was left of these sales, with `usedUsd` of AI used in all. */
  const half = (sales: Sale[], usedUsd: number) => (sum(sales, (s) => s.revenueIqd - s.feeIqd - infraOf(s)) - usedUsd * RATE) / 2;

  it("the unused allowance that went along is the cost of the payment that bought it, whenever it is used", () => {
    // MAX, the next day BASIC: 29 days of MAX become about 126 of BASIC, and the 25 dollars go along to its 4.
    const [p1, p2] = [Date.UTC(2027, 0, 10), Date.UTC(2027, 0, 11)];
    const end = nextPaidUntil("AI", { plan: "MAX", paidUntil: new Date(p1 + 30 * DAY) }, "BASIC", new Date(p2)).getTime();
    expect(end - p2).toBeGreaterThan(100 * DAY);
    const invoices = [ai("a", "MAX", p1), ai("b", "BASIC", p2)];
    for (const usedOn of [5, 40, 120]) {
      const stored = new Map<string, Sale>();
      const periods = (day: number): UsageByPeriod => new Map([[p1, row(0, p1 + 30 * DAY)], [p2, row(day > p2 + usedOn * DAY ? 29_000_000 : 0, end, 25_000_000)]]);
      let least = 0;
      for (let day = p2 + DAY; day <= end + 2 * DAY; day += DAY) {
        const now = computeSales(invoices, new Map(), new Date(day), periods(day));
        // While it waits the earlier sale expects all that went along to be used: what is shown never falls.
        const shown = sum(now, (s) => s.shareIqd);
        expect(shown, `day ${(day - p2) / DAY}`).toBeGreaterThanOrEqual(least - TOL);
        least = Math.max(least, shown);
        for (const s of now) if (s.status === "earned" && !stored.has(s.invoiceId)) stored.set(s.invoiceId, s);
      }
      const all = [...stored.values()];
      expect(all).toHaveLength(2);
      near(aiOf(stored.get("a")!), 25 * RATE, 1);
      near(aiOf(stored.get("b")!), 4 * RATE, 1);
      near(sum(all, (s) => s.shareIqd), half(all, 29), TOL, `used ${usedOn} days after the change`);
      expect(half(all, 29)).toBeGreaterThan(0);
    }
  });

  it("what goes along and is never used costs nobody anything: the earlier sale becomes final when the new plan's time is over", () => {
    const [p1, p2] = [Date.UTC(2027, 0, 10), Date.UTC(2027, 0, 20)];
    const end = p2 + 60 * DAY;
    const periods: UsageByPeriod = new Map([[p1, row(1_000_000, p1 + 30 * DAY)], [p2, row(2_000_000, end, 9_000_000)]]);
    const at = (ms: number) => computeSales([ai("a", "PRO", p1), ai("b", "BASIC", p2)], new Map(), new Date(ms), periods);
    const [waits] = at(end - 1);
    expect([waits.status, aiOf(waits)]).toEqual(["pending", 10 * RATE]); // 1 used, 2 of the 9 used since, the other 7 may still be
    expect(waits.restIqd).toBe(7 * RATE);
    const [a, b] = at(end + HOUR);
    expect([a.status, aiOf(a), a.restIqd]).toEqual(["earned", 3 * RATE, 0]);
    expect([b.status, aiOf(b)]).toEqual(["earned", 0]);
  });

  it("a payment whose time is longer than a month is final only when that time is over, and carries the hosting of all of it", () => {
    const p = Date.UTC(2027, 0, 10);
    const end = p + 44 * DAY;
    const at = (ms: number, used: number) => computeSales([ai("a", "PRO", p)], new Map(), new Date(ms), new Map([[p, row(used, end)]]))[0];
    expect(at(p + 31 * DAY, 1_000_000).status).toBe("pending");
    const done = at(end + HOUR, 10_000_000);
    expect([done.status, done.periodEnd.getTime(), aiOf(done)]).toEqual(["earned", end, 10 * RATE]);
    near(infraOf(done), aiPlanWorstCase("PRO").infra * RATE * (44 / 30), 1);
  });

  it("an early renewal takes nothing along and closes the payment before", () => {
    const [p1, p2] = [Date.UTC(2027, 0, 10), Date.UTC(2027, 0, 20)];
    const periods: UsageByPeriod = new Map([[p1, row(3_000_000, p1 + 30 * DAY)], [p2, row(0, p2 + 30 * DAY)]]);
    const [a] = computeSales([ai("a", "PRO", p1), ai("b", "PRO", p2)], new Map(), new Date(p2 + DAY), periods);
    expect(aiOf(a)).toBe(3 * RATE); // its counter stopped at 3: nothing more is expected
    expect(a.status).toBe("pending");
  });

  it("a payment that keeps the calendar month is as long as its own row says", () => {
    const p = Date.UTC(2027, 0, 10);
    const months: UsageByMonth = new Map([["2027-02", { aiMicro: 4_000_000, noshopMicro: 0, images: 0, videosLite: 0, videosPro: 0 }]]);
    const periods: UsageByPeriod = new Map([[p, { usedMicro: null, carriedMicro: 0, endMs: p + 45 * DAY }]]);
    const [s] = computeSales([ai("a", "PRO", p)], months, new Date(Date.UTC(2027, 3, 1)), periods);
    expect([s.periodEnd.getTime(), aiOf(s)]).toEqual([p + 45 * DAY, 4 * RATE]);
  });

  it("names the rows as the payment writes them", () => {
    expect(PERIOD_METRICS).toEqual({ used: PERIOD_TOTAL, givenBack: GIVEN_BACK[PERIOD_TOTAL], carried: PERIOD_CARRY, end: PERIOD_END });
    expect(GIVEN_BACK).toEqual({ ai_micro: GIVEN_BACK_METRIC, [PERIOD_TOTAL]: PERIOD_METRICS.givenBack });
    expect(COST_METRICS).toEqual(expect.arrayContaining(Object.values(GIVEN_BACK)));
  });
});
