import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory codes, redemptions, tenants, stores and invoices: just enough of Prisma for redeem.ts.
type Code = { id: string; codeHash: string; maxUses: number; uses: number; expiresAt: Date | null; revokedAt: Date | null };
type Red = { codeId: string; tenantId: string };
type Ten = { id: string; kind: string; unlimited: boolean };
type St = { id: string; tenantId: string; plan: string; planPaidUntil: Date | null };
type Inv = { id: string; tenantId: string; product: string; status: string };
const mem = vi.hoisted(() => ({
  codes: [] as unknown[],
  reds: [] as unknown[],
  tenants: [] as unknown[],
  stores: [] as unknown[],
  invoices: [] as unknown[],
  audits: [] as { action: string; tenantId: string }[],
}));
const codes = () => mem.codes as Code[];
const reds = () => mem.reds as Red[];
const tenants = () => mem.tenants as Ten[];
const stores = () => mem.stores as St[];
const invoices = () => mem.invoices as Inv[];

type CodeFilter = { OR?: CodeFilter[]; revokedAt?: null | { not: null }; expiresAt?: null | { lte?: Date; gt?: Date } };
function codeMatches(c: Code, f: CodeFilter): boolean {
  if (f.OR && !f.OR.some((g) => codeMatches(c, g))) return false;
  if ("revokedAt" in f) {
    if (f.revokedAt === null ? c.revokedAt !== null : c.revokedAt === null) return false;
  }
  if ("expiresAt" in f) {
    const e = f.expiresAt;
    if (e === null) {
      if (c.expiresAt !== null) return false;
    } else if (e) {
      if (!c.expiresAt) return false;
      if (e.lte && !(c.expiresAt <= e.lte)) return false;
      if (e.gt && !(c.expiresAt > e.gt)) return false;
    }
  }
  return true;
}
const redsWhere = (w: { tenantId?: string; code?: CodeFilter }) =>
  reds().filter((r) => (!w.tenantId || r.tenantId === w.tenantId) && (!w.code || codeMatches(codes().find((c) => c.id === r.codeId)!, w.code)));

vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1) }));
vi.mock("@/lib/billing/wayl", () => ({ invalidateIfPending: vi.fn(async () => true) }));
vi.mock("@/lib/db", () => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    redeemCode: {
      findUnique: vi.fn(async ({ where }: { where: { codeHash: string } }) => codes().find((c) => c.codeHash === where.codeHash) ?? null),
      updateMany: vi.fn(async ({ where }: { where: { id: string } }) => {
        const c = codes().find((x) => x.id === where.id && !x.revokedAt && x.uses < x.maxUses);
        if (!c) return { count: 0 };
        c.uses++;
        return { count: 1 };
      }),
    },
    redemption: {
      findUnique: vi.fn(async ({ where }: { where: { codeId_tenantId: Red } }) =>
        reds().find((r) => r.codeId === where.codeId_tenantId.codeId && r.tenantId === where.codeId_tenantId.tenantId) ? { id: "r" } : null),
      create: vi.fn(async ({ data }: { data: Red }) => { reds().push({ codeId: data.codeId, tenantId: data.tenantId }); }),
      count: vi.fn(async ({ where }: { where: { tenantId: string; code: CodeFilter } }) => redsWhere(where).length),
    },
    tenant: {
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Ten> }) => { Object.assign(tenants().find((t) => t.id === where.id)!, data); }),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; unlimited: boolean; kind: string }; data: Partial<Ten> }) => {
        const t = tenants().find((x) => x.id === where.id && x.unlimited === where.unlimited && x.kind === where.kind);
        if (!t) return { count: 0 };
        Object.assign(t, data);
        return { count: 1 };
      }),
    },
    store: {
      updateMany: vi.fn(async ({ where, data }: { where: { tenantId: string; plan?: string }; data: Partial<St> }) => {
        const rows = stores().filter((s) => s.tenantId === where.tenantId && (!where.plan || s.plan === where.plan));
        for (const s of rows) Object.assign(s, data);
        return { count: rows.length };
      }),
    },
    invoice: {
      findMany: vi.fn(async ({ where }: { where: { tenantId: string; product: string; status: string } }) =>
        invoices().filter((i) => i.tenantId === where.tenantId && i.product === where.product && i.status === where.status).map((i) => ({ id: i.id }))),
      updateMany: vi.fn(async ({ where, data }: { where: { id: { in: string[] }; status: string }; data: Partial<Inv> }) => {
        const rows = invoices().filter((i) => where.id.in.includes(i.id) && i.status === where.status);
        for (const i of rows) Object.assign(i, data);
        return { count: rows.length };
      }),
    },
    auditLog: { create: vi.fn(async ({ data }: { data: { action: string; tenantId: string } }) => { mem.audits.push(data); }) },
  };
  return {
    db: {
      redemption: { findMany: vi.fn(async ({ where }: { where: { code: CodeFilter } }) => redsWhere(where).map((r) => ({ tenantId: r.tenantId }))) },
      tenant: {
        findMany: vi.fn(async ({ where }: { where: { id: { in: string[] }; unlimited: boolean; kind: string } }) =>
          tenants().filter((t) => where.id.in.includes(t.id) && t.unlimited === where.unlimited && t.kind === where.kind).map((t) => ({ id: t.id }))),
      },
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    },
  };
});

