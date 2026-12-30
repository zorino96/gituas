import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The bot's proven silences (audit 2026-12-30), each pinned: one refused Meta side silences only itself and the shop is told,
// what waited is taken up once, a named product is answered without a card, a failed answer goes to the owner, waiting buyers and
// orders are pushed together at most hourly, the reasons are counted and shown, and an AI fault is retried.

const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    store: { findMany: f(), update: f(), updateMany: f(), findUnique: f() },
    conversationMessage: { findUnique: f(), findMany: f(), findFirst: f(), update: f(), updateMany: f(), count: f(), groupBy: f() },
    threadPause: { count: f(), findMany: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f(), findUnique: f(), update: f(), updateMany: f() },
    postAutomation: { findUnique: f(), count: f() },
    automationTemplate: { findUnique: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    order: { count: f(), findFirst: f(), findMany: f() },
    pushSubscription: { findMany: f() },
    auditLog: { findFirst: f(), create: f() },
    membership: { findMany: f() },
    tenantUiLang: { findUnique: f() },
    tenant: { findUnique: f() },
  };
});
const meta = vi.hoisted(() => ({ accountFor: vi.fn(), fetchPostCreatedAt: vi.fn(), sendDm: vi.fn(), privateReply: vi.fn(), replyToComment: vi.fn(), likeComment: vi.fn(), hideComment: vi.fn() }));
const sendPush = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/shop/meta-client", () => meta);
vi.mock("@/lib/push/send", () => ({ sendPush }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-room", () => ({ smartShortage: vi.fn(async () => null), countUsedUp: vi.fn(async () => false) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn() }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ essentialOpen: true })) }));
vi.mock("@/lib/billing/ai-room", () => ({ noteAiRoom: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/ops/fault-words", () => ({ noteFault: vi.fn(), placeWord: (p: string) => p }));

import { TodaySilent } from "@/app/app/today-silent";
import { waitsForOwner } from "@/lib/chat/needs-you";
import { sweepInboxAlerts } from "@/lib/push/inbox-alert";
import { brokenSides, pausedFor, withBroken } from "@/lib/shop/broken";
import { postsOutsidePlan } from "@/lib/shop/gate";
import { runJob } from "@/lib/shop/outbox";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { healMarks, retakePaused, retakeUnread } from "@/lib/shop/retake";

const NOW = new Date("2026-12-30T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const store = {
  id: "s1", tenantId: "t1", name: "Shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null as string | null, stopBefore: null, expiryDays: 30,
  fbPageId: "fb1", igUserId: "ig1", igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: false, defaultDm: "Hello", defaultTemplateId: null,
  deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: "wa1", tenant: { slug: "shop", whatsappNumber: null, region: "IQ" },
};
const dm = (content: string, platform = "META_INSTAGRAM", over: Record<string, unknown> = {}, storeOver: Record<string, unknown> = {}) => ({
  id: "d1", storeId: "s1", platform, direction: "INBOUND", outcome: null, outcomeReason: null, authorId: "u1", authorHandle: "Ali", parentCommentId: null, createdAt: new Date(),
  channelType: "DM", externalThreadId: "u1", externalMessageId: "mid1", content, store: { ...store, ...storeOver }, ...over,
});
const scarf = { id: "p1", active: true, name: "Blue scarf", photos: [], variants: [{ label: "", amountMinor: 9000, currency: "IQD", inStock: true }] };
const price: Classify = (async () => ({ type: "QUESTION", intent: "price", language: "en", confidence: 0.9 })) as unknown as Classify;
const unread: Classify = async () => null;
const jobs: { kind: string; payload: Record<string, unknown> }[] = [];
const ended: { outcome: string; outcomeReason: string | null }[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  jobs.length = 0;
  ended.length = 0;
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null } }) => void ended.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason }));
  db.conversationMessage.findMany.mockResolvedValue([]);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.updateMany.mockResolvedValue({ count: 1 });
  db.store.findMany.mockResolvedValue([]);
  db.threadPause.count.mockResolvedValue(0);
  db.threadPause.findMany.mockResolvedValue([]);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.findFirst.mockResolvedValue(null);
  db.outboxJob.findMany.mockResolvedValue([]);
  db.outboxJob.updateMany.mockResolvedValue({ count: 1 });
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string; payload: Record<string, unknown> } }) => (jobs.push(a.data), { id: `job${jobs.length}` }));
  db.product.findMany.mockResolvedValue([]);
  db.product.findUnique.mockResolvedValue(null);
  db.product.findFirst.mockResolvedValue(null);
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockResolvedValue(null);
  db.order.findMany.mockResolvedValue([]);
  db.pushSubscription.findMany.mockResolvedValue([{ userId: "u9", tenantId: "t1" }]);
  db.auditLog.findFirst.mockResolvedValue(null);
  db.membership.findMany.mockResolvedValue([{ userId: "u9", role: "OWNER" }]);
  db.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  db.tenant.findUnique.mockResolvedValue({ region: "IQ" });
  sendPush.mockResolvedValue(1);
  meta.accountFor.mockResolvedValue({ platform: "META_INSTAGRAM", accountId: "ig1", token: "t" });
  inApp([]);
});

