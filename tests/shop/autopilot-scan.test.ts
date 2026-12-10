import { beforeEach, describe, expect, it, vi } from "vitest";

// Stores that are not due must never hide a paying store that is: the tick pages past them.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  product: { findMany: vi.fn(), update: vi.fn() },
  auditLog: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/for-store", () => ({ aiFor: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: vi.fn() }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: vi.fn(async () => ({ hours: [], cities: [], products: [] })) }));
vi.mock("@/lib/shop/profile", () => ({ hasLinkOrPhone: vi.fn(), loadProfile: vi.fn(async () => null), profileLines: vi.fn(() => []) }));

import { runShopAutopilot } from "@/lib/shop/autopilot";

const now = Date.parse("2026-10-11T10:00:00Z"); // 13:00 Baghdad: a store with 1 post a day (slot 20:00) is not due, one with 2 a day is
const store = (id: string, autoLastAt: Date | null, autoPerDay = 1) => ({ id, tenantId: `t${id}`, plan: "PRO", autoMode: "DRAFT", autoPerDay, autoLastAt, fbPageId: null, igUserId: null });

describe("runShopAutopilot scan", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.store.updateMany.mockResolvedValue({ count: 1 });
    db.product.findMany.mockResolvedValue([]);
  });

  it("asks only for stores that are free of the slot guard, and never loads a store twice", async () => {
    db.store.findMany.mockResolvedValue([]);
    await runShopAutopilot(now);
    const q = db.store.findMany.mock.calls[0][0];
    expect(q.where.OR).toEqual([{ autoLastAt: null }, { autoLastAt: { lt: new Date(now - 90 * 60_000) } }]);
    expect(q.take).toBe(50);
  });

  it("keeps paging past a full page of stores that are not due", async () => {
    const recent = new Date(now - 3 * 3_600_000);
    const page1 = Array.from({ length: 50 }, (_, i) => store(`n${i}`, recent));
    // The 51st store is due (two slots a day, 13:00 is one), so it takes the tick's one slot.
    db.store.findMany.mockResolvedValueOnce(page1).mockResolvedValueOnce([store("due", null, 2)]);
    const counts = await runShopAutopilot(now);
    expect(db.store.findMany).toHaveBeenCalledTimes(2);
    expect(db.store.findMany.mock.calls[1][0].where.id.notIn).toEqual(expect.arrayContaining(["n0", "n49"]));
    expect(db.store.updateMany).toHaveBeenCalledTimes(1);
    expect(db.store.updateMany.mock.calls[0][0].where.id).toBe("due");
    expect(counts.skipped).toBe(51);
  });
});
