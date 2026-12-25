import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The read side and the daily freeze, against an in-memory database: the partner sees only their own rows and no personal data,
// a sale is stored once when its period has ended and never rewritten, the balance follows the payouts, and with the flag off nothing runs.

type T = { id: string; referredByPartnerId: string | null; referredAt: Date | null; referralSeq: number | null; name: string; slug: string; ownerId: string; phone: string };
type I = { id: string; tenantId: string; product: string; plan: string; amountIqd: number; status: string; env: string; paidAt: Date | null; createdAt: Date };
type U = { tenantId: string; month: string; metric: string; count: number };
type E = { invoiceId: string; partnerId: string; shopNo: number; product: string; planCode: string; paidAt: Date; periodEnd: Date; revenueIqd: number; feeIqd: number; costsIqd: number; profitIqd: number; shareIqd: number; parts: unknown };
type P = { id: string; partnerId: string; amountIqd: number; paidAt: Date; note: string };
type V = { invoiceId: string; partnerId: string; reason: string };

const store = { tenants: [] as T[], invoices: [] as I[], usage: [] as U[], earnings: [] as E[], payouts: [] as P[], voids: [] as V[] };
const calls = vi.fn();
const pick = <O extends object>(o: O, sel: Record<string, boolean>) => Object.fromEntries(Object.entries(sel).filter(([, v]) => v).map(([k]) => [k, (o as Record<string, unknown>)[k]]));

vi.mock("@/lib/db", () => ({
  db: {
    tenant: {
      findMany: async (a: { where: { referredByPartnerId: { in: string[] } | { not: null } }; select: Record<string, boolean> }) => {
        calls("tenant.findMany", a);
        const w = a.where.referredByPartnerId;
        return store.tenants.filter((t) => ("in" in w ? t.referredByPartnerId !== null && w.in.includes(t.referredByPartnerId) : t.referredByPartnerId !== null)).map((t) => pick(t, a.select));
      },
    },
    invoice: {
      findMany: async (a: { where: { tenantId: { in: string[] }; status?: string; env?: string }; select: Record<string, boolean> }) => {
        calls("invoice.findMany", a);
        return store.invoices.filter((i) => a.where.tenantId.in.includes(i.tenantId) && (!a.where.status || i.status === a.where.status) && (!a.where.env || i.env === a.where.env)).map((i) => pick(i, a.select));
      },
    },
    usage: {
      findMany: async (a: { where: { tenantId: { in: string[] }; metric: { in: string[] } }; select: Record<string, boolean> }) => {
        calls("usage.findMany", a);
        return store.usage.filter((u) => a.where.tenantId.in.includes(u.tenantId) && a.where.metric.in.includes(u.metric)).map((u) => pick(u, a.select));
      },
    },
    partnerEarning: {
      findMany: async (a: { where: { invoiceId: { in: string[] } }; select: Record<string, boolean> }) => store.earnings.filter((e) => a.where.invoiceId.in.includes(e.invoiceId)).map((e) => pick(e, a.select)),
      createMany: async (a: { data: Omit<E, never>[]; skipDuplicates?: boolean }) => {
        calls("partnerEarning.createMany", a);
        let count = 0;
        for (const row of a.data) {
          if (store.earnings.some((e) => e.invoiceId === row.invoiceId)) {
            if (a.skipDuplicates) continue;
            throw new Error("unique");
          }
          store.earnings.push({ ...row });
          count++;
        }
        return { count };
      },
    },
    partnerVoid: {
      findMany: async (a: { where: { invoiceId: { in: string[] } }; select: Record<string, boolean> }) => store.voids.filter((v) => a.where.invoiceId.in.includes(v.invoiceId)).map((v) => pick(v, a.select)),
    },
    partnerPayout: {
      findMany: async (a: { where: { partnerId: string | { in: string[] } }; select: Record<string, boolean> }) => {
        const w = a.where.partnerId;
        return store.payouts.filter((p) => (typeof w === "string" ? p.partnerId === w : w.in.includes(p.partnerId))).map((p) => pick(p, a.select));
      },
    },
  },
}));