/** What the platform's own chat holds, as the two Graph reads give it. */
const inApp = (messages: { id: string; from: string; min: number }[]) =>
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
    ok: true, status: 200,
    json: async () => ({ data: String(url).includes("/conversations?") ? [{ id: "th1" }] : messages.map((m) => ({ id: m.id, from: { id: m.from }, created_time: ago(m.min).toISOString() })) }),
  })));

const job = (kind: string, storeOver: Record<string, unknown> = {}, platform = "META_INSTAGRAM") => ({
  id: "j1", kind, status: "PENDING", attempts: 0, messageId: "m1", storeId: "s1", recipientId: "u1", createdAt: new Date(), payload: { commentId: "c1", recipientId: "u1", message: { text: "hi" }, text: "hi" },
  store: { ...store, ...storeOver }, message: { platform, channelType: kind === "DM_ANSWER" ? "DM" : "COMMENT" },
});

describe("one refused connection", () => {
  it("silences its own side only", () => {
    expect(withBroken(null, "META_INSTAGRAM")).toBe("token:META_INSTAGRAM");
    expect(brokenSides(withBroken("token:META_INSTAGRAM", "META_FACEBOOK"))).toEqual(["META_FACEBOOK", "META_INSTAGRAM"]);
    for (const p of ["META_FACEBOOK", "WHATSAPP", "TELEGRAM"]) expect(pausedFor("token:META_INSTAGRAM", p)).toBeNull();
    expect(pausedFor("token:META_INSTAGRAM", "META_INSTAGRAM")).not.toBeNull();
    expect(pausedFor("token", "WHATSAPP")).toBeNull();
  });

  it("WhatsApp keeps answering while Instagram is refused; Instagram waits", async () => {
    db.product.findMany.mockResolvedValue([{ id: "p1", name: "Blue scarf" }]);
    db.product.findUnique.mockResolvedValue(scarf);
    db.conversationMessage.findUnique.mockResolvedValue(dm("Blue scarf?", "WHATSAPP", {}, { pausedReason: "token:META_INSTAGRAM" }));
    await processMessage("d1", { classify: price });
    expect(ended.at(-1)?.outcome).toBe("AUTO_REPLIED");
    db.conversationMessage.findUnique.mockResolvedValue(dm("Blue scarf?", "META_INSTAGRAM", {}, { pausedReason: "token:META_INSTAGRAM" }));
    await processMessage("d1", { classify: price });
    expect(ended.at(-1)).toEqual({ outcome: "SKIPPED", outcomeReason: "store_paused" });
  });

  it("marks that side and pushes the shop once", async () => {
    db.outboxJob.findUnique.mockResolvedValue(job("DM_ANSWER"));
    meta.sendDm.mockResolvedValue({ ok: false, failure: "token", error: "190 expired" });
    await runJob("j1", { immediate: true });
    expect(db.store.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { pausedReason: "token:META_INSTAGRAM" } });
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][1]).toMatchObject({ title: "Automatic replies on Instagram have stopped", url: "/app/settings" });
    // The next waiting reply finds the side already marked.
    db.outboxJob.findUnique.mockResolvedValue(job("DM_ANSWER", { pausedReason: "token:META_INSTAGRAM" }));
    await runJob("j1", { immediate: true });
    expect(sendPush).toHaveBeenCalledTimes(1);
  });

  it("a disconnected account silences nothing", async () => {
    db.store.findMany.mockResolvedValue([{ id: "s1", pausedReason: "token:META_INSTAGRAM", fbPageId: "fb1", igUserId: null }]);
    await healMarks();
    expect(db.store.updateMany).toHaveBeenCalledWith({ where: { id: "s1", pausedReason: "token:META_INSTAGRAM" }, data: { pausedReason: null } });
  });

  const waiting = (id: string, min: number, over: Record<string, unknown> = {}) => ({
    id, platform: "META_INSTAGRAM", channelType: "DM", authorId: "u1", externalThreadId: "u1", externalMessageId: id, parentCommentId: null, outcomeReason: "store_paused", createdAt: ago(min), updatedAt: ago(min), store, ...over,
  });

  it("takes up what waited, oldest first, three of one chat at most, and only with a working connection", async () => {
    vi.stubEnv("LATE_ANSWERS", "1");
    db.conversationMessage.findMany.mockResolvedValue([waiting("d4", 1), waiting("d3", 2), waiting("d2", 3), waiting("d1", 4)]);
    expect(await retakePaused(NOW)).toBe(3);
    expect(db.conversationMessage.findMany.mock.calls[0][0].where).toMatchObject({ outcomeReason: "store_paused", createdAt: { gt: ago(24 * 60) } });
    expect(db.conversationMessage.findMany.mock.calls[0][0].where.OR).toContainEqual({ store: { is: { automationEnabled: true, pausedReason: null } } });
    expect(db.conversationMessage.findUnique.mock.calls.map((c) => c[0].where.id)).toEqual(["d2", "d3", "d4"]);
    expect(db.conversationMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { outcome: "SKIPPED", outcomeReason: "with_next" } }));
    vi.clearAllMocks();
    meta.accountFor.mockResolvedValue(null);
    expect(await retakePaused(NOW)).toBe(0);
    expect(db.conversationMessage.findUnique).not.toHaveBeenCalled();
  });

  it("without the platform owner's switch nothing late is sent: the shop gets the message to answer", async () => {
    db.conversationMessage.findMany.mockResolvedValue([waiting("d1", 4)]);
    expect(await retakePaused(NOW)).toBe(1);
    expect(db.conversationMessage.findUnique).not.toHaveBeenCalled();
    expect(db.conversationMessage.updateMany).toHaveBeenCalledWith({ where: { id: "d1", outcome: "SKIPPED", outcomeReason: "store_paused" }, data: { outcome: "FLAGGED", outcomeReason: "needs_you" } });
  });

  it("never answers what the owner answered by hand, or what another run claimed", async () => {
    vi.stubEnv("LATE_ANSWERS", "1");
    db.conversationMessage.findMany.mockResolvedValue([waiting("d1", 4)]);
    db.threadPause.count.mockResolvedValue(1);
    expect(await retakePaused(NOW)).toBe(0);
    db.threadPause.count.mockResolvedValue(0);
    db.conversationMessage.updateMany.mockResolvedValue({ count: 0 });
    expect(await retakePaused(NOW)).toBe(0);
    expect(db.conversationMessage.findUnique).not.toHaveBeenCalled();
  });
});

