import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit D2: a shop opened outside Iraq gets an English post with no Kurdistan tags; an Iraqi shop is unchanged.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  product: { findMany: vi.fn(), update: vi.fn() },
  tenant: { findUnique: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const ai = vi.hoisted(() => vi.fn(async (_o: { system: string; user: string }) => ({ data: { text: "Nice" } })));
const profile = vi.hoisted(() => ({ current: null as null | { language: string | null } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/for-store", () => ({ aiFor: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: ai }));
vi.mock("@/lib/merchant/caption", async (original) => ({ ...(await original<object>()), isJpegPath: () => true, isOwnBlobUrl: () => true }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: vi.fn() }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: async () => ({ hours: [], cities: [], products: [] }) }));
vi.mock("@/lib/shop/profile", () => ({ hasLinkOrPhone: () => false, loadProfile: async () => profile.current, profileLines: () => [] }));

import { runShopAutopilot } from "@/lib/shop/autopilot";

const now = Date.now() - (Date.now() % 86_400_000) + 17 * 3_600_000;
const caption = () => db.store.update.mock.calls.at(-1)![0].data.autoDraft.caption as string;

beforeEach(() => {
  vi.clearAllMocks();
  profile.current = null;
  db.store.findMany.mockResolvedValue([{ id: "s1", tenantId: "t1", plan: "FREE", autoMode: "DRAFT", autoPerDay: 1, autoLastAt: null, fbPageId: "fb1", igUserId: null }]);
  db.store.updateMany.mockResolvedValue({ count: 1 });
  db.product.findMany.mockResolvedValue([{ id: "p1", name: "Dress", description: null, photos: ["https://x.test/a.jpg"], autoPostedAt: null, variants: [{ amountMinor: 2500, currency: "USD", inStock: true }] }]);
});

describe("the automatic post", () => {
  it("is in English without Kurdistan tags outside Iraq", async () => {
    db.tenant.findUnique.mockResolvedValue({ region: "outside" });
    await runShopAutopilot(now);
    expect(ai.mock.calls[0][0].user).toContain("Write a English caption");
    expect(ai.mock.calls[0][0].system).not.toContain("Kurdistan");
    expect(caption()).toBe("Nice\n\n💰 $25");
  });

  it("keeps the language the owner chose outside Iraq", async () => {
    db.tenant.findUnique.mockResolvedValue({ region: "outside" });
    profile.current = { language: "ar" };
    await runShopAutopilot(now);
    expect(ai.mock.calls[0][0].user).toContain("Write a Arabic (Arabic script) caption");
    expect(caption()).not.toContain("#");
  });

  it("is Sorani with the city tags in Iraq, as before", async () => {
    db.tenant.findUnique.mockResolvedValue({ region: "iraq" });
    await runShopAutopilot(now);
    expect(ai.mock.calls[0][0].user).toContain("Sorani Kurdish (Arabic script)");
    expect(ai.mock.calls[0][0].system).toContain("shops in Iraqi Kurdistan");
    expect(caption()).toContain("#hawler_slemani_dhok_karkuk_hallabja");
    expect(caption()).toContain("٢٥ $");
  });
});
