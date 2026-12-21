import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ws: null as null | { id: string; kind: string; role: string },
  storeFind: vi.fn(),
  msgFind: vi.fn(),
  msgFindMany: vi.fn(),
  msgDeleteMany: vi.fn(),
  contactFind: vi.fn(),
  contactFindMany: vi.fn(),
  contactUpsert: vi.fn(),
  pauseFind: vi.fn(),
  pauseFindMany: vi.fn(),
  orderFindMany: vi.fn(),
  auditCreate: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  missed: vi.fn(),
  token: vi.fn(),
  react: vi.fn(),
  del: vi.fn(),
  typing: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: h.auditCreate },
    store: { findFirst: h.storeFind },
    conversationMessage: { findFirst: h.msgFind, findMany: h.msgFindMany, deleteMany: h.msgDeleteMany },
    outboxJob: { findMany: async () => [] },
    telegramContact: { findFirst: h.contactFind, findMany: h.contactFindMany, upsert: h.contactUpsert },
    threadPause: { findUnique: h.pauseFind, findMany: h.pauseFindMany },
    order: { findMany: h.orderFindMany },
  },
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "u1" }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pause, resumeThread: h.resume, activePause: () => ({}) }));
vi.mock("@/lib/shop/missed", () => ({ answerMissed: h.missed }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/telegram/send", () => ({ sendTgOwnerText: vi.fn() }));
vi.mock("@/lib/telegram/api-more", async (orig) => ({ ...(await orig<typeof import("@/lib/telegram/api-more")>()), setReaction: h.react, deleteMessage: h.del }));
vi.mock("@/lib/telegram/api", async (orig) => ({ ...(await orig<typeof import("@/lib/telegram/api")>()), sendChatAction: h.typing }));
vi.mock("../../src/app/app/data", () => ({ currentWorkspace: async () => h.ws }));

import { blockChatAction, deleteOwnMessageAction, loadTelegramThread, loadTelegramThreads, reactAction, sendTypingAction, setChatBotAction } from "@/app/app/telegram/inbox-actions";
import { INBOX_REACTIONS } from "@/app/app/telegram/thread";
import { TG_REACTIONS } from "@/lib/telegram/api-more";
import { telegramInboxWords } from "@/lib/i18n/telegram-inbox";

const iw = telegramInboxWords("en");
const at = (min: number) => new Date(Date.UTC(2026, 11, 20, 10, min));
const row = (id: string, authorId: string, direction: "INBOUND" | "OUTBOUND", content: string, min: number, extra: Record<string, unknown> = {}) => ({
  id, direction, content, authorId, authorName: null, audioUrl: null, outcomeReason: null, createdAt: at(min), externalMessageId: `${authorId}:${min}`, ...extra,
});

describe("telegram inbox controls", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
    h.storeFind.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "99" });
    h.msgFind.mockResolvedValue({ id: "m0" });
    h.msgFindMany.mockResolvedValue([]);
    h.contactFind.mockResolvedValue(null);
    h.contactFindMany.mockResolvedValue([]);
    h.pauseFind.mockResolvedValue(null);
    h.pauseFindMany.mockResolvedValue([]);
    h.orderFindMany.mockResolvedValue([]);
    h.token.mockResolvedValue("123:TEST");
    h.react.mockResolvedValue({ ok: true, result: true });
    h.del.mockResolvedValue({ ok: true, result: true });
    h.typing.mockResolvedValue({ ok: true, result: true });
    h.missed.mockResolvedValue(false);
  });

  it("every action refuses when the flag is off, and calls nothing", async () => {
    process.env.TELEGRAM_ENABLED = "0";
    expect(await setChatBotAction("777", "off")).toEqual({ ok: false, error: "off" });
    expect(await blockChatAction("777", true)).toEqual({ ok: false, error: "off" });
    expect(await reactAction("777", "m1", "👍")).toEqual({ ok: false, error: "off" });
    expect(await deleteOwnMessageAction("777", "m1")).toEqual({ ok: false, error: "off" });
    expect(await sendTypingAction("777")).toEqual({ ok: false });
    expect(await loadTelegramThreads("s1", { search: "a" })).toEqual([]);
    expect(h.storeFind).not.toHaveBeenCalled();
    expect(h.pause).not.toHaveBeenCalled();
    expect(h.react).not.toHaveBeenCalled();
    expect(h.del).not.toHaveBeenCalled();
  });

  it("every action refuses a role that cannot engage", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "VIEWER" };
    for (const r of [await setChatBotAction("777", "off"), await blockChatAction("777", true), await reactAction("777", "m1", "👍"), await deleteOwnMessageAction("777", "m1")]) expect(r.ok).toBe(false);
    expect(await sendTypingAction("777")).toEqual({ ok: false });
    expect(h.pause).not.toHaveBeenCalled();
    expect(h.contactUpsert).not.toHaveBeenCalled();
    expect(h.react).not.toHaveBeenCalled();
    expect(h.del).not.toHaveBeenCalled();
    expect(h.typing).not.toHaveBeenCalled();
  });

  it("a chat that never wrote to the bot is refused by every action", async () => {
    h.msgFind.mockResolvedValue(null);
    expect(await setChatBotAction("777", "off")).toEqual({ ok: false, error: iw.errors.unknownChat });
    expect(await blockChatAction("777", true)).toEqual({ ok: false, error: iw.errors.unknownChat });
    expect(await reactAction("777", "m1", "👍")).toEqual({ ok: false, error: iw.errors.unknownChat });
    expect(await deleteOwnMessageAction("777", "m1")).toEqual({ ok: false, error: iw.errors.unknownChat });
    expect(h.pause).not.toHaveBeenCalled();
    expect(h.del).not.toHaveBeenCalled();
  });

  it("bot off keeps the bot out for good; rest starts from a clean row; on resumes and answers the waiting message", async () => {
    expect((await setChatBotAction("777", "off")).ok).toBe(true);
    expect(h.pause).toHaveBeenLastCalledWith("t1", "TELEGRAM", "777", { forGood: true });

    expect((await setChatBotAction("777", "rest")).ok).toBe(true);
    expect(h.resume).toHaveBeenCalledWith("t1", "TELEGRAM", "777");
    expect(h.pause).toHaveBeenLastCalledWith("t1", "TELEGRAM", "777");

    h.resume.mockClear();
    h.pauseFind.mockResolvedValue({ createdAt: at(5) });
    h.missed.mockResolvedValue(true);
    const r = await setChatBotAction("777", "on");
    expect(r).toEqual({ ok: true, message: iw.doneBotOnAnswered });
    expect(h.resume).toHaveBeenCalledWith("t1", "TELEGRAM", "777");
    expect(h.missed).toHaveBeenCalledWith("s1", "777", at(5), expect.any(Date), "TELEGRAM");
  });

  it("bot on without an earlier pause answers nothing", async () => {
    expect(await setChatBotAction("777", "on")).toEqual({ ok: true, message: iw.doneBotOn });
    expect(h.missed).not.toHaveBeenCalled();
  });

  it("an unknown mode changes nothing", async () => {
    expect((await setChatBotAction("777", "weird" as never)).ok).toBe(false);
    expect(h.pause).not.toHaveBeenCalled();
    expect(h.resume).not.toHaveBeenCalled();
  });

  it("block persists on the contact and keeps the bot out for good; the bot cannot be turned on while blocked", async () => {
    expect((await blockChatAction("777", true)).ok).toBe(true);
    expect(h.contactUpsert).toHaveBeenCalledWith({
      where: { storeId_chatId: { storeId: "s1", chatId: "777" } },
      create: { storeId: "s1", chatId: "777", ownerBlocked: true },
      update: { ownerBlocked: true },
    });
    expect(h.pause).toHaveBeenCalledWith("t1", "TELEGRAM", "777", { forGood: true });

    h.contactFind.mockResolvedValue({ ownerBlocked: true });
    expect(await setChatBotAction("777", "on")).toEqual({ ok: false, error: iw.errors.unblockFirst });

    h.resume.mockClear();
    expect((await blockChatAction("777", false)).ok).toBe(true);
    expect(h.contactUpsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { ownerBlocked: false } }));
    expect(h.resume).toHaveBeenCalledWith("t1", "TELEGRAM", "777");
  });

  it("a reaction goes to the buyer's own message by its Telegram number, and an emoji outside the list is not sent", async () => {
    h.msgFind.mockResolvedValueOnce({ id: "m0" }).mockResolvedValueOnce({ externalMessageId: "777:42" });
    expect((await reactAction("777", "r1", "👍")).ok).toBe(true);
    expect(h.react).toHaveBeenCalledWith("123:TEST", "777", "42", "👍");
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toContain("123:TEST");

    h.msgFind.mockReset();
    h.msgFind.mockResolvedValueOnce({ id: "m0" }).mockResolvedValueOnce(null);
    expect(await reactAction("777", "r2", "👍")).toEqual({ ok: false, error: iw.errors.noMessage });

    h.msgFind.mockReset();
    h.msgFind.mockResolvedValueOnce({ id: "m0" }).mockResolvedValueOnce({ externalMessageId: "777:43" });
    h.react.mockResolvedValue({ ok: false, status: 0, code: 0, description: "reaction not allowed" });
    expect(await reactAction("777", "r3", "x")).toEqual({ ok: false, error: iw.errors.reactFailed });
  });

  it("the picker offers only emoji of Telegram's allowed list", () => {
    expect(INBOX_REACTIONS.length).toBeGreaterThan(4);
    for (const e of INBOX_REACTIONS) expect(TG_REACTIONS).toContain(e);
  });

  it("only a row we sent is deletable, and the row goes after Telegram agrees", async () => {
    // the lookup is by row id inside this chat; a buyer's row is refused without a call
    h.msgFind.mockResolvedValueOnce({ id: "m0" }).mockResolvedValueOnce({ id: "b1", direction: "INBOUND", externalMessageId: "777:1" });
    expect(await deleteOwnMessageAction("777", "b1")).toEqual({ ok: false, error: iw.errors.notYours });
    expect(h.del).not.toHaveBeenCalled();

    h.msgFind.mockReset();
    h.msgFind.mockResolvedValueOnce({ id: "m0" }).mockResolvedValueOnce({ id: "o1", direction: "OUTBOUND", externalMessageId: "777:55" });
    expect((await deleteOwnMessageAction("777", "o1")).ok).toBe(true);
    expect(h.del).toHaveBeenCalledWith("123:TEST", "777", "55");
    expect(h.msgDeleteMany).toHaveBeenCalledWith({ where: { id: "o1", storeId: "s1", direction: "OUTBOUND" } });
  });

  it("when Telegram refuses the delete, its own words are shown and the row stays", async () => {
    h.msgFind.mockResolvedValueOnce({ id: "m0" }).mockResolvedValueOnce({ id: "o1", direction: "OUTBOUND", externalMessageId: "777:55" });
    h.del.mockResolvedValue({ ok: false, status: 400, code: 400, description: "Bad Request: message can't be deleted" });
    const r = await deleteOwnMessageAction("777", "o1");
    expect(r).toEqual({ ok: false, error: iw.errors.deleteRefused("400 Bad Request: message can't be deleted") });
    expect(h.msgDeleteMany).not.toHaveBeenCalled();
  });

  it("typing goes to a known chat only", async () => {
    expect(await sendTypingAction("777")).toEqual({ ok: true });
    expect(h.typing).toHaveBeenCalledWith("123:TEST", "777", "typing");
    h.msgFind.mockResolvedValue(null);
    expect(await sendTypingAction("888")).toEqual({ ok: false });
  });

  it("the list shows unread, chips, bot state and the order of this chat only", async () => {
    // newest first: chat 1 has two buyer messages after our last answer; chat 2 was answered last
    h.msgFindMany.mockResolvedValue([
      row("a3", "1", "INBOUND", "price?", 30),
      row("a2", "1", "INBOUND", "hi", 25),
      row("a1", "1", "OUTBOUND", "hello", 20),
      row("b2", "2", "OUTBOUND", "sent", 15),
      row("b1", "2", "INBOUND", "order", 10),
    ]);
    h.contactFindMany.mockResolvedValue([{ chatId: "1", name: "Ava", handle: "ava", blockedBot: true, ownerBlocked: true }]);
    h.pauseFindMany.mockResolvedValue([{ threadKey: "2", until: at(45) }, { threadKey: "1", until: null }]);
    // chat 2's order is sourced from its own row; an order sourced elsewhere is not matched
    h.orderFindMany.mockResolvedValue([{ id: "o9", sourceMessageId: "b1" }]);
    const list = await loadTelegramThreads("s1");
    const one = list.find((t) => t.chatId === "1")!;
    const two = list.find((t) => t.chatId === "2")!;
    expect(one).toMatchObject({ unread: 2, name: "Ava", handle: "ava", blockedBot: true, ownerBlocked: true, botState: "off", restUntil: null, orderId: null });
    expect(two).toMatchObject({ unread: 0, botState: "resting", restUntil: at(45).toISOString(), orderId: "o9" });
    expect(h.orderFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId: "s1", sourceMessageId: { in: ["a3", "a2", "a1", "b2", "b1"] } } }));
  });

  it("search runs on the server over words, names and handles and keeps only those chats", async () => {
    h.msgFindMany
      .mockResolvedValueOnce([{ authorId: "1" }])
      .mockResolvedValueOnce([row("a1", "1", "INBOUND", "price?", 5)]);
    h.contactFindMany.mockResolvedValueOnce([{ chatId: "2" }]).mockResolvedValue([]);
    const list = await loadTelegramThreads("s1", { search: "  @ava " });
    expect(list.map((t) => t.chatId)).toEqual(["1"]);
    const second = h.msgFindMany.mock.calls[1][0];
    expect(second.where.authorId).toEqual({ in: ["1", "2"] });
    expect(h.contactFindMany.mock.calls[0][0].where.OR[1]).toEqual({ handle: { contains: "ava", mode: "insensitive" } });
    // a search that matches nothing reads no rows
    h.msgFindMany.mockReset();
    h.msgFindMany.mockResolvedValueOnce([]);
    h.contactFindMany.mockReset();
    h.contactFindMany.mockResolvedValue([]);
    expect(await loadTelegramThreads("s1", { search: "zzz" })).toEqual([]);
    expect(h.msgFindMany).toHaveBeenCalledTimes(1);
  });

  it("a line we sent is marked own; a buyer's line is not", async () => {
    h.msgFindMany.mockResolvedValue([row("o1", "777", "OUTBOUND", "mine", 20), row("b1", "777", "INBOUND", "theirs", 10)]);
    const lines = await loadTelegramThread("s1", "777");
    expect(lines.map((l) => [l.id, l.own ?? false])).toEqual([["b1", false], ["o1", true]]);
  });
});