describe("an answer written in the platform's own app is never answered over", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: "d1", platform: "META_INSTAGRAM", channelType: "DM", authorId: "u1", externalThreadId: "u1", externalMessageId: "m1", parentCommentId: null, outcomeReason: "store_paused", createdAt: ago(60), updatedAt: ago(60), store, ...over,
  });
  const left = (outcome: string, outcomeReason: string) => expect(db.conversationMessage.updateMany).toHaveBeenCalledWith({ where: { id: "d1", outcome: "SKIPPED", outcomeReason: "store_paused" }, data: { outcome, outcomeReason } });

  it("a private message the shop answered in Instagram itself", async () => {
    db.conversationMessage.findMany.mockResolvedValue([row()]);
    inApp([{ id: "hand", from: "ig1", min: 30 }, { id: "theirs", from: "u1", min: 60 }]);
    expect(await retakePaused(NOW)).toBe(0);
    left("SKIPPED", "thread_paused");
    expect(db.conversationMessage.findUnique).not.toHaveBeenCalled();
  });

  it("what we sent ourselves, and what was written before, are not an answer", async () => {
    vi.stubEnv("LATE_ANSWERS", "1");
    db.conversationMessage.findMany.mockResolvedValue([row()]);
    db.outboxJob.findMany.mockResolvedValue([{ sentId: "ours" }]);
    inApp([{ id: "ours", from: "ig1", min: 30 }, { id: "old", from: "ig1", min: 90 }]);
    expect(await retakePaused(NOW)).toBe(1);
  });

  it("when the chat cannot be read the owner looks, and a refused access waits", async () => {
    db.conversationMessage.findMany.mockResolvedValue([row()]);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    expect(await retakePaused(NOW)).toBe(0);
    left("FLAGGED", "needs_you");
    db.conversationMessage.updateMany.mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: { code: 190 } }) })));
    expect(await retakePaused(NOW)).toBe(0);
    expect(db.conversationMessage.updateMany).not.toHaveBeenCalled();
  });

  it("a comment the shop replied to in Facebook itself", async () => {
    db.conversationMessage.findMany.mockResolvedValue([row({ platform: "META_FACEBOOK", channelType: "COMMENT", externalMessageId: "c1" })]);
    db.conversationMessage.count.mockImplementation(async (a: { where: { parentCommentId?: unknown } }) => (a.where.parentCommentId ? 1 : 0));
    expect(await retakePaused(NOW)).toBe(0);
    left("SKIPPED", "thread_paused");
    expect(db.conversationMessage.count.mock.calls.at(-1)?.[0].where).toMatchObject({ authorId: { in: ["fb1", "ig1"] }, parentCommentId: { in: ["c1"] } });
  });

  it("a nudge is dropped when the buyer wrote after the message it is about, also before the nudge was planned", async () => {
    db.outboxJob.findUnique.mockResolvedValue({ ...job("DM_FOLLOWUP"), message: { platform: "WHATSAPP", channelType: "DM", createdAt: ago(50) } });
    db.conversationMessage.count.mockImplementation(async (a: { where: { createdAt: { gt: Date } } }) => (a.where.createdAt.gt.getTime() === ago(50).getTime() ? 1 : 0));
    await runJob("j1", { immediate: true });
    expect(db.outboxJob.update).toHaveBeenCalledWith({ where: { id: "j1" }, data: { status: "SKIPPED", lastError: "buyer_wrote" } });
    expect(meta.sendDm).not.toHaveBeenCalled();
  });
});

