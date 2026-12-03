import { beforeEach, describe, expect, it, vi } from "vitest";

// A small in-memory stand-in for the Invoice, Tenant, Store and AuditLog rows that billing touches.
type Inv = { id: string; tenantId: string; storeId: string | null; product: string; plan: string; amountIqd: number; status: string; env: string; webhookSecret: string; paidAt: Date | null; createdAt: Date };
type Ten = { plan: string; planPaidUntil: Date | null; gituasPlan: string | null; gituasPaidUntil: Date | null; mcpPlan: string | null; mcpPaidUntil: Date | null; aiCreditUsd: number | null };
const mem = vi.hoisted(() => ({
  invoices: new Map<string, unknown>(),
  tenant: null as unknown,
  stores: new Map<string, { plan: string; planPaidUntil: Date | null }>(),
  audits: [] as { action: string }[],
  wrongTotal: false,
}));
const inv = () => mem.invoices as unknown as Map<string, Inv>;
const ten = () => mem.tenant as Ten;

vi.mock("@/lib/db", () => {
  const tx = {
    invoice: {
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; status: { in: string[] } }; data: Partial<Inv> }) => {
        const i = inv().get(where.id);
        if (!i || !where.status.in.includes(i.status)) return { count: 0 };
        Object.assign(i, data);
        return { count: 1 };
      }),
    },
    tenant: {
      findUnique: vi.fn(async () => ({ ...ten() })),
      update: vi.fn(async ({ data }: { data: Partial<Ten> }) => { Object.assign(ten(), data); return ten(); }),
    },
    store: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => mem.stores.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { Object.assign(mem.stores.get(where.id)!, data); }),
    },
    auditLog: { create: vi.fn(async ({ data }: { data: { action: string } }) => { mem.audits.push(data); }) },
    $queryRaw: vi.fn(async () => []),
    // Only the top-up statement is executed through $executeRaw here: add the bound dollars to the balance.
    $executeRaw: vi.fn(async (_s: TemplateStringsArray, usd: number) => { ten().aiCreditUsd = (ten().aiCreditUsd ?? 0) + usd; return 1; }),
  };
  return {
    db: {
      invoice: {
        findMany: vi.fn(async () => []),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => inv().get(where.id) ?? null),
        create: vi.fn(async ({ data }: { data: Partial<Inv> }) => { const row = { id: "inv" + (inv().size + 1), status: "PENDING", paidAt: null, createdAt: new Date(), ...data } as Inv; inv().set(row.id, row); return { id: row.id }; }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Inv> }) => { Object.assign(inv().get(where.id)!, data); }),
      },
      tenant: {
        findUnique: vi.fn(async () => ({ unlimited: false })),
        updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Ten> }) => {
          const t = ten();
          const now = (where.gituasPaidUntil as { lt: Date } | undefined)?.lt ?? (where.mcpPaidUntil as { lt: Date } | undefined)?.lt;
          if ("gituasPlan" in data && t.gituasPlan && t.gituasPaidUntil && now && t.gituasPaidUntil < now) { t.gituasPlan = null; return { count: 1 }; }
          if ("mcpPlan" in data && t.mcpPlan && t.mcpPaidUntil && now && t.mcpPaidUntil < now) { t.mcpPlan = null; return { count: 1 }; }
          return { count: 0 };
        }),
      },
      store: { updateMany: vi.fn(async () => ({ count: 0 })), findFirst: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    },
  };
});

vi.mock("@/lib/billing/wayl", () => ({
  PAID_STATUS: "Complete",
  waylConfigured: () => true,
  waylEnv: () => process.env.WAYL_ENV ?? "test",
  createLink: vi.fn(async () => ({ ok: true, link: { id: "L1", url: "https://pay/x", status: "Created", total: null } })),
  getLink: vi.fn(async (id: string) => ({ status: "Complete", total: mem.wrongTotal ? 1000 : (mem.invoices.get(id) as { amountIqd: number }).amountIqd })),
  invalidateIfPending: vi.fn(async () => true),
}));
vi.mock("@/lib/studio/wallet", () => ({ topUpWallet: vi.fn() }));

import { confirmInvoice, expireOverdue, startCheckout } from "@/lib/billing/invoices";
import { createLink } from "@/lib/billing/wayl";
import { priceFor, usdToIqd } from "@/lib/billing/prices";

