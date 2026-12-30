import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Audit 2026-12-30, second part (bg-1, bg-9, E3): one refused Meta side does not stop the daily post; a reconnect clears its own
// side only; what waited is heard and taken up; a dead WhatsApp or Telegram token pushes once; failed notification
// subscriptions are tried again; a WhatsApp number that moved is told to the workspace that lost it.

const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    store: { findMany: f(), findFirst: f(), create: f(), update: f(), updateMany: f() },
    conversationMessage: { findMany: f(), updateMany: f(), count: f() },
    threadPause: { count: f() },
    outboxJob: { count: f(), findUnique: f(), findMany: f(), update: f(), updateMany: f() },
    product: { findMany: f(), update: f() },
    order: { findMany: f() },
    pushSubscription: { findMany: f() },
    oAuthCredential: { findMany: f(), upsert: f() },
    auditLog: { findFirst: f(), findMany: f(), create: f() },
    membership: { findMany: f() },
    tenantUiLang: { findUnique: f() },
    tenant: { findUnique: f() },
  };
});
const meta = vi.hoisted(() => ({ accountFor: vi.fn(), subscribeWebhooks: vi.fn(), sendDm: vi.fn(), privateReply: vi.fn(), replyToComment: vi.fn(), likeComment: vi.fn(), hideComment: vi.fn() }));
const h = vi.hoisted(() => ({ push: vi.fn(), publish: vi.fn(), tell: vi.fn(), hear: vi.fn(), process: vi.fn() }));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/shop/meta-client", () => meta);
vi.mock("@/lib/push/send", () => ({ sendPush: h.push }));
vi.mock("@/lib/shop/pipeline", () => ({ processMessage: h.process }));
vi.mock("@/lib/shop/voice-note", async () => ({ transcribeVoiceNote: h.hear, voiceSourceOf: (u: string | null) => (u ? { kind: "url", url: u } : null) }));
vi.mock("@/lib/ai/for-store", () => ({ aiFor: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: async () => ({ data: { text: "Nice" } }) }));
vi.mock("@/lib/merchant/caption", async (original) => ({ ...(await original<object>()), isJpegPath: () => true, isOwnBlobUrl: () => true }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: h.publish }));
vi.mock("@/lib/merchant/failed-posts", () => ({ tellOwners: h.tell }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: async () => ({ hours: [], cities: [], products: [] }) }));
vi.mock("@/lib/shop/profile", () => ({ hasLinkOrPhone: () => false, loadProfile: async () => null, profileLines: () => [] }));
vi.mock("@/lib/billing/promo", () => ({ claimLaunchPromo: vi.fn() }));
vi.mock("@/lib/billing/free-trial", () => ({ claimTrial: vi.fn() }));
vi.mock("@/lib/ops/fault-words", () => ({ noteFault: vi.fn(), placeWord: (p: string) => p }));

import { failureReason } from "@/lib/merchant/post-reason";
import { connectGaps } from "@/lib/oauth/gaps";
import { sweepInboxAlerts } from "@/lib/push/inbox-alert";
import { tellShop } from "@/lib/push/shop-alert";
import { runShopAutopilot } from "@/lib/shop/autopilot";
import { BOT_FIX } from "@/lib/i18n/bot-fix-words";
import { afterReconnect, ruleSides } from "@/lib/shop/broken";
import { runJob } from "@/lib/shop/outbox";
import { retrySubscriptions } from "@/lib/shop/resubscribe";
import { retakePaused } from "@/lib/shop/retake";
import { connectStore } from "@/lib/shop/store";

const NOW = new Date("2026-12-30T17:00:00Z"); // 20:00 Baghdad: the default posting slot
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

