import { beforeEach, describe, expect, it, vi } from "vitest";

// MCP Unlimited: $4 a month for the first 100 workspaces that pay (also when they renew), $10 for those after them.

const db = vi.hoisted(() => ({
  invoice: { groupBy: vi.fn(), findFirst: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
}));
const wayl = vi.hoisted(() => ({ createLink: vi.fn(), getLink: vi.fn(), invalidateIfPending: vi.fn(), waylConfigured: () => true, waylEnv: () => "live", PAID_STATUS: "Complete" }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/billing/wayl", () => wayl);

import { startCheckout } from "@/lib/billing/invoices";
import { mcpUsdFor } from "@/lib/billing/mcp-offer";
import { mcpOfferLine } from "@/lib/billing/mcp-offer-words";
import { usdToIqd } from "@/lib/billing/prices";

const payers = (n: number) => Array.from({ length: n }, (_, i) => ({ tenantId: `t${i}` }));
beforeEach(() => {
  vi.resetAllMocks();
  db.invoice.findFirst.mockResolvedValue(null);
  db.invoice.count.mockResolvedValue(0);
  db.invoice.create.mockResolvedValue({ id: "inv1" });
  wayl.createLink.mockResolvedValue({ ok: true, link: { id: "l1", url: "https://pay" } });
});

describe("the price", () => {
  it.each([
    [0, "new", 4],
    [99, "new", 4],
    [100, "t5", 4],
    [100, "new", 10],
  ])("%i paid, workspace %s: $%i", async (n, who, usd) => {
    db.invoice.groupBy.mockResolvedValue(payers(n));
    expect(await mcpUsdFor(who)).toBe(usd);
  });

  it("stays at the launch price when the count cannot be read", async () => {
    db.invoice.groupBy.mockRejectedValue(new Error("down"));
    expect(await mcpUsdFor("new")).toBe(4);
  });

  it("is what the checkout charges and writes on the payment page", async () => {
    const buy = { tenantId: "new", product: "MCP" as const, plan: "UNLIMITED", storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" };
    for (const [n, usd, label] of [[2, 4, "$4.00"], [100, 10, "$10.00"]] as const) {
      db.invoice.groupBy.mockResolvedValue(payers(n));
      expect((await startCheckout(buy)).ok).toBe(true);
      expect(wayl.createLink.mock.calls.at(-1)![0]).toMatchObject({ total: usdToIqd(usd), label: expect.stringContaining(label) });
    }
    expect((await startCheckout({ ...buy, plan: "NOPE" })).ok).toBe(false);
  });
});

describe("the words", () => {
  it("name 100, 4 and 10 in every language", () => {
    for (const l of ["ckb", "ku", "ar", "en"] as const) for (const n of ["100", "4", "10"]) expect(mcpOfferLine(l), l).toContain(n);
  });
});
