import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A small in-memory stand-in for the Invoice, Tenant, Store and AuditLog rows that billing touches.
type Inv = { id: string; tenantId: string; storeId: string | null; product: string; plan: string; amountIqd: number; status: string; env: string; webhookSecret: string; paidAt: Date | null; createdAt: Date; url?: string | null };
type Ten = { plan: string; planPaidUntil: Date | null; gituasPlan: string | null; gituasPaidUntil: Date | null; mcpPlan: string | null; mcpPaidUntil: Date | null; aiCreditUsd: number | null };
const mem = vi.hoisted(() => ({
  invoices: new Map<string, unknown>(),
  tenant: null as unknown,
  stores: new Map<string, { plan: string; planPaidUntil: Date | null }>(),
  audits: [] as { action: string }[],
  wrongTotal: false,
  // Wayl answers "not paid" for every link (the sweep's stale invoices).
  unpaid: false,
  // Usage rows, keyed "tenantId|month|metric".
  usage: new Map<string, number>(),
}));
const inv = () => mem.invoices as unknown as Map<string, Inv>;
const ten = () => mem.tenant as Ten;

// Just enough of Prisma's where for invoices: equality, { in }, { not }, { gt / gte / lt }.
const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => {
    const x = row[k];
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const o = v as { in?: unknown[]; not?: unknown; gt?: string | Date; gte?: Date; lt?: Date };
      const n = (d: unknown) => (d instanceof Date ? d.getTime() : (d as string));
      if (o.in && !o.in.includes(x)) return false;
      if ("not" in o && (x ?? null) === o.not) return false;
      if (o.gt !== undefined && !(n(x) > n(o.gt))) return false;
      if (o.gte !== undefined && !(n(x) >= n(o.gte))) return false;
      if (o.lt !== undefined && !(n(x) < n(o.lt))) return false;
      return true;
    }
    return (x ?? null) === v;
  });
const findInvoices = (where: Record<string, unknown>) => [...inv().values()].filter((i) => matches(i as unknown as Record<string, unknown>, where));

vi.mock("@/lib/db", () => {
  const tx = {
    invoice: {
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Inv> }) => {
        const rows = findInvoices(where);
        for (const i of rows) Object.assign(i, data);
        return { count: rows.length };
      }),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => findInvoices(where)[0] ?? null),
    },
    tenant: {
      findUnique: vi.fn(async () => ({ ...ten() })),
      update: vi.fn(async ({ data }: { data: Partial<Ten> }) => { Object.assign(ten(), data); return ten(); }),
    },
    store: {
      findMany: vi.fn(async () => [...mem.stores.values()]),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => mem.stores.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { Object.assign(mem.stores.get(where.id)!, data); }),
    },
    usage: {
      findUnique: async ({ where: { tenantId_month_metric: w } }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } } }) => {
        const count = mem.usage.get(`${w.tenantId}|${w.month}|${w.metric}`);
        return count === undefined ? null : { count };
      },
      upsert: async ({ where, create, update }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
        const w = where.tenantId_month_metric;
        const k = `${w.tenantId}|${w.month}|${w.metric}`;
        mem.usage.set(k, mem.usage.has(k) ? mem.usage.get(k)! + update.count.increment : create.count);
      },
      // Just enough of Prisma's updateMany for the refill: filters on count (gt/gte/lt), data is a number or { decrement }.
      updateMany: vi.fn(async ({ where, data }: { where: { tenantId: string; month: string; metric: string; count?: { gt?: number; gte?: number; lt?: number } }; data: { count: number | { decrement: number } } }) => {
        const k = `${where.tenantId}|${where.month}|${where.metric}`;
        const c = mem.usage.get(k);
        const f = where.count ?? {};
        if (c === undefined || (f.gt !== undefined && !(c > f.gt)) || (f.gte !== undefined && !(c >= f.gte)) || (f.lt !== undefined && !(c < f.lt))) return { count: 0 };
        mem.usage.set(k, typeof data.count === "number" ? data.count : c - data.count.decrement);
        return { count: 1 };
      }),
    },
    auditLog: { create: vi.fn(async ({ data }: { data: { action: string } }) => { mem.audits.push(data); }) },
    $queryRaw: vi.fn(async () => []),
    // Only the top-up statement is executed through $executeRaw here: add the bound dollars to the balance.
    $executeRaw: vi.fn(async (_s: TemplateStringsArray, usd: number) => { ten().aiCreditUsd = (ten().aiCreditUsd ?? 0) + usd; return 1; }),
  };
  return {
    db: {
      invoice: {
        findMany: vi.fn(async ({ where, take }: { where: Record<string, unknown>; take?: number }) =>
          findInvoices(where).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, take ?? Infinity)),
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => findInvoices(where).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null),
        count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => findInvoices(where).length),
        updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Inv> }) => {
          const rows = findInvoices(where);
          for (const i of rows) Object.assign(i, data);
          return { count: rows.length };
        }),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => inv().get(where.id) ?? null),
        create: vi.fn(async ({ data }: { data: Partial<Inv> }) => { const row = { id: "inv" + (inv().size + 1), storeId: null, status: "PENDING", paidAt: null, url: null, createdAt: new Date(), ...data } as Inv; inv().set(row.id, row); return { id: row.id }; }),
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
  getLink: vi.fn(async (id: string) => ({ status: mem.unpaid ? "Created" : "Complete", total: mem.wrongTotal ? 1000 : (mem.invoices.get(id) as { amountIqd: number }).amountIqd })),
  invalidateIfPending: vi.fn(async () => true),
}));
vi.mock("@/lib/studio/wallet", () => ({ topUpWallet: vi.fn() }));

