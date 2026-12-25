// One payment of a Gituas AI plan buys exactly one AI allowance: it is counted from the payment to the end of what it paid for,
// not by calendar month (src/lib/ai/period.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wayl = vi.hoisted(() => ({ links: 0 }));
vi.mock("@/lib/db", async () => (await import("../ai/fake-billing-db")).fakeDbModule());
vi.mock("@/lib/billing/wayl", async (original) => {
  const real = await original<typeof import("@/lib/billing/wayl")>();
  return {
    ...real,
    waylConfigured: () => true,
    getLink: async (id: string) => ({ id, status: real.PAID_STATUS, total: 1000 }),
    createLink: async () => (wayl.links++, { ok: true, link: { id: "L", url: "https://pay/x", status: "Created", total: null } }),
  };
});

import { allowanceOf, chooseTier, CREDIT_PAID, recordCostUsd, spentOf, TOTAL } from "@/lib/ai/meter";
import { aiPeriodOf, PERIOD_END, PERIOD_TOTAL, periodInForce, periodKey } from "@/lib/ai/period";
import { chargeAllowance, refundAllowance } from "@/lib/ai/render-spend";
import { confirmInvoice, startCheckout } from "@/lib/billing/invoices";
import { ASSUMPTIONS } from "@/lib/billing/economics";
import { priceFor, TOPUP_MARGIN } from "@/lib/billing/prices";
import { whatPayingDoes } from "@/lib/billing/what-paying-does";
import { db } from "@/lib/db";
import { computeSales, type Sale, type SaleInvoice } from "@/lib/partners/earnings-calc";
import { periodsOf, usageOf } from "@/lib/partners/earnings";
import { AI_PLAN_LIMITS, SHOP_LIMITS, type AiPlan } from "@/lib/shop/plans";
import { balance, count, reset, st } from "../ai/fake-billing-db";

const DAY = 86_400_000;
// Essential work, so that these cases use each allowance to its end (where optional work leaves it: tests/ai/optional-share.test.ts).
const meter = { scope: "t1", essential: true };
type Paid = Exclude<AiPlan, "FREE">;
const USD = (p: Paid) => AI_PLAN_LIMITS[p].aiUsd;

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));
const daysAhead = (d: Date) => (d.getTime() - Date.now()) / DAY;

let seq = 0;
async function pay(plan: string, product = "AI", storeId: string | null = null): Promise<void> {
  const id = `inv${++seq}`;
  st.invoices.push({ id, tenantId: "t1", storeId, product, plan, amountIqd: 1000, status: "PENDING", env: "live", url: null, paidAt: null, createdAt: new Date() });
  expect(await confirmInvoice(id)).toBe("paid");
}

/** What the running allowance still has, in dollars. */
async function left(): Promise<number> {
  const a = await allowanceOf(meter);
  return Math.round((a.totalUsd - a.usedUsd) * 1e6) / 1e6;
}
const bookUsd = (usd: number) => recordCostUsd(meter, usd);
const given = (plan: Paid, days: number) => ({ gituasPlan: plan, gituasPaidUntil: new Date(Date.now() + days * DAY) });
/** Every month's record of what the workspace cost, in micro-dollars. */
const calendarCost = () => [...st.usage].filter(([k]) => /\|\d{4}-\d{2}\|ai_micro$/.test(k)).reduce((n, [, v]) => n + v, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-20T10:00:00Z");
  seq = 0;
  wayl.links = 0;
  reset();
});
afterEach(() => vi.useRealTimers());