import { ownerEarnings, partnerEarnings } from "@/lib/partners/earnings";
import { freezePartnerEarnings } from "@/lib/partners/earnings-run";

const d = (s: string) => new Date(s);
const SECRETS = ["SECRET-SHOP-NAME", "secret-slug", "owner-secret-id", "+9647701234567"];
const tenant = (id: string, partner: string | null, seq: number | null, at = "2026-10-01T00:00:00Z"): T => ({
  id,
  referredByPartnerId: partner,
  referredAt: partner ? d(at) : null,
  referralSeq: seq,
  name: `${SECRETS[0]}-${id}`,
  slug: `${SECRETS[1]}-${id}`,
  ownerId: `${SECRETS[2]}-${id}`,
  phone: SECRETS[3],
});
const inv = (id: string, tenantId: string, over: Partial<I> = {}): I => ({ id, tenantId, product: "SHOP", plan: "MERCHANT", amountIqd: 15_500, status: "PAID", env: "live", paidAt: d("2026-10-01T00:00:00Z"), createdAt: d("2026-09-30T23:00:00Z"), ...over });
const NOW = d("2026-12-01T00:00:00Z");

beforeEach(() => {
  vi.stubEnv("PARTNERS_ENABLED", "1");
  calls.mockClear();
  store.tenants = [tenant("t1", "A", 2), tenant("t2", "A", 1, "2026-10-05T00:00:00Z"), tenant("x1", "B", 1), tenant("n1", null, null)];
  store.invoices = [
    inv("i1", "t1"), // finished in October
    inv("i2", "t2", { paidAt: d("2026-11-25T00:00:00Z"), amountIqd: 31_000, plan: "PRO" }), // still running on 2026-12-01
    inv("i3", "t1", { status: "PENDING", paidAt: null }),
    inv("i4", "t1", { status: "CANCELLED", paidAt: d("2026-10-02T00:00:00Z") }),
    inv("i5", "t1", { env: "test", paidAt: d("2026-10-03T00:00:00Z") }),
    inv("i6", "x1", { amountIqd: 99_000 }),
    inv("i7", "n1", { amountIqd: 77_000 }),
  ];
  store.usage = [{ tenantId: "t1", month: "2026-10", metric: "ai_micro", count: 400_000 }];
  store.earnings = [];
  store.payouts = [];
  store.voids = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("what a partner sees", () => {
  it("only their own sales, numbered by their own shop numbers, and only paid live invoices", async () => {
    const e = await partnerEarnings("A", NOW, "en");
    expect(e.sales.map((s) => [s.shopNo, s.status])).toEqual([
      [1, "pending"], // t2, paid 2026-11-25
      [2, "earned"], // t1, paid 2026-10-01
    ]);
    // another partner's 99,000 and the unreferred 77,000 are nowhere
    expect(JSON.stringify(e)).not.toContain("99000");
    expect(JSON.stringify(e)).not.toContain("77000");
    // pending / cancelled / test invoices give nothing
    expect(e.sales).toHaveLength(2);
    const b = await partnerEarnings("B", NOW, "en");
    expect(b.sales.map((s) => s.revenueIqd)).toEqual([99_000]);
  });

  it("no personal data: the queries never select it and the answer never holds it", async () => {
    const e = await partnerEarnings("A", NOW, "en");
    const out = JSON.stringify(e);
    for (const secret of SECRETS) expect(out).not.toContain(secret);
    expect(out).not.toMatch(/t1|t2|"i1"|"i2"/);
    const tenantSelect = (calls.mock.calls.find((c) => c[0] === "tenant.findMany")![1] as { select: Record<string, boolean> }).select;
    expect(Object.keys(tenantSelect).sort()).toEqual(["id", "referralSeq", "referredAt", "referredByPartnerId"]);
    const invoiceSelect = (calls.mock.calls.find((c) => c[0] === "invoice.findMany")![1] as { select: Record<string, boolean> }).select;
    expect(Object.keys(invoiceSelect).sort()).toEqual(["amountIqd", "id", "paidAt", "plan", "product", "tenantId"]);
  });

  it("shop numbers are the stored referralSeq, not the sign-up order", async () => {
    // t1 signed up first but is Shop 2; changing referredAt order must not renumber anything
    store.tenants = [tenant("t1", "A", 2, "2026-10-01T00:00:00Z"), tenant("t2", "A", 1, "2026-12-01T00:00:00Z")];
    const e = await partnerEarnings("A", NOW, "en");
    expect(e.sales.find((s) => s.revenueIqd === 15_500)!.shopNo).toBe(2);
    expect(e.sales.find((s) => s.revenueIqd === 31_000)!.shopNo).toBe(1);
  });

  it("a workspace without a number yet is numbered after the highest stored one", async () => {
    store.tenants = [tenant("t1", "A", null, "2026-10-01T00:00:00Z"), tenant("t2", "A", 5)];
    const e = await partnerEarnings("A", NOW, "en");
    expect(e.sales.find((s) => s.revenueIqd === 31_000)!.shopNo).toBe(5);
    expect(e.sales.find((s) => s.revenueIqd === 15_500)!.shopNo).toBe(6);
  });

  it("the rows carry the plan label in the page's language", async () => {
    const en = await partnerEarnings("A", NOW, "en");
    const ar = await partnerEarnings("A", NOW, "ar");
    expect(en.sales[0].label).not.toBe(ar.sales[0].label);
  });
});

describe("balance after payouts", () => {
  it("balance is earned minus paid out; pending is shown apart", async () => {
    const before = await partnerEarnings("A", NOW, "en");
    const earned = before.sales.filter((s) => s.status === "earned").reduce((n, s) => n + s.shareIqd, 0);
    const pending = before.sales.filter((s) => s.status === "pending").reduce((n, s) => n + s.shareIqd, 0);
    expect(before.totals).toMatchObject({ earnedIqd: earned, pendingIqd: pending, paidIqd: 0, balanceIqd: earned });
    expect(earned).toBeGreaterThan(0);
    expect(pending).toBeGreaterThan(0);

    store.payouts = [
      { id: "p1", partnerId: "A", amountIqd: 1000, paidAt: d("2026-11-20T09:00:00Z"), note: "cash" },
      { id: "p2", partnerId: "A", amountIqd: 500, paidAt: d("2026-11-25T09:00:00Z"), note: "" },
      { id: "p3", partnerId: "B", amountIqd: 99_999, paidAt: d("2026-11-25T09:00:00Z"), note: "other partner" },
    ];
    const after = await partnerEarnings("A", NOW, "en");
    expect(after.totals).toMatchObject({ earnedIqd: earned, pendingIqd: pending, paidIqd: 1500, balanceIqd: earned - 1500 });
    expect(after.payouts.map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(JSON.stringify(after)).not.toContain("other partner");
  });

  it("the owner's view holds every partner, each with their own totals", async () => {
    store.payouts = [{ id: "p1", partnerId: "B", amountIqd: 1000, paidAt: d("2026-11-20T09:00:00Z"), note: "" }];
    const all = await ownerEarnings(["A", "B", "C"], NOW, "en");
    expect(all.get("A")!.sales).toHaveLength(2);
    expect(all.get("B")!.totals.paidIqd).toBe(1000);
    expect(all.get("C")).toMatchObject({ sales: [], payouts: [], totals: { pendingIqd: 0, earnedIqd: 0, paidIqd: 0, balanceIqd: 0 } });
  });
});

describe("the daily freeze", () => {
  it("stores an ended sale once, keyed by the invoice, and leaves a running one alone", async () => {
    const r = await freezePartnerEarnings(NOW);
    expect(r).toEqual({ due: 2, frozen: 2 }); // i1 (A) and i6 (B); i2 is still running; i7 has no partner
    expect(store.earnings.map((e) => e.invoiceId).sort()).toEqual(["i1", "i6"]);
    const row = store.earnings.find((e) => e.invoiceId === "i1")!;
    expect(row).toMatchObject({ partnerId: "A", shopNo: 2, revenueIqd: 15_500 });
    expect(row.shareIqd).toBe(Math.round(row.profitIqd * 0.5));
    // no customer data in what is stored
    expect(JSON.stringify(row)).not.toMatch(/SECRET|secret|\+964|"t1"/);

    expect(await freezePartnerEarnings(NOW)).toEqual({ due: 0, frozen: 0 }); // nothing due the second time
    expect(store.earnings).toHaveLength(2);
  });

  it("a frozen sale is final: later usage or a later run never rewrites it, and the page reads the stored numbers", async () => {
    await freezePartnerEarnings(NOW);
    const frozen = structuredClone(store.earnings.find((e) => e.invoiceId === "i1")!);
    store.usage.push({ tenantId: "t1", month: "2026-10", metric: "ai_micro", count: 9_000_000 }); // would change a live figure
    await freezePartnerEarnings(d("2026-12-20T00:00:00Z"));
    expect(store.earnings.find((e) => e.invoiceId === "i1")).toEqual(frozen);
    const e = await partnerEarnings("A", d("2026-12-20T00:00:00Z"), "en");
    const line = e.sales.find((s) => s.revenueIqd === 15_500)!;
    expect(line.frozen).toBe(true);
    expect(line.shareIqd).toBe(frozen.shareIqd);
    expect(line.costsIqd).toBe(frozen.costsIqd);
  });

  it("a second run racing the first writes nothing twice (the unique invoice key and skipDuplicates)", async () => {
    store.earnings = [];
    const [a, b] = await Promise.all([freezePartnerEarnings(NOW), freezePartnerEarnings(NOW)]);
    expect(store.earnings.filter((e) => e.invoiceId === "i1")).toHaveLength(1);
    expect((a?.frozen ?? 0) + (b?.frozen ?? 0)).toBe(2);
  });

  it("a running sale becomes final when its period and the month it ended in are over", async () => {
    expect((await freezePartnerEarnings(d("2026-12-20T00:00:00Z")))?.due).toBe(2); // i1 and i6; i2 (paid 2026-11-25) ends 2026-12-25: not yet
    expect(store.earnings.some((e) => e.invoiceId === "i2")).toBe(false);
    await freezePartnerEarnings(d("2026-12-26T00:00:00Z")); // its period is over, but December's counters still move
    expect(store.earnings.some((e) => e.invoiceId === "i2")).toBe(false);
    await freezePartnerEarnings(d("2027-01-01T00:00:00Z"));
    expect(store.earnings.some((e) => e.invoiceId === "i2")).toBe(true);
  });

  it("flag off: a no-op that touches nothing", async () => {
    vi.stubEnv("PARTNERS_ENABLED", "");
    expect(await freezePartnerEarnings(NOW)).toBeNull();
    expect(calls).not.toHaveBeenCalled();
    expect(store.earnings).toHaveLength(0);
  });

  it("never throws: a database fault is a null, not an error", async () => {
    store.tenants = null as unknown as T[];
    await expect(freezePartnerEarnings(NOW)).resolves.toBeNull();
  });
});

describe("a voided sale (a refunded customer)", () => {
  const LATER = d("2026-12-20T00:00:00Z");

  it("counts 0 everywhere: out of the partner's rows and totals, and out of the balance", async () => {
    const before = await partnerEarnings("A", LATER, "en");
    const i1 = before.sales.find((s) => s.revenueIqd === 15_500)!;
    expect(i1.shareIqd).toBeGreaterThan(0);
    store.voids = [{ invoiceId: "i1", partnerId: "A", reason: "refunded" }];
    const after = await partnerEarnings("A", LATER, "en");
    expect(after.sales.map((s) => s.revenueIqd)).toEqual([31_000]);
    expect(after.totals.earnedIqd).toBe(before.totals.earnedIqd - i1.shareIqd);
    expect(after.totals.balanceIqd).toBe(before.totals.balanceIqd - i1.shareIqd);
    // the reason is the owner's note: it never reaches the partner
    expect(JSON.stringify(after)).not.toContain("refunded");
  });

  it("a pending sale can be voided too", async () => {
    store.voids = [{ invoiceId: "i2", partnerId: "A", reason: "refunded" }];
    const e = await partnerEarnings("A", NOW, "en");
    expect(e.totals.pendingIqd).toBe(0);
    expect(e.sales.some((s) => s.revenueIqd === 31_000)).toBe(false);
  });

  it("the owner still sees it, marked voided with its reason, a share of 0 and not in the totals", async () => {
    store.voids = [{ invoiceId: "i1", partnerId: "A", reason: "refunded in cash" }];
    const all = await ownerEarnings(["A"], LATER, "en");
    const a = all.get("A")!;
    const row = a.sales.find((s) => s.ref === "i1")!;
    expect(row).toMatchObject({ status: "voided", voidReason: "refunded in cash", shareIqd: 0, profitIqd: 0, revenueIqd: 15_500 });
    expect(a.totals.earnedIqd).toBe(a.sales.filter((s) => s.status === "earned").reduce((n, s) => n + s.shareIqd, 0));
  });

  it("a voided sale is not frozen, and a frozen sale voided later reads as voided", async () => {
    store.voids = [{ invoiceId: "i1", partnerId: "A", reason: "x" }];
    await freezePartnerEarnings(LATER);
    expect(store.earnings.some((e) => e.invoiceId === "i1")).toBe(false);
    store.voids = [];
    await freezePartnerEarnings(LATER);
    expect(store.earnings.some((e) => e.invoiceId === "i1")).toBe(true);
    store.voids = [{ invoiceId: "i1", partnerId: "A", reason: "late refund" }];
    const e = await partnerEarnings("A", LATER, "en");
    expect(e.sales.some((s) => s.revenueIqd === 15_500)).toBe(false);
  });
});

describe("what the partner's own rows hold", () => {
  it("no cost parts, no rest figure and no key to an invoice; the owner's rows have them", async () => {
    const mine = await partnerEarnings("A", NOW, "en");
    for (const s of mine.sales) {
      expect(s.parts).toEqual([]);
      expect(s.restIqd).toBe(0);
      expect(s.ref).toBe("");
      expect(s.costsIqd).toBeGreaterThan(0); // the one total stays
    }
    const owner = (await ownerEarnings(["A"], NOW, "en")).get("A")!;
    for (const s of owner.sales) {
      expect(s.parts.length).toBeGreaterThan(0);
      expect(s.ref).toMatch(/^i\d$/);
    }
  });
});

describe("the daily freeze stores at most 500 sales a run", () => {
  it("the oldest 500 first, the rest the next day", async () => {
    store.tenants = [tenant("t1", "A", 1)];
    store.usage = [];
    store.invoices = Array.from({ length: 520 }, (_, k) => inv(`n${String(k).padStart(3, "0")}`, "t1", { paidAt: new Date(Date.UTC(2026, 0, 1) + k * 60_000) }));
    expect(await freezePartnerEarnings(NOW)).toEqual({ due: 520, frozen: 500 });
    expect(store.earnings).toHaveLength(500);
    expect(store.earnings.some((e) => e.invoiceId === "n519")).toBe(false);
    expect(await freezePartnerEarnings(NOW)).toEqual({ due: 20, frozen: 20 });
    expect(store.earnings).toHaveLength(520);
  });
});