import { confirmInvoice, expireOverdue, startCheckout } from "@/lib/billing/invoices";
import { createLink } from "@/lib/billing/wayl";
import { priceFor, usdToIqd } from "@/lib/billing/prices";
import { GIVEN_BACK, planShare } from "@/lib/billing/refill";
import { monthKey } from "@/lib/billing/month";
import { mcpMonth } from "@/lib/mcp/limits";
import { AI_PLAN_LIMITS, SHOP_LIMITS } from "@/lib/shop/plans";

const DAY = 86_400_000;
const addInvoice = (product: string, plan: string, env = "live", amountIqd = priceFor(product as never, plan)!) => {
  const id = `i-${inv().size + 1}`;
  inv().set(id, { id, tenantId: "t1", storeId: null, product, plan, amountIqd, status: "PENDING", env, webhookSecret: "s", paidAt: null, createdAt: new Date() });
  return id;
};

beforeEach(() => {
  inv().clear();
  mem.stores.clear();
  mem.usage.clear();
  mem.audits.length = 0;
  mem.wrongTotal = false;
  mem.unpaid = false;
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
  it("asks Wayl to show USD for Gituas products, and not for Studio", async () => {
    const mk = (product: "AI" | "MCP" | "CREDITS" | "STUDIO", plan: string) =>
      startCheckout({ tenantId: "t1", product, plan, storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" });
    await mk("AI", "PRO");
    await mk("MCP", "UNLIMITED");
    await mk("CREDITS", "CREDITS_5");
    await mk("STUDIO", "STUDIO_5K");
    const flags = vi.mocked(createLink).mock.calls.map((c) => !!c[0].showUsd);
    expect(flags).toEqual([true, true, true, false]);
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
  it("AI: renewing the same plan starts a fresh 30-day period from the payment (left days are not carried)", async () => {
    const first = Date.now() + 10 * DAY;
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(first) });
    await confirmInvoice(addInvoice("AI", "PRO"));
    expect(ten().gituasPaidUntil!.getTime()).toBeLessThan(first + 30 * DAY);
    expect(ten().gituasPaidUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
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
  it("keeps the name of a plan that ended days ago, so the person can be told it ended", async () => {
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() - DAY), mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() - DAY) });
    expect(await expireOverdue()).toMatchObject({ aiPlans: 0, mcpPlans: 0 });
    expect(ten()).toMatchObject({ gituasPlan: "PRO", mcpPlan: "UNLIMITED" });
  });
  it("drops long lapsed AI and MCP plans to Free, keeps the credit balance and the legacy plans", async () => {
    Object.assign(ten(), { plan: "AUTO", planPaidUntil: new Date(Date.now() + 5 * DAY), gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() - 31 * DAY), mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() - 31 * DAY), aiCreditUsd: 7 });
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
  it("a late payment for the retired newsroom product changes nothing", async () => {
    const id = addInvoice("NEWS", "MANUAL", "live", 100);
    expect(await confirmInvoice(id)).toBe("paid");
    expect(ten().gituasPlan).toBeNull();
  });
});

describe("an early renewal refills the plan's quotas (once)", () => {
  const month = () => monthKey();
  const key = (scope: string, metric: string, m = month()) => `${scope}|${m}|${metric}`;
  const micro = (usd: number) => Math.round(usd * 1e6);

  it("AI: paying while the plan still runs gives pictures and videos back and keeps the month's cost; a fresh 30-day period starts from the payment", async () => {
    const running = Date.now() + 10 * DAY;
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(running) });
    const full = micro(AI_PLAN_LIMITS.PRO.aiUsd);
    mem.usage.set(key("t1", "ai_micro"), full + 300_000); // the whole allowance used and a little over (a top-up paid for that)
    mem.usage.set(key("t1", "ai_micro_opus"), micro(AI_PLAN_LIMITS.PRO.aiOpusUsd));
    mem.usage.set(key("t1", "ai_image"), 7);
    const videos = planShare("AI", "PRO")!.videosPro > 0 ? "advideo_pro" : "advideo_lite"; // Opus on or off in this environment
    mem.usage.set(key("t1", videos), 3);
    const id = addInvoice("AI", "PRO");
    expect(await confirmInvoice(id)).toBe("paid");
    expect(ten().gituasPaidUntil!.getTime()).toBeLessThan(running + 30 * DAY);
    // The month's counters are the record of what the workspace cost: the new period, not a refill, gives the new allowance.
    expect(mem.usage.get(key("t1", "ai_micro"))).toBe(full + 300_000);
    expect(mem.usage.get(key("t1", "ai_micro_opus"))).toBe(micro(AI_PLAN_LIMITS.PRO.aiOpusUsd));
    expect(mem.usage.get(key("t1", "ai_image"))).toBe(0);
    expect(mem.usage.get(key("t1", videos))).toBe(0);
    expect(mem.audits.find((a) => a.action === "billing.paid")).toMatchObject({ metadata: { applied: true, refilled: true } });
  });
  it("a replayed webhook refills and extends only once", async () => {
    const running = Date.now() + 10 * DAY;
    Object.assign(ten(), { gituasPlan: "BASIC", gituasPaidUntil: new Date(running) });
    mem.usage.set(key("t1", "ai_image"), 5);
    const id = addInvoice("AI", "BASIC");
    await confirmInvoice(id);
    expect(mem.usage.get(key("t1", "ai_image"))).toBe(0);
    mem.usage.set(key("t1", "ai_image"), 3); // made again after the refill
    expect(await confirmInvoice(id)).toBe("paid"); // webhook delivered again / return page
    expect(await confirmInvoice(id)).toBe("paid");
    expect(mem.usage.get(key("t1", "ai_image"))).toBe(3);
    expect(ten().gituasPaidUntil!.getTime()).toBeLessThan(running + 30 * DAY);
    expect(ten().gituasPaidUntil!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
    expect(mem.audits.filter((a) => a.action === "billing.paid")).toHaveLength(1);
  });
  it("a first purchase or a renewal after the plan lapsed changes no counter", async () => {
    mem.usage.set(key("t1", "ai_micro"), 500_000);
    await confirmInvoice(addInvoice("AI", "PRO")); // first purchase
    expect(mem.usage.get(key("t1", "ai_micro"))).toBe(500_000);
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() - DAY) }); // lapsed yesterday, not yet swept
    await confirmInvoice(addInvoice("AI", "PRO"));
    expect(mem.usage.get(key("t1", "ai_micro"))).toBe(500_000);
    expect(mem.audits.every((a) => (a as { metadata?: { refilled?: boolean } }).metadata?.refilled === false)).toBe(true);
  });
  it("SHOP: refills this plan's share of the workspace and the store's own counters, and leaves another store's alone", async () => {
    const running = Date.now() + 5 * DAY;
    mem.stores.set("s1", { plan: "PRO", planPaidUntil: new Date(running) });
    mem.usage.set(key("t1", "ai_micro"), micro(SHOP_LIMITS.PRO.aiUsd) + micro(0.5));
    mem.usage.set(key("s1", "shop_ai_smart"), 90);
    mem.usage.set(key("s1", "shop_ai_vary"), 40);
    mem.usage.set(key("s2", "shop_ai_smart"), 11);
    const id = addInvoice("SHOP", "PRO");
    inv().get(id)!.storeId = "s1";
    expect(await confirmInvoice(id)).toBe("paid");
    expect(mem.stores.get("s1")!.planPaidUntil!.getTime()).toBeLessThan(running + 30 * DAY);
    expect(mem.usage.get(key("t1", "ai_micro"))).toBe(micro(0.5));
    // The counter is also the record of the cost: what came off it is kept beside it, for the partner's share.
    expect(mem.usage.get(key("t1", GIVEN_BACK.ai_micro))).toBe(micro(SHOP_LIMITS.PRO.aiUsd));
    expect(mem.usage.get(key("s1", "shop_ai_smart"))).toBe(0);
    expect(mem.usage.get(key("s1", "shop_ai_vary"))).toBe(0);
    expect(mem.usage.get(key("s2", "shop_ai_smart"))).toBe(11);
  });
  it("SHOP: when less than the plan's share was used, all of it goes back, and exactly that is written down", async () => {
    mem.stores.set("s1", { plan: "PRO", planPaidUntil: new Date(Date.now() + 5 * DAY) });
    mem.usage.set(key("t1", "ai_micro"), 700_000);
    for (let i = 1; i <= 2; i++) {
      const id = addInvoice("SHOP", "PRO");
      inv().get(id)!.storeId = "s1";
      expect(await confirmInvoice(id)).toBe("paid");
      expect(mem.usage.get(key("t1", "ai_micro"))).toBe(0);
      expect(mem.usage.get(key("t1", GIVEN_BACK.ai_micro))).toBe(700_000);
    }
  });
  it("SHOP: the first payment of a Free store refills nothing", async () => {
    mem.stores.set("s1", { plan: "FREE", planPaidUntil: null });
    mem.usage.set(key("s1", "shop_ai_smart"), 9);
    const id = addInvoice("SHOP", "MERCHANT");
    inv().get(id)!.storeId = "s1";
    await confirmInvoice(id);
    expect(mem.usage.get(key("s1", "shop_ai_smart"))).toBe(9);
  });
  it("MCP: an early renewal resets the monthly MCP buckets of the Baghdad month", async () => {
    Object.assign(ten(), { mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() + 3 * DAY) });
    for (const m of ["mcp_action_month", "mcp_reply_month", "mcp_message_month"]) mem.usage.set(key("t1", m, mcpMonth()), 30);
    await confirmInvoice(addInvoice("MCP", "UNLIMITED"));
    for (const m of ["mcp_action_month", "mcp_reply_month", "mcp_message_month"]) expect(mem.usage.get(key("t1", m, mcpMonth()))).toBe(0);
  });
  it("a test-mode payment that is not applied refills nothing", async () => {
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + 10 * DAY) });
    mem.usage.set(key("t1", "ai_micro"), 400_000);
    await confirmInvoice(addInvoice("AI", "PRO", "test"));
    expect(mem.usage.get(key("t1", "ai_micro"))).toBe(400_000);
  });
});