describe("the period a payment opens", () => {
  const row = { gituasPlan: "PRO", gituasPaidUntil: new Date("2027-01-19T00:00:00Z"), gituasPeriodStart: new Date("2026-12-20T00:00:00Z"), gituasPeriodEnd: new Date("2027-01-19T00:00:00Z") };
  it("is in force from its start to its end, and only with an AI plan in force", () => {
    expect(periodInForce(row, new Date("2026-12-20T00:00:00Z"))).toMatchObject({ key: "p2026-12-20T00:00:00.000Z" });
    expect(periodInForce(row, new Date("2027-01-19T00:00:00Z"))).not.toBeNull();
    expect(periodInForce(row, new Date("2026-12-19T23:59:59Z"))).toBeNull();
    expect(periodInForce(row, new Date("2027-01-19T00:00:01Z"))).toBeNull();
    expect(periodInForce({ ...row, gituasPlan: null }, new Date("2027-01-01Z"))).toBeNull();
    expect(periodInForce({ ...row, gituasPeriodStart: null }, new Date("2027-01-01T00:00:00Z"))).toBeNull();
    expect(periodInForce({ ...row, gituasPeriodEnd: null }, new Date("2027-01-01T00:00:00Z"))).toBeNull();
    expect(periodKey(row.gituasPeriodStart)).not.toBe(periodKey(new Date("2026-12-20T00:00:00.005Z")));
  });
});

