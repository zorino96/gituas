import { beforeEach, describe, expect, it, vi } from "vitest";

// A send that timed out or lost its connection after the request left may already have been delivered: it is never sent again.
// A connect failure (nothing was sent) may still be retried.

const db = vi.hoisted(() => ({
  outboxJob: { updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  threadPause: { count: vi.fn() },
  conversationMessage: { update: vi.fn(), count: vi.fn() },
  order: { count: vi.fn() },
  store: { update: vi.fn() },
}));
const meta = vi.hoisted(() => ({
  accountFor: vi.fn(),
  hideComment: vi.fn(),
  likeComment: vi.fn(),
  privateReply: vi.fn(),
  replyToComment: vi.fn(),
  sendDm: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db }));

import { describeThrown, isUnknownDelivery } from "@/lib/shop/meta-errors";

describe("describeThrown / isUnknownDelivery", () => {
  it("a timeout or abort is an unknown delivery", () => {
    const t = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    expect(describeThrown(t)).toMatch(/^unknown_delivery: /);
    expect(isUnknownDelivery("other", describeThrown(t))).toBe(true);
  });

  it("a dropped connection (no connect error code) is an unknown delivery", () => {
    const e = Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
    expect(isUnknownDelivery("other", describeThrown(e))).toBe(true);
  });

  it("DNS and refused connections failed before sending: still retryable", () => {
    for (const code of ["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN"]) {
      const e = Object.assign(new TypeError("fetch failed"), { cause: { code } });
      const text = describeThrown(e);
      expect(text).toContain(code);
      expect(isUnknownDelivery("other", text)).toBe(false);
    }
  });

  it("an HTTP answer, or any other class of failure, is not an unknown delivery", () => {
    expect(isUnknownDelivery("other", "503 1 Service unavailable")).toBe(false);
    expect(isUnknownDelivery("rate", "unknown_delivery: x")).toBe(false);
    expect(isUnknownDelivery("other", "message type not supported on WhatsApp")).toBe(false);
  });

  it("reads the raw text thrown by other fetch wrappers (WhatsApp)", () => {
    expect(isUnknownDelivery("other", "The operation was aborted due to timeout")).toBe(true);
    expect(isUnknownDelivery("other", "fetch failed")).toBe(true);
  });
});

describe("runJob after a send that may have been delivered", () => {
  const job = (kind: string, payload: Record<string, unknown>) => ({
    id: "j1", kind, status: "PENDING", attempts: 0, messageId: "m1", storeId: "s1", recipientId: "u1", createdAt: new Date(), payload,
    store: { id: "s1", tenantId: "t1", fbPageId: "fb1", igUserId: "ig1", waPhoneNumberId: null, automationEnabled: true },
    message: { platform: "META_FACEBOOK" },
  });
  const updates = () => db.outboxJob.update.mock.calls.map((c) => c[0]);

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.doMock("@/lib/shop/meta-client", () => meta);
    db.outboxJob.updateMany.mockResolvedValue({ count: 1 });
    db.threadPause.count.mockResolvedValue(0);
    meta.accountFor.mockResolvedValue({ platform: "META_FACEBOOK" });
  });

  it("a timed-out DM is SKIPPED with a clear reason, not requeued", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    db.outboxJob.findUnique.mockResolvedValue(job("DM_ANSWER", { recipientId: "u1", message: { text: "hi" } }));
    meta.sendDm.mockResolvedValue({ ok: false, failure: "other", error: "unknown_delivery: The operation was aborted due to timeout" });
    await runJob("j1", { immediate: true });
    expect(meta.sendDm).toHaveBeenCalledTimes(1);
    expect(updates()).toHaveLength(1);
    expect(updates()[0].data).toMatchObject({ status: "SKIPPED", attempts: { increment: 1 } });
    expect(updates()[0].data.lastError).toMatch(/^unknown_delivery: /);
    expect(updates()[0].data).not.toHaveProperty("nextAttemptAt");
  });

  it("where buyers are told an AI answers, the nudge is not sent when the answer never went out; any other shop's still is", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    const nudge = job("DM_FOLLOWUP", { recipientId: "u1", message: { text: "still interested?" } });
    db.conversationMessage.count.mockResolvedValue(0);
    db.order.count.mockResolvedValue(0);
    meta.sendDm.mockResolvedValue({ ok: true, id: "x" });
    const run = async (region: string | null, answer: string) => {
      meta.sendDm.mockClear();
      db.outboxJob.findUnique.mockImplementation(async (a: { where: { messageId_kind?: unknown } }) => (a.where.messageId_kind ? { status: answer } : { ...nudge, store: { ...nudge.store, aiNotice: false, tenant: { region } } }));
      await runJob("j1", { immediate: true });
      return meta.sendDm.mock.calls.length;
    };
    expect(await run("outside", "FAILED")).toBe(0);
    expect(await run("outside", "SENT")).toBe(1);
    expect(await run("iraq", "FAILED")).toBe(1);
    expect(await run(null, "FAILED")).toBe(1);
  });

  it("a timed-out template private reply does not fall back to a second, plain-text message", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    db.outboxJob.findUnique.mockResolvedValue(job("PRIVATE_REPLY", { commentId: "c1", message: { attachment: { type: "image", payload: { url: "u" } } }, fallbackText: "hi" }));
    meta.privateReply.mockResolvedValue({ ok: false, failure: "other", error: "unknown_delivery: timeout" });
    await runJob("j1", { immediate: true });
    expect(meta.privateReply).toHaveBeenCalledTimes(1);
    expect(updates()[0].data).toMatchObject({ status: "SKIPPED" });
  });

  it("a connect failure is still retried with a back-off", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    db.outboxJob.findUnique.mockResolvedValue(job("DM_ANSWER", { recipientId: "u1", message: { text: "hi" } }));
    meta.sendDm.mockResolvedValue({ ok: false, failure: "other", error: "fetch failed (ECONNREFUSED)" });
    await runJob("j1", { immediate: true });
    expect(updates()[0].data).toMatchObject({ attempts: 1 });
    expect(updates()[0].data).toHaveProperty("nextAttemptAt");
    expect(updates()[0].data).not.toHaveProperty("status");
  });
});

describe("meta-client: what a failed fetch looks like to the outbox", () => {
  it("a request that times out returns an unknown-delivery text", async () => {
    vi.resetModules();
    vi.doUnmock("@/lib/shop/meta-client");
    vi.doMock("@/lib/db", () => ({ db: {} }));
    vi.doMock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s }));
    vi.doMock("@/lib/publishers/instagram", () => ({ lazyRefresh: vi.fn(), V: "https://graph.instagram.com/v1" }));
    vi.doMock("@/lib/publishers/facebook", () => ({ FB_V: "https://graph.facebook.com/v1" }));
    vi.doMock("@/lib/whatsapp/cloud", () => ({ sendWaMessage: vi.fn() }));
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); }));
    const { sendDm } = await import("@/lib/shop/meta-client");
    const r = await sendDm({ platform: "META_FACEBOOK", accountId: "p", token: "t" }, "u", { text: "hi" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(isUnknownDelivery(r.failure, r.error)).toBe(true);
    vi.unstubAllGlobals();
  });
});