describe("a plan change while the paid plan still runs keeps the paid days (price ratio); the same plan does not", () => {
  // A PAID invoice for the plan now running: the days left were bought.
  const bought = (product: string, plan: string, storeId: string | null = null) => {
    const id = addInvoice(product, plan);
    Object.assign(inv().get(id)!, { status: "PAID", paidAt: new Date(), storeId });
  };
  const daysFromNow = (d: Date) => (d.getTime() - Date.now()) / DAY;

  it("AI upgrade Basic to Pro: the 10 Basic days left become 10 x 9/19 Pro days, then 30 days; usage is not refilled on top", async () => {
    bought("AI", "BASIC");
    Object.assign(ten(), { gituasPlan: "BASIC", gituasPaidUntil: new Date(Date.now() + 10 * DAY) });
    mem.usage.set(`t1|${monthKey()}|ai_micro`, 1_000_000);
    expect(await confirmInvoice(addInvoice("AI", "PRO"))).toBe("paid");
    expect(ten().gituasPlan).toBe("PRO");
    expect(daysFromNow(ten().gituasPaidUntil!)).toBeCloseTo(30 + (10 * 9) / 19, 2);
    expect(mem.usage.get(`t1|${monthKey()}|ai_micro`)).toBe(1_000_000);
    expect(mem.audits.find((a) => a.action === "billing.paid")).toMatchObject({ metadata: { applied: true, refilled: false, carried: true } });
  });
  it("AI downgrade Pro to Basic: the 10 Pro days left become 10 x 19/9 Basic days, then 30 days", async () => {
    bought("AI", "PRO");
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + 10 * DAY) });
    await confirmInvoice(addInvoice("AI", "BASIC"));
    expect(ten().gituasPlan).toBe("BASIC");
    expect(daysFromNow(ten().gituasPaidUntil!)).toBeCloseTo(30 + (10 * 19) / 9, 2);
  });
  it("AI same plan: unchanged, a fresh 30 days from the payment and a refill (owner 2026-12-07)", async () => {
    bought("AI", "PRO");
    Object.assign(ten(), { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + 10 * DAY) });
    await confirmInvoice(addInvoice("AI", "PRO"));
    expect(daysFromNow(ten().gituasPaidUntil!)).toBeCloseTo(30, 2);
    expect(mem.audits.find((a) => a.action === "billing.paid")).toMatchObject({ metadata: { carried: false } });
  });
  it("SHOP upgrade Merchant to Pro keeps the Merchant days at 10/16; a same-plan payment never cuts them, and a later renewal starts fresh", async () => {
    bought("SHOP", "MERCHANT", "s1");
    mem.stores.set("s1", { plan: "MERCHANT", planPaidUntil: new Date(Date.now() + 16 * DAY) });
    const up = addInvoice("SHOP", "PRO");
    inv().get(up)!.storeId = "s1";
    await confirmInvoice(up);
    expect(mem.stores.get("s1")!.plan).toBe("PRO");
    expect(daysFromNow(mem.stores.get("s1")!.planPaidUntil!)).toBeCloseTo(30 + 10, 2);
    const again = addInvoice("SHOP", "PRO");
    inv().get(again)!.storeId = "s1";
    await confirmInvoice(again);
    expect(daysFromNow(mem.stores.get("s1")!.planPaidUntil!)).toBeCloseTo(40, 2);
    mem.stores.get("s1")!.planPaidUntil = new Date(Date.now() + 12 * DAY);
    const later = addInvoice("SHOP", "PRO");
    inv().get(later)!.storeId = "s1";
    await confirmInvoice(later);
    expect(daysFromNow(mem.stores.get("s1")!.planPaidUntil!)).toBeCloseTo(30, 2);
  });
  it("SHOP downgrade Pro to Merchant keeps the Pro days at 16/10", async () => {
    bought("SHOP", "PRO", "s1");
    mem.stores.set("s1", { plan: "PRO", planPaidUntil: new Date(Date.now() + 10 * DAY) });
    const down = addInvoice("SHOP", "MERCHANT");
    inv().get(down)!.storeId = "s1";
    await confirmInvoice(down);
    expect(daysFromNow(mem.stores.get("s1")!.planPaidUntil!)).toBeCloseTo(30 + 16, 2);
  });
  it("days that were given, not bought (the launch week of Pro), are never turned into paid days", async () => {
    mem.stores.set("s1", { plan: "PRO", planPaidUntil: new Date(Date.now() + 5 * DAY) });
    const id = addInvoice("SHOP", "MERCHANT");
    inv().get(id)!.storeId = "s1";
    await confirmInvoice(id);
    expect(daysFromNow(mem.stores.get("s1")!.planPaidUntil!)).toBeCloseTo(30, 2);
  });
});