describe("a buyer who got no card", () => {
  it("is answered on Instagram for the product they name", async () => {
    db.product.findMany.mockResolvedValue([{ id: "p1", name: "Blue scarf" }]);
    db.product.findUnique.mockResolvedValue(scarf);
    db.conversationMessage.findUnique.mockResolvedValue(dm("how much is the Blue scarf?"));
    await processMessage("d1", { classify: price });
    expect(jobs.map((j) => j.kind)).toContain("DM_ANSWER");
    expect(ended.at(-1)).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
  });
});

describe("an answer that never goes out", () => {
  const handed = { where: { id: "m1", outcome: "AUTO_REPLIED" }, data: { outcome: "FLAGGED", outcomeReason: "needs_you" } };

  it("goes to the owner", async () => {
    db.outboxJob.findUnique.mockResolvedValue(job("PRIVATE_REPLY"));
    meta.privateReply.mockResolvedValue({ ok: false, failure: "gone", error: "400 does not exist" });
    await runJob("j1", { immediate: true });
    expect(db.conversationMessage.updateMany).toHaveBeenCalledWith(handed);
  });

  it("not while another answer to the message went or still waits, and not when there already is one", async () => {
    db.outboxJob.findUnique.mockResolvedValue(job("PRIVATE_REPLY"));
    meta.privateReply.mockResolvedValue({ ok: false, failure: "gone", error: "x" });
    db.outboxJob.count.mockResolvedValue(1);
    await runJob("j1", { immediate: true });
    db.outboxJob.count.mockResolvedValue(0);
    meta.privateReply.mockResolvedValue({ ok: false, failure: "duplicate", error: "x" });
    await runJob("j1", { immediate: true });
    expect(db.conversationMessage.updateMany).not.toHaveBeenCalled();
  });
});

describe("waiting buyers and new orders", () => {
  const flagged = (min: number) => ({ id: `m${min}`, channelType: "DM", authorId: `u${min}`, externalMessageId: "x", updatedAt: ago(min), store: { tenantId: "t1" } });

  it("are pushed together, once an hour at most, and what waited is in the next one", async () => {
    db.conversationMessage.findMany.mockResolvedValue([flagged(5), flagged(70)]);
    db.order.findMany.mockResolvedValue([{ tenantId: "t1", createdAt: ago(3) }]);
    expect(await sweepInboxAlerts(NOW)).toBe(1);
    expect(sendPush.mock.calls[0][1]).toMatchObject({ body: "1 new order · 2 buyers are waiting for your answer", url: "/app/messages" });
    db.auditLog.findFirst.mockResolvedValue({ createdAt: ago(30) });
    expect(await sweepInboxAlerts(NOW)).toBe(0);
    db.auditLog.findFirst.mockResolvedValue({ createdAt: ago(61) });
    expect(await sweepInboxAlerts(NOW)).toBe(1);
    expect(sendPush.mock.calls[1][1]).toMatchObject({ body: "1 new order · 1 buyer is waiting for your answer" });
  });

  it("say nothing without a subscription, or when the owner already answered", async () => {
    db.conversationMessage.findMany.mockResolvedValue([flagged(5)]);
    db.threadPause.findMany.mockResolvedValue([{ threadKey: "u5", createdAt: ago(1) }]);
    expect(await sweepInboxAlerts(NOW)).toBe(0);
    db.threadPause.findMany.mockResolvedValue([]);
    db.pushSubscription.findMany.mockResolvedValue([]);
    expect(await sweepInboxAlerts(NOW)).toBe(0);
    expect(sendPush).not.toHaveBeenCalled();
  });
});

