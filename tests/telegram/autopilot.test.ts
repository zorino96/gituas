import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP22: the autopilot also posts to Telegram channels flagged autopost, as a second call that never touches the FB/IG outcome.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  product: { findMany: vi.fn(), update: vi.fn() },
  tenant: { findUnique: vi.fn() },
  auditLog: { create: vi.fn() },
  telegramChat: { findMany: vi.fn() },
}));
const publish = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/for-store", () => ({ aiFor: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: async () => ({ data: { text: "Nice" } }) }));
vi.mock("@/lib/merchant/caption", async (original) => ({ ...(await original<object>()), isJpegPath: () => true, isOwnBlobUrl: () => true }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: publish }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: async () => ({ hours: [], cities: ["Erbil"], products: [] }) }));
vi.mock("@/lib/shop/profile", () => ({ hasLinkOrPhone: () => false, loadProfile: async () => null, profileLines: () => [] }));

import { runShopAutopilot } from "@/lib/shop/autopilot";

const now = Date.now() - (Date.now() % 86_400_000) + 17 * 3_600_000;
const store = (over: Record<string, unknown> = {}) => ({ id: "s1", tenantId: "t1", plan: "MERCHANT", autoMode: "PUBLISH", autoPerDay: 1, autoLastAt: null, fbPageId: "fb1", igUserId: null, ...over });
const actions = () => db.auditLog.create.mock.calls.map((c) => c[0].data.action);

describe("autopilot: Telegram channels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    db.store.findMany.mockResolvedValue([store()]);
    db.store.updateMany.mockResolvedValue({ count: 1 });
    db.product.findMany.mockResolvedValue([{ id: "p1", name: "Dress", description: null, photos: ["https://x.test/a.jpg"], autoPostedAt: null, variants: [] }]);
    db.tenant.findUnique.mockResolvedValue(null);
    db.telegramChat.findMany.mockResolvedValue([{ id: "c1" }, { id: "c2" }]);
    publish.mockResolvedValue([{ ok: true }]);
  });
  afterEach(() => {
    delete process.env.TELEGRAM_ENABLED;
  });

  it("flag on + autopost channels: FB call as before, then a second TG call with its own audit row", async () => {
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
    expect(publish).toHaveBeenCalledTimes(2);
    const fb = publish.mock.calls[0][1];
    const tg = publish.mock.calls[1][1];
    expect(fb.targets).toEqual(["FB"]);
    expect(fb.accounts).toEqual({ FB: ["fb1"] });
    expect(tg.targets).toEqual(["TG"]);
    expect(tg.accounts).toEqual({ TG: ["c1", "c2"] });
    expect(tg.productId).toBe("p1");
    expect(tg.caption).toContain("#");
    expect(tg.caption).not.toContain("-");
    expect(actions()).toEqual(["shop.autopilot_publish", "shop.autopilot_telegram"]);
    expect(db.telegramChat.findMany.mock.calls[0][0]).toMatchObject({ where: { storeId: "s1", autopost: true, canPost: true }, take: 5 });
  });

  it("flag off: no Telegram read, one call, the old audit row", async () => {
    delete process.env.TELEGRAM_ENABLED;
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
    expect(db.telegramChat.findMany).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(actions()).toEqual(["shop.autopilot_publish"]);
  });

  it("flag on but a tenant outside the canary list: nothing Telegram", async () => {
    process.env.TELEGRAM_TENANTS = "other";
    await runShopAutopilot(now);
    expect(db.telegramChat.findMany).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("flag on, no autopost channel: exactly the old behaviour", async () => {
    db.telegramChat.findMany.mockResolvedValue([]);
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(actions()).toEqual(["shop.autopilot_publish"]);
  });

  it("a Telegram failure leaves the FB outcome and return value alone", async () => {
    publish.mockResolvedValueOnce([{ ok: true }]).mockResolvedValueOnce([{ ok: false, error: "Telegram 403" }]);
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
    expect(actions()).toEqual(["shop.autopilot_publish", "shop.autopilot_telegram_failed"]);
    publish.mockReset();
    publish.mockResolvedValueOnce([{ ok: true }]).mockRejectedValueOnce(new Error("boom"));
    db.store.findMany.mockResolvedValue([store()]);
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
  });

  it("a failed FB post stays failed when Telegram works", async () => {
    publish.mockResolvedValueOnce([{ ok: false }]).mockResolvedValueOnce([{ ok: true }]);
    expect(await runShopAutopilot(now)).toEqual({ failed: 1 });
    expect(actions()).toEqual(["shop.autopilot_failed", "shop.autopilot_telegram"]);
  });

  it("a channel-only shop posts to its channel and the run still ends as drafted", async () => {
    db.store.findMany.mockResolvedValue([store({ fbPageId: null })]);
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][1].targets).toEqual(["TG"]);
    expect(actions()).toEqual(["shop.autopilot_telegram"]);
  });

  it("a shop with no FB/IG and no channel ends as drafted without publishing", async () => {
    db.store.findMany.mockResolvedValue([store({ fbPageId: null })]);
    db.telegramChat.findMany.mockResolvedValue([]);
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    expect(publish).not.toHaveBeenCalled();
  });

  it("DRAFT mode creates no Telegram post", async () => {
    db.store.findMany.mockResolvedValue([store({ autoMode: "DRAFT" })]);
    expect(await runShopAutopilot(now)).toEqual({ drafted: 1 });
    expect(publish).not.toHaveBeenCalled();
    expect(db.telegramChat.findMany).not.toHaveBeenCalled();
  });

  it("an unreadable channel list does not stop the FB post", async () => {
    db.telegramChat.findMany.mockRejectedValue(new Error("down"));
    expect(await runShopAutopilot(now)).toEqual({ published: 1 });
    expect(publish).toHaveBeenCalledTimes(1);
  });
});