describe("a payment on a cancelled invoice", () => {
  it("is not applied, and leaves one billing.paid_not_applied row with the invoice and amount", async () => {
    const id = addInvoice("SHOP", "PRO");
    Object.assign(inv().get(id)!, { status: "CANCELLED", storeId: "s1" });
    mem.stores.set("s1", { plan: "UNLIMITED", planPaidUntil: null });
    expect(await confirmInvoice(id)).toBe("missing");
    expect(await confirmInvoice(id)).toBe("missing"); // a replayed webhook writes nothing more
    const rows = mem.audits.filter((a) => a.action === "billing.paid_not_applied");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ metadata: { invoiceId: id, applied: false, cancelled: true, amountIqd: priceFor("SHOP", "PRO") } });
    expect(inv().get(id)!.status).toBe("CANCELLED");
    expect(inv().get(id)!.paidAt).toBeInstanceOf(Date);
    expect(mem.stores.get("s1")!.plan).toBe("UNLIMITED");
  });
  it("an unpaid cancelled invoice records nothing", async () => {
    mem.unpaid = true;
    const id = addInvoice("AI", "PRO");
    inv().get(id)!.status = "CANCELLED";
    expect(await confirmInvoice(id)).toBe("missing");
    expect(mem.audits).toHaveLength(0);
  });
});