beforeEach(() => {
  vi.resetAllMocks();
  for (const model of Object.values(db)) for (const [name, fn] of Object.entries(model)) if (name === "findMany") (fn as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  db.store.updateMany.mockResolvedValue({ count: 1 });
  db.conversationMessage.updateMany.mockResolvedValue({ count: 1 });
  db.conversationMessage.count.mockResolvedValue(0);
  db.threadPause.count.mockResolvedValue(0);
  db.outboxJob.updateMany.mockResolvedValue({ count: 1 });
  db.auditLog.create.mockResolvedValue({});
  db.auditLog.findFirst.mockResolvedValue(null);
  db.pushSubscription.findMany.mockResolvedValue([{ userId: "u9", tenantId: "t1" }]);
  db.membership.findMany.mockResolvedValue([{ userId: "u9", role: "OWNER" }]);
  db.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  db.tenant.findUnique.mockResolvedValue({ region: "IQ", kind: "MERCHANT", ownerId: "u9" });
  meta.accountFor.mockResolvedValue({ platform: "META_FACEBOOK", accountId: "fb1", token: "t" });
  h.push.mockResolvedValue(1);
  h.publish.mockResolvedValue([{ target: "FB", ok: true }]);
});

describe("the daily post with one side refused", () => {
  const shop = (pausedReason: string) => ({ id: "s1", tenantId: "t1", plan: "MERCHANT", autoMode: "PUBLISH", autoPerDay: 1, autoLastAt: null, fbPageId: "fb1", igUserId: "ig1", pausedReason });
  const product = { id: "p1", name: "Dress", description: null, photos: ["https://x.test/a.jpg"], autoPostedAt: null, variants: [] };

  it("goes to the side that works, once, and keeps what was missed without another push", async () => {
    db.store.findMany.mockResolvedValue([shop("token:META_INSTAGRAM")]);
    db.product.findMany.mockResolvedValue([product]);
    expect(await runShopAutopilot(NOW.getTime())).toEqual({ published: 1 });
    expect(h.publish).toHaveBeenCalledTimes(1);
    expect(h.publish.mock.calls[0][1]).toMatchObject({ targets: ["FB"], accounts: { FB: ["fb1"] } });
    const kept = db.store.update.mock.calls.at(-1)![0].data.autoDraft.failed;
    expect(kept).toEqual([{ target: "IG", error: expect.any(String) }]);
    expect(failureReason("IG", kept[0].error, "en")).toMatch(/Connect it again/);
    expect(h.tell).not.toHaveBeenCalled();
    expect(db.store.findMany.mock.calls[0][0].where.AND).toEqual([{ OR: [{ pausedReason: null }, { pausedReason: { startsWith: "token" } }] }]);
  });

  it("waits unspent when nothing is left to post to", async () => {
    db.store.findMany.mockResolvedValue([shop("token:META_FACEBOOK,META_INSTAGRAM")]);
    expect(await runShopAutopilot(NOW.getTime())).toEqual({ skipped: 1 });
    expect(db.store.updateMany).not.toHaveBeenCalled();
    expect(h.publish).not.toHaveBeenCalled();
  });
});

describe("connecting again", () => {
  it("clears its own side only", async () => {
    expect(afterReconnect("token:META_FACEBOOK,META_INSTAGRAM", "META_FACEBOOK")).toBe("token:META_INSTAGRAM");
    expect(afterReconnect("token:META_INSTAGRAM", "META_INSTAGRAM")).toBeNull();
    expect(afterReconnect("token", "META_FACEBOOK")).toBeNull();
    db.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1", fbPageId: "fb1", igUserId: "ig1", pausedReason: "token:META_INSTAGRAM" });
    meta.accountFor.mockResolvedValue(null);
    await connectStore("t1", "META_FACEBOOK", "fb1", "Page");
    expect(db.store.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { pausedReason: "token:META_INSTAGRAM" } });
  });

  it("takes up the restored side while the other still waits, and hears its voice note first", async () => {
    vi.stubEnv("LATE_ANSWERS", "1");
    const order: string[] = [];
    h.hear.mockImplementation(async () => void order.push("heard"));
    h.process.mockImplementation(async () => void order.push("answered"));
    db.conversationMessage.findMany.mockResolvedValue([{
      id: "d1", platform: "META_FACEBOOK", channelType: "DM", authorId: null, externalThreadId: "u1", externalMessageId: "m1", parentCommentId: null, outcomeReason: "store_paused",
      content: "[audio]", audioUrl: "https://cdn.test/a.mp4", createdAt: ago(30), updatedAt: ago(30), store: { id: "s1", tenantId: "t1", fbPageId: "fb1", igUserId: "ig1" },
    }]);
    expect(await retakePaused(NOW)).toBe(1);
    expect(h.hear).toHaveBeenCalledWith("d1", "s1", { kind: "url", url: "https://cdn.test/a.mp4" });
    expect(order).toEqual(["heard", "answered"]);
    expect(db.conversationMessage.findMany.mock.calls[0][0].where.OR).toContainEqual({ platform: "META_FACEBOOK", store: { is: { automationEnabled: true, pausedReason: "token:META_INSTAGRAM" } } });
  });
});