describe("one payment, one allowance", () => {
  it("is not given again by the 1st of the month, and a renewal gives it back until the new end", async () => {
    await pay("MAX");
    await bookUsd(USD("MAX"));
    at("2027-01-01T09:00:00Z");
    expect(await left()).toBe(0);
    expect(await chooseTier(meter, "haiku")).toBeNull();
    st.tenant.aiCreditUsd = 1; // only the balance pays now
    expect(await chooseTier(meter, "haiku")).toBe("haiku");
    await bookUsd(0.5);
    expect(balance()).toBeCloseTo(1 - 0.5 * (1 + TOPUP_MARGIN), 9);
    at("2027-01-05T10:00:00Z");
    await pay("MAX");
    expect(await left()).toBe(USD("MAX"));
    expect(await allowanceOf(meter)).toMatchObject({ perPayment: true, startsAgain: new Date("2027-02-04T10:00:00Z") });
    expect(st.tenant.gituasPeriodEnd).toEqual(st.tenant.gituasPaidUntil);
  });

  it("is whole for somebody who pays again after a lapse in the same month", async () => {
    at("2026-12-01T10:00:00Z");
    await pay("PRO");
    await bookUsd(USD("PRO"));
    st.tenant.gituasPaidUntil = new Date("2026-12-10T00:00:00Z"); // lapsed
    st.tenant.gituasPeriodEnd = new Date("2026-12-10T00:00:00Z");
    at("2026-12-25T10:00:00Z");
    await pay("PRO");
    expect(await left()).toBe(USD("PRO"));
    expect(await chooseTier(meter, "haiku")).toBe("haiku");
  });

  it.each([
    ["PRO", "MAX"],
    ["MAX", "PRO"],
  ] as const)("a change from %s with $6 used to %s adds what was left unused", async (from, to) => {
    await pay(from);
    await bookUsd(6);
    later(DAY);
    await pay(to);
    expect((await allowanceOf(meter)).totalUsd).toBe(USD(from) - 6 + USD(to));
    expect(await left()).toBe(29);
  });

  it("carries what was already carried, once, and never a negative amount", async () => {
    await pay("BASIC");
    later(DAY);
    await pay("PRO"); // 4 + 10
    later(DAY);
    await pay("MAX"); // 14 + 25
    expect(await left()).toBe(39);
    await bookUsd(39.5); // one call over
    later(DAY);
    await pay("BASIC");
    expect(await left()).toBe(USD("BASIC"));
  });

  it("a plan that was given carries nothing into a bought one", async () => {
    reset(given("PRO", 10));
    await bookUsd(2);
    await pay("MAX");
    expect(await left()).toBe(USD("MAX"));
  });

  it("a plan given by hand follows the calendar month, as before", async () => {
    reset(given("PRO", 40));
    await bookUsd(6);
    expect(count(TOTAL)).toBe(6_000_000);
    expect(st.usage.size).toBe(1);
    expect(await allowanceOf(meter)).toMatchObject({ usedUsd: 6, totalUsd: USD("PRO"), perPayment: false, startsAgain: new Date("2027-01-01T00:00:00Z") });
    at("2027-01-01T09:00:00Z");
    expect(await left()).toBe(USD("PRO"));
  });

  it("the month's counters hold the whole cost across a renewal", async () => {
    await pay("BASIC");
    await bookUsd(3);
    later(DAY);
    await pay("BASIC");
    await bookUsd(2);
    expect(calendarCost()).toBe(5_000_000);
    expect((await spentOf("t1")).total).toBe(5_000_000);
    expect(await left()).toBe(USD("BASIC") - 2);
  });

  it("a payment that leaves the plan reaching further than a month keeps the date and the unused allowance", async () => {
    await pay("MAX");
    later(DAY);
    await pay("BASIC"); // the 29 MAX days are worth about 84 BASIC days
    const until = st.tenant.gituasPaidUntil as Date;
    expect(daysAhead(until)).toBeGreaterThan(60);
    later(DAY);
    await pay("BASIC"); // a link made before; startCheckout refuses a new one
    expect(st.tenant.gituasPaidUntil).toEqual(until);
    expect(st.tenant.gituasPeriodEnd).toEqual(until);
    expect(await left()).toBe(USD("MAX") + 2 * USD("BASIC"));
  });

  it("MCP and shop payments do not touch the period", async () => {
    await pay("PRO");
    await bookUsd(3);
    st.stores.push({ id: "s1", plan: "FREE", planPaidUntil: null });
    const before = { start: st.tenant.gituasPeriodStart, end: st.tenant.gituasPeriodEnd };
    later(DAY);
    await pay("UNLIMITED", "MCP");
    await pay("MERCHANT", "SHOP", "s1");
    expect({ start: st.tenant.gituasPeriodStart, end: st.tenant.gituasPeriodEnd }).toEqual(before);
    expect(await allowanceOf(meter)).toMatchObject({ usedUsd: 3, totalUsd: USD("PRO") + SHOP_LIMITS.MERCHANT.aiUsd, perPayment: true });
  });

  it("two payments a few milliseconds apart are two periods", async () => {
    await pay("PRO");
    await bookUsd(1);
    const first = (await aiPeriodOf("t1"))!.key;
    later(3);
    await pay("PRO");
    expect((await aiPeriodOf("t1"))!.key).not.toBe(first);
    expect(await left()).toBe(USD("PRO"));
  });

  it("falls back to the calendar month when the period columns cannot be read", async () => {
    await pay("PRO");
    await bookUsd(4);
    later(DAY);
    await pay("PRO");
    const fake = db as unknown as { tenant: { findUnique: (a?: { select?: Record<string, boolean> }) => Promise<unknown> } };
    const spy = vi.spyOn(fake.tenant, "findUnique").mockImplementation(async (a) => {
      if (a?.select?.gituasPeriodStart) throw new Error("column does not exist");
      return { ...st.tenant };
    });
    try {
      expect(await aiPeriodOf("t1")).toBeNull();
      expect(await allowanceOf(meter)).toMatchObject({ usedUsd: 4, perPayment: false });
      await bookUsd(1);
      expect(count(TOTAL)).toBe(5_000_000);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("a workspace that also holds an older shop plan", () => {
  const shop = (plan: string) => st.stores.push({ id: "s1", plan, planPaidUntil: new Date(Date.now() + 20 * DAY) });

  it("stays on the calendar month: an AI renewal gives the AI plan's share back, never the shop's again", async () => {
    shop("MAX");
    await pay("BASIC");
    expect(st.tenant.gituasPeriodEnd).toBeNull();
    await bookUsd(SHOP_LIMITS.MAX.aiUsd + USD("BASIC"));
    later(DAY);
    await pay("BASIC");
    expect(await left()).toBe(USD("BASIC"));
    expect(await allowanceOf(meter)).toMatchObject({ perPayment: false });
  });

  it("keeps the whole cost for the partner's share when an early renewal gives an allowance back", async () => {
    shop("MERCHANT");
    let spent = 0;
    const use = async (usd: number) => (await bookUsd(usd), (spent += usd));
    await pay("MAX");
    await use(USD("MAX"));
    later(DAY);
    await pay("MAX"); // the month's counter goes down by the whole allowance
    expect(calendarCost()).toBe(0);
    await use(USD("MAX"));
    later(120 * DAY);
    const rows = [...st.usage].map(([k, count]) => ({ month: k.split("|")[1], metric: k.split("|")[2], count }));
    const paid = st.invoices.map((i) => ({ id: i.id, product: "AI", plan: i.plan, amountIqd: priceFor("AI", i.plan as Paid)!, paidAt: i.paidAt })) as SaleInvoice[];
    const sales = computeSales(paid, usageOf(rows), new Date(), periodsOf(rows));
    const ai = sales.reduce((n, s) => n + s.parts.find((p) => p.key === "ai")!.iqd, 0);
    expect(Math.abs(ai - spent * ASSUMPTIONS.iqdPerUsd)).toBeLessThanOrEqual(2);
  });

  it("gets the shop's share back for an early shop renewal inside a period opened before the shop had a plan", async () => {
    await pay("PRO");
    shop("MERCHANT");
    await bookUsd(USD("PRO") + SHOP_LIMITS.MERCHANT.aiUsd);
    later(DAY);
    const period = (await aiPeriodOf("t1"))!;
    await pay("MERCHANT", "SHOP", "s1");
    expect(await left()).toBe(SHOP_LIMITS.MERCHANT.aiUsd);
    // The period still knows all that was used in it.
    const rows = [...st.usage].map(([k, count]) => ({ month: k.split("|")[1], metric: k.split("|")[2], count }));
    expect(periodsOf(rows).get(period.start.getTime())!.usedMicro).toBe(Math.round((USD("PRO") + SHOP_LIMITS.MERCHANT.aiUsd) * 1e6));
  });

  it("a shop plan that lapsed and is paid again inside the AI period brings its share, not one more", async () => {
    await pay("PRO");
    shop("MERCHANT");
    await bookUsd(USD("PRO") + SHOP_LIMITS.MERCHANT.aiUsd);
    later(2 * DAY);
    Object.assign(st.stores[0], { plan: "FREE", planPaidUntil: new Date(Date.now() - DAY) });
    await pay("MERCHANT", "SHOP", "s1");
    expect(await left()).toBe(SHOP_LIMITS.MERCHANT.aiUsd);
  });

  it("a shop plan bought before the AI plan's own part is used up leaves what was spent as it is", async () => {
    await pay("PRO");
    st.stores.push({ id: "s1", plan: "FREE", planPaidUntil: null });
    await bookUsd(3);
    await pay("MERCHANT", "SHOP", "s1");
    expect(await left()).toBe(USD("PRO") + SHOP_LIMITS.MERCHANT.aiUsd - 3);
  });
});

describe("days that no payment bought", () => {
  it("an old link paid on a plan given for months does not spread one allowance over them", async () => {
    reset(given("PRO", 90));
    await pay("PRO");
    expect(daysAhead(st.tenant.gituasPaidUntil as Date)).toBe(90);
    expect(daysAhead(st.tenant.gituasPeriodEnd as Date)).toBe(30);
    await bookUsd(USD("PRO"));
    at("2027-02-01T09:00:00Z"); // past the paid month, inside the given days
    expect(await left()).toBe(USD("PRO"));
  });

  it("days added by hand to a bought plan are not converted into the period of the next plan", async () => {
    await pay("BASIC");
    st.tenant.gituasPaidUntil = new Date(Date.now() + 365 * DAY);
    later(DAY);
    await pay("PRO");
    expect(daysAhead(st.tenant.gituasPaidUntil as Date)).toBeGreaterThan(150);
    expect(daysAhead(st.tenant.gituasPeriodEnd as Date)).toBe(30);
    expect(await left()).toBe(USD("BASIC") + USD("PRO"));
  });
});

describe("the balance and refunds inside a period", () => {
  const periodRow = async (metric: string) => st.usage.get(`t1|${(await aiPeriodOf("t1"))!.key}|${metric}`) ?? 0;

  it("the balance pays past the allowance, and a refund gives it back to the balance, once", async () => {
    await pay("BASIC");
    st.tenant.aiCreditUsd = 10;
    await bookUsd(USD("BASIC"));
    expect(await chargeAllowance("t1", 0.3)).toEqual({ ok: true, charged: true });
    expect(balance()).toBeCloseTo(10 - 0.3 * (1 + TOPUP_MARGIN), 9);
    expect(await periodRow(PERIOD_TOTAL)).toBe(USD("BASIC") * 1e6);
    await refundAllowance("t1", 0.3);
    expect(balance()).toBeCloseTo(10, 9);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(await periodRow(PERIOD_TOTAL)).toBe(USD("BASIC") * 1e6);
    // Once the period is over there is nothing left to give back a second time.
    st.tenant.gituasPeriodEnd = new Date(Date.now() - 1);
    await refundAllowance("t1", 0.3);
    expect(balance()).toBeCloseTo(10, 9);
  });

  it("a refund of a charge made in the period corrects the period and the month", async () => {
    await pay("PRO");
    await chargeAllowance("t1", 0.5);
    later(1000);
    await refundAllowance("t1", 0.5);
    expect(await left()).toBe(USD("PRO"));
    expect(count(TOTAL)).toBe(0);
  });

  it("a refund of a charge made before the period only corrects the month", async () => {
    await pay("PRO");
    await chargeAllowance("t1", 0.5);
    const charged = new Date();
    later(DAY);
    await pay("PRO");
    await bookUsd(2);
    st.tenant.aiCreditUsd = 3;
    await refundAllowance("t1", 0.5, charged);
    expect(await left()).toBe(USD("PRO") - 2);
    expect(count(TOTAL)).toBe(2_000_000);
    expect(balance()).toBe(3);
  });

  it("a refund of what the balance paid just before a renewal goes back to the balance, and the month keeps what was really spent", async () => {
    await pay("BASIC");
    await bookUsd(USD("BASIC"));
    st.tenant.aiCreditUsd = 1;
    await chargeAllowance("t1", 0.3);
    const charged = new Date();
    later(60_000);
    await pay("BASIC");
    await refundAllowance("t1", 0.3, charged);
    expect(balance()).toBeCloseTo(1, 9);
    expect(count(TOTAL)).toBe(USD("BASIC") * 1e6);
    expect(await left()).toBe(USD("BASIC"));
  });
});

describe("what paying would do", () => {
  const ask = (plan: string, product: "AI" | "MCP" | "SHOP" = "AI", storeId: string | null = null) => whatPayingDoes({ tenantId: "t1", product, plan, storeId });
  const checkout = (product: "AI" | "SHOP", plan: string, storeId: string | null, lang: "en" | "ckb" | "ar") =>
    startCheckout({ tenantId: "t1", product, plan, storeId, origin: "https://gituas.com", returnPath: "/app/billing", lang });

  it("new, renew and change", async () => {
    expect(await ask("PRO")).toMatchObject({ kind: "new", current: null, currentUntil: null, daysLeft: 0 });
    await pay("PRO");
    later(10.5 * DAY);
    const renew = (await ask("PRO"))!;
    expect(renew).toMatchObject({ kind: "renew", current: "PRO", daysLeft: 19 });
    expect(daysAhead(renew.until)).toBe(30);
    const change = (await ask("MAX"))!;
    expect(change).toMatchObject({ kind: "change", current: "PRO", daysLeft: 19 });
    expect(daysAhead(change.until)).toBeCloseTo(30 + (19.5 * 19) / 39, 5);
  });

  it("another plan that was given reads as new, with the days it has", async () => {
    reset(given("PRO", 12));
    const r = (await ask("MAX"))!;
    expect(r).toMatchObject({ kind: "new", current: "PRO", daysLeft: 12 });
    expect(daysAhead(r.until)).toBe(30);
  });

  it("says whether the allowance stays with the month, and whether a change takes the unused part", async () => {
    await pay("PRO");
    expect(await ask("MAX")).toMatchObject({ calendar: false, carries: true });
    st.tenant.gituasPaidUntil = new Date(Date.now() + 300 * DAY); // days added by hand
    expect(await ask("MAX")).toMatchObject({ carries: false });
    st.stores.push({ id: "s1", plan: "PRO", planPaidUntil: new Date(Date.now() + DAY) });
    expect(await ask("MAX")).toMatchObject({ calendar: true });
  });

  it("MCP days are added after what is paid", async () => {
    reset({ mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() + 100 * DAY) });
    const r = (await ask("UNLIMITED", "MCP"))!;
    expect(r).toMatchObject({ kind: "stack", current: "UNLIMITED", daysLeft: 100 });
    expect(daysAhead(r.until)).toBe(130);
  });

  it("is covered when the same plan already reaches further, and the checkout refuses before any money moves", async () => {
    reset(given("PRO", 45));
    st.stores.push({ id: "s1", plan: "PRO", planPaidUntil: new Date(Date.now() + 45 * DAY) });
    expect(await ask("PRO")).toMatchObject({ kind: "covered", currentUntil: st.tenant.gituasPaidUntil, until: st.tenant.gituasPaidUntil });
    expect(await ask("PRO", "SHOP", "s1")).toMatchObject({ kind: "covered" });
    for (const [product, storeId] of [["AI", null], ["SHOP", "s1"]] as const) {
      expect(await checkout(product, "PRO", storeId, "en")).toEqual({ ok: false, error: "This plan already runs until 3 February 2027, longer than a new month. There is nothing to pay now. If you need more AI before then, top up your balance." });
      for (const lang of ["ckb", "ar"] as const) {
        const r = await checkout(product, "PRO", storeId, lang);
        expect(r.ok).toBe(false);
        expect((r as { error: string }).error).not.toContain("{date}");
      }
    }
    expect(st.invoices).toHaveLength(0);
    expect(wayl.links).toBe(0);
  });

  it("exactly a month left is still a renewal", async () => {
    reset(given("PRO", 30));
    expect(await ask("PRO")).toMatchObject({ kind: "renew" });
  });

  it("says nothing for a shop on a test code or one that is not there", async () => {
    st.stores.push({ id: "s1", plan: "UNLIMITED", planPaidUntil: null });
    expect(await ask("PRO", "SHOP", "s1")).toBeNull();
    expect(await ask("PRO", "SHOP", "s2")).toBeNull();
    expect(await ask("PRO", "SHOP", null)).toBeNull();
  });
});

describe("over random histories of payments and spending", () => {
  // A small seeded generator, so a failure can be replayed.
  const rng = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const PLANS = ["BASIC", "PRO", "MAX"] as const;

  it("the allowance never pays more than the allowances bought (one call over per period)", async () => {
    for (let h = 1; h <= 300; h++) {
      const r = rng(h * 7919);
      at("2026-12-20T10:00:00Z");
      reset();
      const step = 0.9 + r() * 3; // the cost of one call
      const spendsAll = r() < 0.5;
      let bought = 0;
      let spent = 0;
      let periods = 0;
      /** Calls while they are allowed: all of them, or a random number. */
      const spend = async (all: boolean) => {
        let calls = all ? Infinity : Math.floor(r() * 6);
        while (calls-- > 0 && (await chooseTier(meter, "haiku"))) spent += await bookUsd(step);
      };
      const moves = 2 + Math.floor(r() * 7);
      for (let m = 0; m < moves; m++) {
        later(1 + Math.floor(r() < 0.3 ? r() * 1000 : r() * 45 * DAY));
        await spend(spendsAll);
        if (r() < 0.7) {
          const plan = PLANS[Math.floor(r() * PLANS.length)];
          await pay(plan);
          bought += USD(plan) * 1e6;
          periods++;
          await spend(spendsAll);
        }
      }
      await spend(true);
      later(Math.floor(r() * 40 * DAY));
      await spend(true);
      expect(spent, `history ${h}`).toBeLessThanOrEqual(bought + periods * Math.ceil(step * 1e6));
      // And who uses each allowance as it arrives gets every one of them in full.
      if (spendsAll) expect(spent, `history ${h}`).toBeGreaterThanOrEqual(bought);
      // Nothing the workspace cost is missing from the months' counters.
      expect(calendarCost(), `history ${h}`).toBe(spent);
    }
  }, 120_000);

  it("a partner gets half of what the payments really left, whatever was changed, renewed or used late, and nothing stored was wrong", async () => {
    const RATE = ASSUMPTIONS.iqdPerUsd;
    let changes = 0;
    for (let h = 1; h <= 200; h++) {
      const r = rng(h * 6007);
      at("2026-12-20T10:00:00Z");
      reset();
      const step = 0.2 + r() * 1.5;
      let spent = 0;
      /** What was used inside a paid time, the only use a payment has to carry. */
      const spend = async () => {
        let calls = r() < 0.3 ? 40 : Math.floor(r() * 6);
        while (calls-- > 0 && (await aiPeriodOf("t1")) && (await chooseTier(meter, "haiku"))) spent += await bookUsd(step);
      };
      const sales = (): Sale[] => {
        const rows = [...st.usage].map(([k, count]) => ({ month: k.split("|")[1], metric: k.split("|")[2], count }));
        const paid = st.invoices.filter((i) => i.paidAt).map((i) => ({ id: i.id, product: "AI", plan: i.plan, amountIqd: priceFor("AI", i.plan as Paid)!, paidAt: i.paidAt })) as SaleInvoice[];
        return computeSales(paid, usageOf(rows), new Date(), periodsOf(rows));
      };
      const stored = new Map<string, Sale>();
      /** The daily run: a sale is stored once, the first day it is final. */
      const day = () => {
        for (const s of sales()) if (s.status === "earned" && !stored.has(s.invoiceId)) stored.set(s.invoiceId, s);
      };
      for (let m = 0; m < 3 + Math.floor(r() * 6); m++) {
        if (m === 0 || r() < 0.6) {
          const before = st.tenant.gituasPlan;
          const plan = PLANS[Math.floor(r() * PLANS.length)];
          await pay(plan);
          if (before && before !== plan) changes++;
        }
        for (let d = 0, n = 1 + Math.floor(r() * 40); d < n; d++) {
          if (r() < 0.2) await spend();
          later(DAY);
          day();
        }
      }
      // Until everything is over: the longest converted time is a few hundred days, and it can be used to its last day.
      for (let d = 0; d < 700 && stored.size < st.invoices.length; d++) {
        if (r() < 0.05) await spend();
        later(DAY);
        day();
      }
      expect(stored.size, `history ${h}`).toBe(st.invoices.length);
      expect([...stored.values()], `history ${h}: what was stored is still what the books say`).toEqual(sales());
      const parts = (key: string) => [...stored.values()].reduce((n, s) => n + s.parts.find((p) => p.key === key)!.iqd, 0);
      const total = (f: (s: Sale) => number) => [...stored.values()].reduce((n, s) => n + f(s), 0);
      const tolerance = 2 * stored.size;
      expect(Math.abs(parts("ai") - (spent / 1e6) * RATE), `history ${h}: every dollar is on one sale`).toBeLessThanOrEqual(tolerance);
      const left = total((s) => s.revenueIqd - s.feeIqd) - parts("infra") - (spent / 1e6) * RATE;
      expect(Math.abs(total((s) => s.shareIqd) - left / 2), `history ${h}: half of what is left`).toBeLessThanOrEqual(tolerance);
    }
    expect(changes).toBeGreaterThan(100);
  }, 240_000);

  it("writes down when the time of each payment ends, and its counter from the start", async () => {
    await pay("BASIC");
    const first = (await aiPeriodOf("t1"))!;
    const row = (key: string, metric: string) => st.usage.get(`t1|${key}|${metric}`);
    expect(row(first.key, PERIOD_TOTAL)).toBe(0);
    expect(row(first.key, PERIOD_END)).toBe(Math.ceil(first.end.getTime() / 60_000));
    later(DAY);
    await pay("PRO"); // the days left of BASIC are converted: longer than a month
    const second = (await aiPeriodOf("t1"))!;
    expect(daysAhead(second.end)).toBeGreaterThan(31);
    expect(row(second.key, PERIOD_END)).toBe(Math.ceil(second.end.getTime() / 60_000));
    expect(row(first.key, PERIOD_END)).toBe(Math.ceil(first.end.getTime() / 60_000));
  });
});
