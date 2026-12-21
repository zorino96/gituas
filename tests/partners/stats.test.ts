import { beforeEach, describe, expect, it, vi } from "vitest";

type T = { id: string; referredByPartnerId: string | null; referredAt: Date | null; name: string; slug: string; ownerId: string; phone: string };
type I = { tenantId: string; product: string; plan: string; amountIqd: number; status: string; env: string; paidAt: Date | null; createdAt: Date };
const store = {
  tenants: [] as T[],
  invoices: [] as I[],
  clicks: [] as { partnerId: string; day: Date; count: number }[],
  partners: [] as { id: string; name: string; email: string; code: string; active: boolean; createdAt: Date }[],
};
const pick = <O extends object>(o: O, sel: Record<string, boolean>) => Object.fromEntries(Object.entries(sel).filter(([, v]) => v).map(([k]) => [k, (o as Record<string, unknown>)[k]]));

vi.mock("@/lib/db", () => ({
  db: {
    partner: { findMany: async (a: { select: Record<string, boolean> }) => store.partners.map((p) => pick(p, a.select)) },
    partnerClick: {
      findMany: async (a: { where?: { partnerId: string }; select: Record<string, boolean> }) =>
        store.clicks.filter((c) => !a.where || c.partnerId === a.where.partnerId).map((c) => pick(c, a.select)),
    },
    tenant: {
      findMany: async (a: { where: { referredByPartnerId: string | { not: null } }; select: Record<string, boolean> }) => {
        const w = a.where.referredByPartnerId;
        return store.tenants.filter((t) => (typeof w === "string" ? t.referredByPartnerId === w : t.referredByPartnerId !== null)).map((t) => pick(t, a.select));
      },
    },
    invoice: {
      findMany: async (a: { where: { tenantId: { in: string[] }; status?: string; env?: string }; select: Record<string, boolean> }) =>
        store.invoices
          .filter((i) => a.where.tenantId.in.includes(i.tenantId) && (!a.where.status || i.status === a.where.status) && (!a.where.env || i.env === a.where.env))
          .map((i) => pick(i, a.select)),
    },
  },
}));

import { buildPartnerStats, ownerOverview, partnerPlanLabel, partnerStats } from "@/lib/partners/stats";

const d = (s: string) => new Date(s);
const tenant = (id: string, partner: string | null, at: string | null): T => ({ id, referredByPartnerId: partner, referredAt: at ? d(at) : null, name: `SECRET-NAME-${id}`, slug: `secret-slug-${id}`, ownerId: `owner-${id}`, phone: "+9647701234567" });
const inv = (tenantId: string, over: Partial<I> = {}): I => ({ tenantId, product: "SHOP", plan: "PRO", amountIqd: 12000, status: "PAID", env: "live", paidAt: d("2026-12-10T10:00:00Z"), createdAt: d("2026-12-10T09:00:00Z"), ...over });
const NOW = d("2026-12-22T12:00:00Z");

beforeEach(() => {
  store.tenants = [tenant("t1", "A", "2026-12-01T10:00:00Z"), tenant("t2", "A", "2026-11-15T10:00:00Z"), tenant("t3", "A", "2026-12-05T10:00:00Z"), tenant("x1", "B", "2026-12-02T10:00:00Z"), tenant("n1", null, null)];
  store.invoices = [
    inv("t1"),
    inv("t1", { product: "MCP", plan: "UNLIMITED_YEAR", amountIqd: 168500, paidAt: d("2026-12-12T10:00:00Z") }),
    inv("t2", { status: "PENDING", paidAt: null }),
    inv("t2", { status: "EXPIRED", paidAt: null }),
    inv("t2", { status: "CANCELLED", paidAt: d("2026-12-03T10:00:00Z") }),
    inv("t3", { env: "test" }),
    inv("x1", { amountIqd: 99999 }),
    inv("n1", { amountIqd: 77777 }),
  ];
  store.clicks = [
    { partnerId: "A", day: d("2026-12-01T00:00:00Z"), count: 5 },
    { partnerId: "A", day: d("2026-11-30T00:00:00Z"), count: 3 },
    { partnerId: "B", day: d("2026-12-01T00:00:00Z"), count: 40 },
  ];
  store.partners = [
    { id: "A", name: "Ahmad", email: "a@x.com", code: "ahmad", active: true, createdAt: d("2026-11-01T00:00:00Z") },
    { id: "B", name: "Bana", email: "b@x.com", code: "bana", active: false, createdAt: d("2026-11-02T00:00:00Z") },
  ];
});