describe("a dead WhatsApp token", () => {
  const job = { id: "j1", kind: "DM_ANSWER", status: "PENDING", attempts: 0, messageId: "m1", storeId: "s1", recipientId: "u1", createdAt: new Date(), payload: { recipientId: "u1", message: { text: "hi" } },
    store: { id: "s1", tenantId: "t1", pausedReason: null, automationEnabled: true }, message: { platform: "WHATSAPP", channelType: "DM" } };
  const rows = (at: { told?: Date; connected?: Date }) =>
    db.auditLog.findFirst.mockImplementation(async (a: { where: { action: string; createdAt?: { gt: Date } }; orderBy?: unknown }) => {
      if (a.where.action === "app.whatsapp_connect") return at.connected && at.connected > a.where.createdAt!.gt ? { id: "c" } : null;
      return at.told && (!a.where.createdAt || at.told > a.where.createdAt.gt) ? { createdAt: at.told } : null;
    });

  it("is pushed once until it was connected again", async () => {
    db.outboxJob.findUnique.mockResolvedValue(job);
    meta.sendDm.mockResolvedValue({ ok: false, failure: "token", error: "190" });
    rows({});
    await runJob("j1", { immediate: true });
    expect(h.push).toHaveBeenCalledTimes(1);
    rows({ told: new Date(Date.now() - 5 * 3_600_000) });
    await runJob("j1", { immediate: true });
    expect(h.push).toHaveBeenCalledTimes(1);
    rows({ told: new Date(Date.now() - 5 * 3_600_000), connected: new Date(Date.now() - 3_600_000) });
    await runJob("j1", { immediate: true });
    expect(h.push).toHaveBeenCalledTimes(2);
  });

  it("two runs at the same moment send one push", async () => {
    const ids = new Set<string>();
    db.auditLog.create.mockImplementation(async (a: { data: { id: string } }) => {
      if (ids.has(a.data.id)) throw Object.assign(new Error("unique"), { code: "P2002" });
      ids.add(a.data.id);
    });
    const say = () => ({ title: "x", body: "y", url: "/app" });
    expect(await Promise.all([tellShop("t1", "inbox", say, NOW), tellShop("t1", "inbox", say, NOW)])).toEqual([true, false]);
    expect(h.push).toHaveBeenCalledTimes(1);
  });
});

describe("the minute's look for waiting buyers", () => {
  it("reads only the shops that asked for notices, by indexed columns", async () => {
    db.store.findMany.mockResolvedValue([{ id: "s1" }]);
    await sweepInboxAlerts(NOW);
    expect(db.conversationMessage.findMany.mock.calls[0][0].where.storeId).toEqual({ in: ["s1"] });
    expect(db.order.findMany.mock.calls[0][0].where.tenantId).toEqual({ in: ["t1"] });
    vi.mocked(db.conversationMessage.findMany).mockClear();
    db.pushSubscription.findMany.mockResolvedValue([]);
    await sweepInboxAlerts(NOW);
    expect(db.conversationMessage.findMany).not.toHaveBeenCalled();
  });
});

