import { beforeEach, describe, expect, it, vi } from "vitest";

// New customers buy a Gituas AI plan (Tenant.gituasPlan) and their Store.plan stays FREE: their automatic posts must really go out.
// A Free workspace keeps getting the post prepared only. The database and the publisher are replaced; the plan rule is the real one.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  product: { findMany: vi.fn(), update: vi.fn() },
  tenant: { findUnique: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const publish = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/for-store", () => ({ aiFor: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: async () => ({ data: { text: "Nice" } }) }));
vi.mock("@/lib/merchant/caption", async (original) => ({ ...(await original<object>()), isJpegPath: () => true, isOwnBlobUrl: () => true }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: publish }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: async () => ({ hours: [], cities: [], products: [] }) }));
vi.mock("@/lib/shop/profile", () => ({ hasLinkOrPhone: () => false, loadProfile: async () => null, profileLines: () => [] }));

import { runShopAutopilot } from "@/lib/shop/autopilot";

const now = Date.now() - (Date.now() % 86_400_000) + 17 * 3_600_000; // 20:00 Baghdad today: the default slot
const store = (over: Record<string, unknown> = {}) => ({ id: "s1", tenantId: "t1", plan: "FREE", autoMode: "PUBLISH", autoPerDay: 1, autoLastAt: null, fbPageId: "fb1", igUserId: null, ...over });
const aiPlan = (gituasPlan: string, days: number) => db.tenant.findUnique.mockResolvedValue({ gituasPlan, gituasPaidUntil: new Date(Date.now() + days * 86_400_000) });

describe("runShopAutopilot: who publishes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.store.findMany.mockResolvedValue([store()]);
    db.store.updateMany.mockResolvedValue({ count: 1 });
    db.product.findMany.mockResolvedValue([{ id: "p1", name: "Dress", description: null, photos: ["https://x.test/a.jpg"], autoPostedAt: null, variants: [] }]);
    db.tenant.findUnique.mockResolvedValue(null);
    publish.mockResolvedValue([{ ok: true }]);
  });

  it.each(["BASIC", "PRO", "MAX"])("publishes for a Free store in a workspace with the AI plan %s", async (plan) => {
    aiPlan(plan, 10);
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(db.tenant.findUnique.mock.calls[0][0].where).toEqual({ id: "t1" });
  });

  it("only prepares the post for a Free workspace, a lapsed AI plan, or a plan that cannot be read", async () => {
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    aiPlan("FREE", 10);
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    aiPlan("PRO", -1);
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    db.tenant.findUnique.mockRejectedValue(new Error("down"));
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    expect(publish).not.toHaveBeenCalled();
    expect(db.store.update).toHaveBeenCalledTimes(4);
  });

  it("keeps preparing only when the shop chose that, whatever is paid, and still publishes on a shop plan without asking for the AI plan", async () => {
    aiPlan("MAX", 10);
    db.store.findMany.mockResolvedValue([store({ autoMode: "DRAFT" })]);
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    db.store.findMany.mockResolvedValue([store({ plan: "MERCHANT" })]);
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
    expect(db.tenant.findUnique).not.toHaveBeenCalled();
  });
});