describe("why the bot is silent", () => {
  it("every unanswered reason counts as waiting for the owner", () => {
    for (const r of ["no_product", "negotiation", "other", "low_confidence", "no_action", "daily_cap"]) expect(waitsForOwner(r), r).toBe(true);
    for (const r of ["spam", "abuse", "store_off", "thread_paused"]) expect(waitsForOwner(r), r).toBe(false);
  });

  it("Today says what stopped, what went unanswered and what to press", async () => {
    db.store.findMany.mockResolvedValue([{ id: "s1", pausedReason: "token:META_INSTAGRAM", aiReplies: false, automationEnabled: true }]);
    db.conversationMessage.groupBy.mockResolvedValue([
      { outcomeReason: "ai_limit", channelType: "DM", _count: { _all: 2 } },
      { outcomeReason: "no_product", channelType: "DM", _count: { _all: 7 } },
      { outcomeReason: "post_slots", channelType: "COMMENT", _count: { _all: 3 } },
    ]);
    const html = renderToStaticMarkup(createElement("div", null, await TodaySilent({ tenantId: "t1", lang: "en" })));
    for (const words of ["Automatic replies on Instagram have stopped", "2 not answered", "Add AI credit", "7 not answered", "Turn on Smart replies", "/app/automation?store=s1", "3 comments not answered", "/app/billing"]) expect(html, words).toContain(words);
  });

  it("marks the posts outside the plan's places", () => {
    const row = (id: string, day: number) => ({ externalPostId: id, enabled: true, activeUntil: new Date(NOW.getTime() + 86_400_000), postCreatedAt: ago(day * 1440) });
    const shown = ["a", "b", "c", "d"].map((id) => ({ id, createdAt: null }));
    const rows = [row("a", 1), row("b", 2), row("c", 3), row("d", 4)];
    expect(postsOutsidePlan(shown, rows, 3, NOW.getTime()).map((p) => p.id)).toEqual(["d"]);
    expect(postsOutsidePlan(shown, rows, null, NOW.getTime())).toEqual([]);
  });
});

describe("the AI could not be reached", () => {
  it("the message is read again three times, then goes to the owner (never 'unclear')", async () => {
    db.product.findMany.mockResolvedValue([{ id: "p1", name: "Blue scarf" }]);
    db.product.findUnique.mockResolvedValue(scarf);
    for (const [before, after] of [[null, "ai_wait_1"], ["ai_wait_1", "ai_wait_2"], ["ai_wait_2", "ai_wait_3"], ["ai_wait_3", "needs_you"]]) {
      db.conversationMessage.findUnique.mockResolvedValue(dm("Blue scarf something long", "WHATSAPP", { outcomeReason: before }));
      await processMessage("d1", { classify: unread });
      expect(ended.at(-1)?.outcomeReason).toBe(after);
    }
  });

  it("a comment too", async () => {
    db.postAutomation.findUnique.mockResolvedValue({ enabled: true, productId: null, templateId: null, activeUntil: new Date(Date.now() + 86_400_000), postCreatedAt: new Date() });
    db.postAutomation.count.mockResolvedValue(0);
    db.conversationMessage.findUnique.mockResolvedValue(dm("something long", "META_FACEBOOK", { channelType: "COMMENT", externalThreadId: "post1" }));
    await processMessage("d1", { classify: unread });
    expect(ended.at(-1)).toEqual({ outcome: "SKIPPED", outcomeReason: "ai_wait_1" });
  });

  it("the sweep waits longer each time and keeps the count", async () => {
    const row = (reason: string, min: number) => ({ id: "d1", platform: "WHATSAPP", channelType: "DM", authorId: "u1", externalThreadId: "u1", externalMessageId: "m", parentCommentId: null, outcomeReason: reason, createdAt: ago(60), updatedAt: ago(min), store });
    db.conversationMessage.findMany.mockResolvedValue([row("ai_wait_2", 5)]);
    expect(await retakeUnread(NOW)).toBe(0);
    db.conversationMessage.findMany.mockResolvedValue([row("ai_wait_2", 11)]);
    expect(await retakeUnread(NOW)).toBe(1);
    expect(db.conversationMessage.updateMany).toHaveBeenCalledWith({ where: { id: "d1", outcome: "SKIPPED", outcomeReason: "ai_wait_2" }, data: { outcome: null } });
  });
});

afterEach(() => vi.unstubAllEnvs());