describe("checkout flood", () => {
  const start = (plan = "PRO") => startCheckout({ tenantId: "t1", product: "AI", plan, storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" });
  it("hands out the same pending link again for the same purchase", async () => {
    const a = await start();
    const b = await start();
    expect(b).toEqual(a);
    expect(inv().size).toBe(1);
    expect(createLink).toHaveBeenCalledTimes(1);
    await start("BASIC"); // another plan is another purchase
    expect(inv().size).toBe(2);
  });
  it("refuses a new link after 20 in a day", async () => {
    for (let n = 0; n < 20; n++) addInvoice("CREDITS", "CREDITS_5");
    for (const i of inv().values()) i.status = "EXPIRED";
    const r = await start();
    expect(r.ok).toBe(false);
    expect(createLink).not.toHaveBeenCalled();
  });
  it("the daily sweep expires every stale unpaid invoice, not only 20", async () => {
    mem.unpaid = true;
    for (let n = 0; n < 45; n++) {
      const id = addInvoice("AI", "PRO");
      inv().get(id)!.createdAt = new Date(Date.now() - 4 * DAY);
    }
    const r = await expireOverdue();
    expect(r.invoices).toBe(45);
    expect([...inv().values()].every((i) => i.status === "EXPIRED")).toBe(true);
  });
});

describe("MCP Unlimited and a PRO plan that already has it", () => {
  it("with the platform owner's switch the checkout is refused before any link is made", async () => {
    vi.stubEnv("MCP_INCLUDED_BLOCK", "1");
    const { db } = await import("@/lib/db");
    vi.mocked(db.tenant.findUnique).mockResolvedValueOnce({ gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + 20 * DAY) } as never);
    vi.mocked(createLink).mockClear();
    const r = await startCheckout({ tenantId: "t1", product: "MCP", plan: "UNLIMITED", storeId: null, origin: "https://gituas.com", returnPath: "/app/billing", lang: "en" });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("already includes MCP Unlimited") });
    expect(createLink).not.toHaveBeenCalled();
  });
});

afterEach(() => vi.unstubAllEnvs());