import { endLapsedCodes, redeemCode } from "@/lib/shop/redeem";
import { hashCode } from "@/lib/shop/redeem-code";
import { invalidateIfPending } from "@/lib/billing/wayl";

const NOW = new Date("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
const code = (id: string, over: Partial<Code> = {}) => codes().push({ id, codeHash: `h-${id}`, maxUses: 5, uses: 1, expiresAt: null, revokedAt: null, ...over });
const shop = (id: string, kind = "MERCHANT") => {
  tenants().push({ id, kind, unlimited: true });
  stores().push({ id: `${id}-s`, tenantId: id, plan: kind === "NEWS" ? "FREE" : "UNLIMITED", planPaidUntil: null });
};

beforeEach(() => {
  for (const a of [mem.codes, mem.reds, mem.tenants, mem.stores, mem.invoices, mem.audits]) a.length = 0;
  vi.mocked(invalidateIfPending).mockClear();
});

describe("endLapsedCodes (daily)", () => {
  it("drops a shop whose only code was revoked back to Free, once", async () => {
    code("c1", { revokedAt: new Date(NOW.getTime() - DAY) });
    shop("t1");
    reds().push({ codeId: "c1", tenantId: "t1" });
    expect(await endLapsedCodes()).toBe(1);
    expect(tenants()[0].unlimited).toBe(false);
    expect(stores()[0]).toMatchObject({ plan: "FREE", planPaidUntil: null });
    expect(mem.audits.map((a) => a.action)).toEqual(["billing.test_code_ended"]);
    expect(await endLapsedCodes()).toBe(0); // the next day changes nothing
  });
  it("keeps a shop whose code's redeem window has closed (expiresAt is the last day to redeem, not the end of the plan)", async () => {
    code("c1", { expiresAt: new Date(NOW.getTime() - 1000) });
    shop("t1");
    reds().push({ codeId: "c1", tenantId: "t1" });
    expect(await endLapsedCodes()).toBe(0);
    expect(stores()[0].plan).toBe("UNLIMITED");
  });
  it("keeps a code minted to 2099, a code with no expiry, and a shop that still holds one live code", async () => {
    code("old", { revokedAt: new Date(NOW.getTime() - DAY) });
    code("far", { expiresAt: new Date("2099-12-31T00:00:00Z") });
    code("open");
    shop("t1");
    shop("t2");
    reds().push({ codeId: "far", tenantId: "t1" }, { codeId: "old", tenantId: "t2" }, { codeId: "open", tenantId: "t2" });
    expect(await endLapsedCodes()).toBe(0);
    expect(tenants().every((t) => t.unlimited)).toBe(true);
    expect(stores().every((s) => s.plan === "UNLIMITED")).toBe(true);
  });
  it("leaves news desks and hand-set unlimited workspaces alone", async () => {
    code("c1", { revokedAt: new Date(NOW.getTime() - DAY) });
    shop("desk", "NEWS");
    shop("byhand");
    reds().push({ codeId: "c1", tenantId: "desk" });
    expect(await endLapsedCodes()).toBe(0);
    expect(tenants().every((t) => t.unlimited)).toBe(true);
  });
});

describe("redeemCode", () => {
  const raw = "GT-ABCD-EFGH-JKMN-PQRS";
  it("an expired code already redeemed here gives nothing again", async () => {
    codes().push({ id: "c1", codeHash: hashCode(raw), maxUses: 1, uses: 1, expiresAt: new Date(Date.now() - DAY), revokedAt: null });
    tenants().push({ id: "t1", kind: "MERCHANT", unlimited: false });
    stores().push({ id: "s1", tenantId: "t1", plan: "FREE", planPaidUntil: null });
    reds().push({ codeId: "c1", tenantId: "t1" });
    expect(await redeemCode({ tenantId: "t1", userId: "u1", kind: "MERCHANT", raw })).toEqual({ ok: false, error: "invalid" });
    expect(tenants()[0].unlimited).toBe(false);
    expect(stores()[0].plan).toBe("FREE");
  });
  it("cancels the shop's pending payment links and stops them at Wayl too", async () => {
    codes().push({ id: "c1", codeHash: hashCode(raw), maxUses: 1, uses: 0, expiresAt: null, revokedAt: null });
    tenants().push({ id: "t1", kind: "MERCHANT", unlimited: false });
    invoices().push({ id: "i1", tenantId: "t1", product: "SHOP", status: "PENDING" }, { id: "i2", tenantId: "t1", product: "AI", status: "PENDING" });
    const r = await redeemCode({ tenantId: "t1", userId: "u1", kind: "MERCHANT", raw });
    expect(r).toMatchObject({ ok: true, already: false });
    expect(invoices().map((i) => i.status)).toEqual(["CANCELLED", "PENDING"]);
    expect(vi.mocked(invalidateIfPending).mock.calls).toEqual([["i1"]]);
  });
});
