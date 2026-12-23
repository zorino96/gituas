import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ws: null as null | { id: string; kind: string; role: string },
  storeFind: vi.fn(),
  msgFind: vi.fn(),
  msgFindMany: vi.fn(),
  msgCreate: vi.fn(),
  jobFindMany: vi.fn(),
  auditCreate: vi.fn(),
  pause: vi.fn(),
  send: vi.fn(),
  token: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: h.auditCreate },
    store: { findFirst: h.storeFind },
    conversationMessage: { findFirst: h.msgFind, findMany: h.msgFindMany, create: h.msgCreate },
    outboxJob: { findMany: h.jobFindMany },
    // TP21 reads these for the chips of the list; this file has none.
    telegramContact: { findMany: async () => [] },
    threadPause: { findMany: async () => [] },
    order: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/shop/missed", () => ({ answerMissed: vi.fn() }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "u1" }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pause, resumeThread: vi.fn(), activePause: () => ({}) }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/telegram/send", () => ({ sendTgOwnerText: h.send }));
vi.mock("../../src/app/app/data", () => ({ currentWorkspace: async () => h.ws }));

import { loadTelegramThread, loadTelegramThreads, sendTelegramReplyAction } from "@/app/app/telegram/inbox-actions";
import { telegramEn } from "@/lib/i18n/telegram.en";

const row = (authorId: string, direction: "INBOUND" | "OUTBOUND", content: string, min: number, outcomeReason: string | null = null, authorName: string | null = null) => ({
  id: `${authorId}-${min}`,
  direction,
  content,
  audioUrl: null,
  authorId,
  authorName,
  outcomeReason,
  createdAt: new Date(Date.UTC(2026, 11, 20, 10, min)),
});

describe("telegram inbox actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
    h.storeFind.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "99" });
    h.msgFind.mockResolvedValue({ id: "m0" });
    h.token.mockResolvedValue("123:TEST");
    h.send.mockResolvedValue({ ok: true, id: "55", recipientId: "777" });
    h.msgCreate.mockResolvedValue({});
    h.jobFindMany.mockResolvedValue([]);
  });

  it("refuses when the flag is off", async () => {
    process.env.TELEGRAM_ENABLED = "0";
    expect(await sendTelegramReplyAction("777", "hi")).toEqual({ ok: false, error: "off" });
    expect(await loadTelegramThreads("s1")).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("refuses a role that cannot engage", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "VIEWER" };
    const r = await sendTelegramReplyAction("777", "hi");
    expect(r).toEqual({ ok: false, error: telegramEn.errors.notAllowed });
    expect(h.send).not.toHaveBeenCalled();
  });

  it("refuses a too-long text without calling the API and never cuts it", async () => {
    const r = await sendTelegramReplyAction("777", "x".repeat(4097));
    expect(r.ok).toBe(false);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.msgCreate).not.toHaveBeenCalled();
  });

  it("refuses a chat that never wrote to the bot", async () => {
    h.msgFind.mockResolvedValue(null);
    expect((await sendTelegramReplyAction("777", "hi")).ok).toBe(false);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("sends, writes the outbound row and starts the bot rest", async () => {
    const r = await sendTelegramReplyAction("777", "  hello  ");
    expect(r).toEqual({ ok: true });
    expect(h.send).toHaveBeenCalledWith("123:TEST", "777", "hello");
    expect(h.msgCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ storeId: "s1", platform: "TELEGRAM", direction: "OUTBOUND", status: "SENT", externalMessageId: "777:55", authorId: "777", externalThreadId: "777", content: "hello" }),
    });
    expect(h.pause).toHaveBeenCalledWith("t1", "TELEGRAM", "777");
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toContain("123:TEST");
  });

  it("returns the blocked code on a 403 and writes no row and no pause", async () => {
    h.send.mockResolvedValue({ ok: false, failure: "gone", error: "blocked" });
    const r = await sendTelegramReplyAction("777", "hi");
    expect(r).toEqual({ ok: false, error: telegramEn.blockedByBuyer, code: "blocked" });
    expect(h.msgCreate).not.toHaveBeenCalled();
    expect(h.pause).not.toHaveBeenCalled();
  });

  it("any other failure is a plain send error with no row and no pause", async () => {
    h.send.mockResolvedValue({ ok: false, failure: "other", error: "x" });
    expect(await sendTelegramReplyAction("777", "hi")).toEqual({ ok: false, error: telegramEn.sendFailed });
    expect(h.msgCreate).not.toHaveBeenCalled();
    expect(h.pause).not.toHaveBeenCalled();
  });

  it("marks a chat whose latest message is a complaint as needing the owner", async () => {
    h.msgFindMany.mockResolvedValue([row("1", "INBOUND", "it never arrived", 5, "complaint", "Ava")]);
    const list = await loadTelegramThreads("s1");
    expect(list[0]).toMatchObject({ needsYou: true });
  });

  it("groups threads by authorId, newest first, with the needs-you flag", async () => {
    // newest first, as the query returns them
    h.msgFindMany.mockResolvedValue([
      row("1", "INBOUND", "where is my order", 30, "needs_you", "Ava"),
      row("2", "OUTBOUND", "on its way", 20),
      row("2", "INBOUND", "hello", 10, "needs_you", "Bo"),
      row("1", "INBOUND", "hi", 5),
    ]);
    const list = await loadTelegramThreads("s1");
    expect(list.map((t) => t.chatId)).toEqual(["1", "2"]);
    expect(list[0]).toMatchObject({ name: "Ava", lastText: "where is my order", needsYou: true });
    // answered since: not waiting any more
    expect(list[1]).toMatchObject({ name: "Bo", lastText: "on its way", needsYou: false });
  });

  it("does not load the thread of a store that is not the workspace's", async () => {
    h.storeFind.mockResolvedValue(null);
    expect(await loadTelegramThreads("other")).toEqual([]);
    expect(await loadTelegramThread("other", "777")).toEqual([]);
    expect(h.msgFindMany).not.toHaveBeenCalled();
  });

  it("a thread merges the owner's rows and the bot's sent answers in time order", async () => {
    h.msgFindMany.mockResolvedValue([row("777", "OUTBOUND", "owner", 20), row("777", "INBOUND", "[audio] voice words", 10)]);
    h.jobFindMany.mockResolvedValue([{ id: "j1", payload: { message: { text: "bot says" } }, updatedAt: new Date(Date.UTC(2026, 11, 20, 10, 15)) }]);
    const lines = await loadTelegramThread("s1", "777");
    expect(lines.map((l) => [l.from, l.text])).toEqual([
      ["them", "[audio] voice words"],
      ["bot", "bot says"],
      ["you", "owner"],
    ]);
  });
});
