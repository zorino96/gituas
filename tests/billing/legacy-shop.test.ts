// The older shop plans are not for sale: only a workspace that holds one or paid for one may pay for one, at the checkout too.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ stores: [] as { id: string; tenantId: string; plan: string }[], paid: [] as { tenantId: string; product: string; status: string }[], links: 0 }));
vi.mock("@/lib/db", () => ({
  db: {
    store: {
      findFirst: vi.fn(async ({ where }: { where: { id?: string; tenantId: string; plan?: { not: string } } }) => m.stores.find((s) => s.tenantId === where.tenantId && (!where.id || s.id === where.id) && (!where.plan || s.plan !== where.plan.not)) ?? null),
    },
    invoice: {
      findFirst: vi.fn(async ({ where }: { where: { tenantId: string; product: string; status: string } }) => m.paid.find((i) => i.tenantId === where.tenantId && i.product === where.product && i.status === where.status) ?? null),
    },
  },
}));
vi.mock("@/lib/billing/wayl", () => ({
  PAID_STATUS: "Complete",
  waylConfigured: () => true,
  waylEnv: () => "live",
  getLink: vi.fn(),
  invalidateIfPending: vi.fn(),
  createLink: vi.fn(async () => {
    m.links++;
    throw new Error("a link was made");
  }),
}));

import { startCheckout } from "@/lib/billing/invoices";
import { mayBuyShopPlan } from "@/lib/billing/legacy-shop";

const buy = () => startCheckout({ tenantId: "t1", product: "SHOP", plan: "MERCHANT", storeId: "s1", origin: "https://gituas.com", returnPath: "/app/billing", lang: "en" });

beforeEach(() => {
  m.stores = [{ id: "s1", tenantId: "t1", plan: "FREE" }, { id: "s9", tenantId: "t9", plan: "PRO" }];
  m.paid = [{ tenantId: "t9", product: "SHOP", status: "PAID" }, { tenantId: "t1", product: "AI", status: "PAID" }, { tenantId: "t1", product: "SHOP", status: "EXPIRED" }];
  m.links = 0;
});

describe("who may pay for an older shop plan", () => {
  it("not a workspace that never had one, whatever address it opens, and no money moves", async () => {
    expect(await mayBuyShopPlan("t1")).toBe(false);
    expect(await buy()).toEqual({ ok: false, error: "That plan is not valid." });
    expect(m.links).toBe(0);
  });

  it("a workspace that holds one in any shop, and one that paid for one before and lapsed", async () => {
    m.stores.push({ id: "s2", tenantId: "t1", plan: "PRO" });
    expect(await mayBuyShopPlan("t1")).toBe(true);
    m.stores.pop();
    m.paid.push({ tenantId: "t1", product: "SHOP", status: "PAID" });
    expect(await mayBuyShopPlan("t1")).toBe(true);
  });
});