const DAY = 86_400_000;
const addInvoice = (product: string, plan: string, env = "live", amountIqd = priceFor(product as never, plan)!) => {
  const id = `i-${inv().size + 1}`;
  inv().set(id, { id, tenantId: "t1", storeId: null, product, plan, amountIqd, status: "PENDING", env, webhookSecret: "s", paidAt: null, createdAt: new Date() });
  return id;
};

beforeEach(() => {
  inv().clear();
  mem.stores.clear();
  mem.audits.length = 0;
  mem.wrongTotal = false;
  mem.tenant = { plan: "FREE", planPaidUntil: null, gituasPlan: null, gituasPaidUntil: null, mcpPlan: null, mcpPaidUntil: null, aiCreditUsd: null } satisfies Ten;
  delete process.env.WAYL_TEST_TENANTS;
  vi.mocked(createLink).mockClear();
});

describe("startCheckout for the Gituas products", () => {
  it("charges the dollar price in dinar and records the product", async () => {
    const r = await startCheckout({ tenantId: "t1", product: "AI", plan: "PRO", storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" });
    expect(r).toEqual({ ok: true, url: "https://pay/x" });
    const row = [...inv().values()][0];
    expect(row).toMatchObject({ product: "AI", plan: "PRO", storeId: null, amountIqd: usdToIqd(19) });
    expect(vi.mocked(createLink).mock.calls[0][0]).toMatchObject({ total: usdToIqd(19), label: "Gituas AI Pro — $19.00" });
  });
  it("asks Wayl to show USD for Gituas products, and not for NEWS or Studio", async () => {
    const mk = (product: "AI" | "MCP" | "CREDITS" | "NEWS" | "STUDIO", plan: string) =>
      startCheckout({ tenantId: "t1", product, plan, storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" });
    await mk("AI", "PRO");
    await mk("MCP", "UNLIMITED");
    await mk("CREDITS", "CREDITS_5");
    await mk("NEWS", "LITE");
    await mk("STUDIO", "STUDIO_5K");
    const flags = vi.mocked(createLink).mock.calls.map((c) => !!c[0].showUsd);
    expect(flags).toEqual([true, true, true, false, false]);
  });
  it("prices MCP Unlimited at $4 and a credit pack at its dollars", async () => {
    await startCheckout({ tenantId: "t1", product: "MCP", plan: "UNLIMITED", storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" });
    await startCheckout({ tenantId: "t1", product: "CREDITS", plan: "CREDITS_10", storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" });
    expect([...inv().values()].map((i) => (i as Inv).amountIqd)).toEqual([usdToIqd(4), usdToIqd(10)]);
  });
  it("refuses a plan or pack that does not exist, and never trusts the caller's amount", async () => {
    for (const [product, plan] of [["AI", "FREE"], ["AI", "ENTERPRISE"], ["MCP", "PRO"], ["CREDITS", "CREDITS_7"], ["CREDITS", "toString"]] as const) {
      const r = await startCheckout({ tenantId: "t1", product, plan, storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" });
      expect(r.ok).toBe(false);
    }
    expect(inv().size).toBe(0);
  });
});

describe("confirmInvoice applies each product exactly once", () => {
  it("AI: sets the plan and one period of paid-until, and a re-delivery changes nothing", async () => {
    const id = addInvoice("AI", "BASIC");
    const before = Date.now();
    expect(await confirmInvoice(id)).toBe("paid");
    expect(ten().gituasPlan).toBe("BASIC");
    const until = ten().gituasPaidUntil!.getTime();
    expect(until).toBeGreaterThanOrEqual(before + 30 * DAY);
    expect(until).toBeLessThan(Date.now() + 30 * DAY + 1000);
    expect(await confirmInvoice(id)).toBe("paid"); // webhook + return page, or a retry
    expect(ten().gituasPaidUntil!.getTime()).toBe(until);
    expect(mem.audits.filter((a) => a.action === "billing.paid")).toHaveLength(1);
    // Store plans and the legacy Tenant.plan are untouched.
    expect(ten().plan).toBe("FREE");
    expect(ten().mcpPlan).toBeNull();
  });
  it("AI: renewing the same plan stacks another period after the running one", async () => {
    const first = Date.now() + 10 * DAY;
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(first) });
    await confirmInvoice(addInvoice("AI", "PRO"));
    expect(ten().gituasPaidUntil!.getTime()).toBe(first + 30 * DAY);
  });
  it("MCP: sets its own plan and date, leaving the AI plan alone", async () => {
    const id = addInvoice("MCP", "UNLIMITED");
    expect(await confirmInvoice(id)).toBe("paid");
    expect(ten().mcpPlan).toBe("UNLIMITED");
    expect(ten().mcpPaidUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
    expect(ten().gituasPlan).toBeNull();
  });
  it("CREDITS: adds the pack's dollars once, on top of what is there", async () => {
    ten().aiCreditUsd = 1.5;
    const id = addInvoice("CREDITS", "CREDITS_25");
    expect(await confirmInvoice(id)).toBe("paid");
    expect(await confirmInvoice(id)).toBe("paid");
    expect(ten().aiCreditUsd).toBe(26.5);
    expect(mem.audits.map((a) => a.action)).toEqual(["billing.paid"]);
  });
  it("CREDITS: a first pack on an empty balance starts from zero", async () => {
    await confirmInvoice(addInvoice("CREDITS", "CREDITS_5"));
    expect(ten().aiCreditUsd).toBe(5);
  });
  it("a pack code the system does not know is recorded as not applied, never as credit", async () => {
    await confirmInvoice(addInvoice("CREDITS", "CREDITS_99", "live", 5000));
    expect(ten().aiCreditUsd).toBeNull();
    expect(mem.audits.map((a) => a.action)).toEqual(["billing.paid_not_applied"]);
  });
  it("a payment of the wrong amount is not applied", async () => {
    const id = addInvoice("AI", "BASIC");
    mem.wrongTotal = true;
    expect(await confirmInvoice(id)).toBe("pending");
    expect(ten().gituasPlan).toBeNull();
  });
});

describe("test and live environments", () => {
  it("a test-mode payment is recorded but grants nothing unless the tenant is in WAYL_TEST_TENANTS", async () => {
    const aiId = addInvoice("AI", "MAX", "test");
    const cId = addInvoice("CREDITS", "CREDITS_5", "test");
    expect(await confirmInvoice(aiId)).toBe("paid_test");
    expect(await confirmInvoice(cId)).toBe("paid_test");
    expect(ten().gituasPlan).toBeNull();
    expect(ten().aiCreditUsd).toBeNull();
    process.env.WAYL_TEST_TENANTS = "t1";
    await confirmInvoice(addInvoice("CREDITS", "CREDITS_5", "test"));
    expect(ten().aiCreditUsd).toBe(5);
  });
});

describe("expireOverdue", () => {
  it("drops lapsed AI and MCP plans to Free, keeps the credit balance and the legacy plans", async () => {
    Object.assign(ten(), { plan: "AUTO", planPaidUntil: new Date(Date.now() + 5 * DAY), gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() - DAY), mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() - DAY), aiCreditUsd: 7 });
    const r = await expireOverdue();
    expect(r).toMatchObject({ aiPlans: 1, mcpPlans: 1 });
    expect(ten()).toMatchObject({ gituasPlan: null, mcpPlan: null, aiCreditUsd: 7, plan: "AUTO" });
  });
  it("leaves a running plan alone", async () => {
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + DAY) });
    const r = await expireOverdue();
    expect(r.aiPlans).toBe(0);
    expect(ten().gituasPlan).toBe("PRO");
  });
});

describe("existing products are unchanged", () => {
  it("a shop payment still sets the store plan", async () => {
    mem.stores.set("s1", { plan: "FREE", planPaidUntil: null });
    const id = addInvoice("SHOP", "PRO");
    inv().get(id)!.storeId = "s1";
    expect(await confirmInvoice(id)).toBe("paid");
    expect(mem.stores.get("s1")!.plan).toBe("PRO");
    expect(ten().gituasPlan).toBeNull();
  });
  it("a newsroom payment still sets Tenant.plan", async () => {
    expect(await confirmInvoice(addInvoice("NEWS", "MANUAL"))).toBe("paid");
    expect(ten().plan).toBe("MANUAL");
    expect(ten().gituasPlan).toBeNull();
  });
});