describe("partnerStats", () => {
  it("counts clicks and sign-ups of this partner only", async () => {
    const s = await partnerStats("A", NOW, "en");
    expect(s.clicks).toBe(8);
    expect(s.signups).toBe(3);
  });

  it("counts paid only for PAID + live: pending, expired, cancelled and test never count", async () => {
    const s = await partnerStats("A", NOW, "en");
    expect(s.paidCustomers).toBe(1);
    expect(s.paidIqd).toBe(12000 + 168500);
  });

  it("a workspace with two paid invoices is one customer and two lines; totals per plan", async () => {
    const s = await partnerStats("A", NOW, "en");
    const paidRow = s.rows.find((r) => r.paid.length > 0)!;
    expect(paidRow.paid).toHaveLength(2);
    expect(s.perPlan.map((p) => [p.label, p.count, p.iqd])).toEqual([
      ["MCP Unlimited (yearly)", 1, 168500],
      ["Pro", 1, 12000],
    ].map((r) => r) as never);
  });

  it("numbers shops by sign-up time and shows join day and paid lines", async () => {
    const s = await partnerStats("A", NOW, "en");
    expect(s.rows.map((r) => [r.n, r.joined])).toEqual([[1, "2026-11-15"], [2, "2026-12-01"], [3, "2026-12-05"]]);
    expect(s.rows[1].paid.map((p) => [p.label, p.iqd, p.on])).toEqual([["Pro", 12000, "2026-12-10"], ["MCP Unlimited (yearly)", 168500, "2026-12-12"]]);
    expect(s.rows[0].paid).toEqual([]);
  });

  it("another partner's tenants and invoices never appear", async () => {
    const s = await partnerStats("A", NOW, "en");
    expect(JSON.stringify(s)).not.toContain("99999");
    expect(JSON.stringify(s)).not.toContain("77777");
    expect((await partnerStats("B", NOW, "en")).paidIqd).toBe(99999);
    expect((await partnerStats("nobody", NOW, "en")).signups).toBe(0);
  });

  it("holds no personal data: keys and values", async () => {
    const s = await partnerStats("A", NOW, "ckb");
    const keys = new Set<string>();
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (keys.add(k), walk(x));
    };
    walk(s);
    for (const k of keys) expect(k, k).not.toMatch(/tenant|name|slug|owner|mail|phone|store|page|^id$|Id$/);
    const text = JSON.stringify(s);
    for (const secret of ["SECRET-NAME", "secret-slug", "owner-t", "+9647701234567", "t1", "t2", "t3"]) expect(text, secret).not.toContain(secret);
  });
});

describe("buildPartnerStats months", () => {
  it("gives 12 months with zero fill, crossing a year end", () => {
    const s = buildPartnerStats({
      clicks: [{ day: d("2026-12-31T00:00:00Z"), count: 2 }, { day: d("2027-01-01T00:00:00Z"), count: 3 }],
      tenants: [{ id: "a", referredAt: d("2027-01-02T10:00:00Z") }, { id: "b", referredAt: d("2026-12-31T22:00:00Z") }],
      invoices: [
        { tenantId: "a", product: "SHOP", plan: "PRO", amountIqd: 100, paidAt: d("2027-01-15T10:00:00Z"), createdAt: d("2027-01-15T09:00:00Z") },
        { tenantId: "a", product: "SHOP", plan: "PRO", amountIqd: 50, paidAt: d("2027-01-16T10:00:00Z"), createdAt: d("2027-01-16T09:00:00Z") },
        { tenantId: "a", product: "SHOP", plan: "PRO", amountIqd: 70, paidAt: null, createdAt: d("2026-12-20T09:00:00Z") },
      ],
      now: d("2027-02-10T00:00:00Z"),
      lang: "en",
    });
    expect(s.months).toHaveLength(12);
    expect(s.months[0].month).toBe("2026-03");
    expect(s.months[0]).toEqual({ month: "2026-03", clicks: 0, signups: 0, paidCustomers: 0, paidIqd: 0 });
    const m = Object.fromEntries(s.months.map((x) => [x.month, x]));
    expect(m["2026-12"]).toMatchObject({ clicks: 2, signups: 0, paidCustomers: 1, paidIqd: 70 }); // paidAt null falls back to createdAt
    expect(m["2027-01"]).toMatchObject({ clicks: 3, signups: 2, paidCustomers: 1, paidIqd: 150 }); // b joined 01:00 Baghdad on Jan 1
    expect(s.clicks).toBe(5);
  });

  it("ignores invoices of workspaces that are not in the list", () => {
    const s = buildPartnerStats({ clicks: [], tenants: [{ id: "a", referredAt: d("2026-12-01T00:00:00Z") }], invoices: [{ tenantId: "zzz", product: "SHOP", plan: "PRO", amountIqd: 5, paidAt: d("2026-12-02T00:00:00Z"), createdAt: d("2026-12-02T00:00:00Z") }], now: NOW, lang: "en" });
    expect(s.paidIqd).toBe(0);
  });
});

describe("labels", () => {
  it("names plans in the page's language", () => {
    expect(partnerPlanLabel("MCP", "UNLIMITED_YEAR", "en")).toBe("MCP Unlimited (yearly)");
    expect(partnerPlanLabel("CREDITS", "ANY", "en")).toBe("AI credit");
    expect(partnerPlanLabel("SHOP", "PRO", "en")).toBe("Pro");
    expect(partnerPlanLabel("AI", "PRO", "en")).toMatch(/^AI /);
    expect(partnerPlanLabel("SHOP", "PRO", "ar").length).toBeGreaterThan(0);
  });
});

describe("ownerOverview", () => {
  it("has one row per partner and totals that match the partner pages", async () => {
    const o = await ownerOverview(NOW);
    expect(o.partners.map((p) => [p.code, p.clicks, p.signups, p.paidCustomers, p.paidIqd])).toEqual([
      ["ahmad", 8, 3, 1, 180500],
      ["bana", 40, 1, 1, 99999],
    ]);
    expect(o.totals).toEqual({ clicks: 48, signups: 4, paidCustomers: 2, paidIqd: 280499 });
    const a = await partnerStats("A", NOW, "en");
    expect(o.partners[0]).toMatchObject({ clicks: a.clicks, signups: a.signups, paidCustomers: a.paidCustomers, paidIqd: a.paidIqd });
  });
});