describe("notifications Meta did not switch on", () => {
  const failed = (min: number) => ({ id: "f1", tenantId: "t1", createdAt: ago(min), metadata: { provider: "META_FACEBOOK", accountId: "fb1" } });
  const log = (failure: ReturnType<typeof failed>, later: object[] = []) =>
    db.auditLog.findMany.mockImplementation(async (a: { where: { action: unknown } }) => (typeof a.where.action === "string" ? [failure] : later));

  beforeEach(() => db.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1", fbPageId: "fb1" }));

  it("are tried again after a pause, and ticked when they work", async () => {
    log(failed(5));
    expect(await retrySubscriptions(NOW)).toBe(0);
    log(failed(11));
    meta.subscribeWebhooks.mockResolvedValue({ ok: true });
    expect(await retrySubscriptions(NOW)).toBe(1);
    expect(db.store.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { webhooksAt: NOW } });
    expect(db.auditLog.create.mock.calls.map((c) => c[0].data.action)).toEqual(["integrations.webhook_retry", "integrations.webhook_ok"]);
  });

  it("wait longer after each refusal, and stop once resolved or connected again", async () => {
    const retry = (min: number) => ({ action: "integrations.webhook_retry", createdAt: ago(min), metadata: { accountId: "fb1" } });
    log(failed(200), [retry(30)]);
    expect(await retrySubscriptions(NOW)).toBe(0);
    log(failed(200), [retry(61)]);
    meta.subscribeWebhooks.mockResolvedValue({ ok: false });
    expect(await retrySubscriptions(NOW)).toBe(1);
    expect(db.store.update).not.toHaveBeenCalled();
    log(failed(200), [{ action: "integrations.connected", createdAt: ago(100), metadata: { accountId: "fb1" } }]);
    expect(await retrySubscriptions(NOW)).toBe(0);
  });
});

describe("what Settings and Automation say", () => {
  const cred = (provider: string, id: string) => ({ provider, providerAccountId: id, providerAccountName: "n", scopes: [] });
  const event = (action: string, min: number, metadata: object) => ({ action, createdAt: ago(min), metadata });

  it("a later success clears the failure; a number connected here again is here", async () => {
    db.oAuthCredential.findMany.mockResolvedValue([cred("META_FACEBOOK", "fb1"), cred("META_WHATSAPP", "n1")]);
    db.auditLog.findMany.mockResolvedValue([event("integrations.webhook_failed", 50, { accountId: "fb1" }), event("integrations.account_moved_away", 50, { accountId: "n1" })]);
    expect((await connectGaps("t1", NOW.getTime())).map((g) => [g.accountId, g.notSubscribed, g.movedAway])).toEqual([["fb1", true, false], ["n1", false, true]]);
    db.auditLog.findMany.mockResolvedValue([
      event("integrations.webhook_ok", 10, { accountId: "fb1" }), event("app.whatsapp_connect", 10, { phoneNumberId: "n1" }),
      event("integrations.webhook_failed", 50, { accountId: "fb1" }), event("integrations.account_moved_away", 50, { accountId: "n1" }),
    ]);
    expect(await connectGaps("t1", NOW.getTime())).toEqual([]);
  });
});

describe("a rule of a shop with one side refused", () => {
  it("is silent only where it cannot run", () => {
    expect(ruleSides("token:META_INSTAGRAM", ["META_FACEBOOK"])).toEqual({ stopped: [], paused: false });
    expect(ruleSides("token:META_INSTAGRAM", ["META_FACEBOOK", "META_INSTAGRAM"])).toEqual({ stopped: ["META_INSTAGRAM"], paused: false });
    expect(ruleSides("token:META_INSTAGRAM", ["META_INSTAGRAM"])).toEqual({ stopped: ["META_INSTAGRAM"], paused: true });
    expect(ruleSides("token", ["WHATSAPP"])).toEqual({ stopped: [], paused: false });
    expect(ruleSides(null, [])).toEqual({ stopped: [], paused: false });
  });
});

describe("what the screens promise about a refused side", () => {
  it("says automatic posts skip that side (they go on elsewhere), and promises no retry under the checklist line", () => {
    for (const w of Object.values(BOT_FIX)) expect(w.stoppedBody("Instagram").split("Instagram")).toHaveLength(3);
    expect(BOT_FIX.en.stoppedBody("Instagram")).not.toContain("wait too");
    // The retry runs only for a failure that left its row, and ends: the line under an unticked row cannot promise it.
    expect(BOT_FIX.en.webhooksHint).not.toContain("by itself");
  });
});

afterEach(() => vi.unstubAllEnvs());
