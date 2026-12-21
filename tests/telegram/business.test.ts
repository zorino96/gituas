import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  conversationMessage: { create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn() },
  telegramBusinessConnection: { upsert: vi.fn(), findUnique: vi.fn() },
  pauseThread: vi.fn(),
  processMessage: vi.fn(),
  transcribe: vi.fn(),
  storeMedia: vi.fn(),
  pending: [] as Promise<unknown>[],
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => void h.pending.push(fn()) }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pauseThread }));
vi.mock("@/lib/shop/pipeline", () => ({ processMessage: h.processMessage }));
vi.mock("@/lib/shop/voice-note", () => ({ transcribeVoiceNote: h.transcribe }));
vi.mock("@/lib/telegram/media", () => ({ storeTgMedia: h.storeMedia }));

import { handleBusinessUpdate, isBusinessUpdate } from "@/lib/telegram/business";
import { businessThreadId, isBusinessThread, parseBusinessThread, sendBusinessThread } from "@/lib/telegram/business-send";
import { sendDm } from "@/lib/shop/meta-client";

const STORE = { id: "s1", tenantId: "t1", automationEnabled: true };
const CONN = { storeId: "s1", connectionId: "bc1", userChatId: "900", canReply: true, isEnabled: true };
const THREAD = "bc1|555";

const msg = (from: number, text: string, extra: Record<string, unknown> = {}) => ({
  update_id: 1,
  business_message: { message_id: 7, date: 1, business_connection_id: "bc1", chat: { id: 555, type: "private" }, from: { id: from, first_name: "Ava" }, text, ...extra },
});

async function run(update: unknown) {
  await handleBusinessUpdate(STORE, update);
  await Promise.all(h.pending.splice(0));
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_BUSINESS = "1";
  delete process.env.TELEGRAM_TENANTS;
  h.telegramBusinessConnection.findUnique.mockResolvedValue(CONN);
  h.conversationMessage.create.mockResolvedValue({ id: "m1" });
  h.processMessage.mockResolvedValue(undefined);
  h.transcribe.mockResolvedValue(undefined);
  h.storeMedia.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_BUSINESS;
});

describe("business updates", () => {
  it("recognises the four kinds only", () => {
    expect(isBusinessUpdate({ business_connection: { id: "x" } })).toBe(true);
    expect(isBusinessUpdate({ deleted_business_messages: {} })).toBe(true);
    expect(isBusinessUpdate({ message: {} })).toBe(false);
    expect(isBusinessUpdate(null)).toBe(false);
  });

  it("stores a connection with its rights", async () => {
    await run({ update_id: 1, business_connection: { id: "bc1", user: { id: 900 }, user_chat_id: 900, date: 1, rights: { can_reply: true }, is_enabled: true } });
    const arg = h.telegramBusinessConnection.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ connectionId: "bc1" });
    expect(arg.create).toMatchObject({ storeId: "s1", userChatId: "900", canReply: true, isEnabled: true });
  });

  it("a buyer message becomes an inbound row on the business thread and goes to the pipeline", async () => {
    await run(msg(555, "salam"));
    const data = h.conversationMessage.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ platform: "TELEGRAM", direction: "INBOUND", externalThreadId: THREAD, authorId: THREAD, externalMessageId: "bc1|555:7", content: "salam" });
    expect(h.processMessage).toHaveBeenCalledWith("m1", { delay: false });
    expect(h.pauseThread).not.toHaveBeenCalled();
  });

  it("a message the owner typed is outbound and rests the bot in that chat", async () => {
    await run(msg(900, "hello from me"));
    expect(h.conversationMessage.create.mock.calls[0][0].data).toMatchObject({ direction: "OUTBOUND", status: "SENT", authorId: THREAD });
    expect(h.pauseThread).toHaveBeenCalledWith("t1", "TELEGRAM", THREAD);
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("what our own bot sent for the owner does not rest the bot", async () => {
    await run(msg(900, "bot answer", { sender_business_bot: { id: 1, is_bot: true } }));
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.pauseThread).not.toHaveBeenCalled();
  });

  it("a redelivered message is not processed twice", async () => {
    h.conversationMessage.create.mockRejectedValue({ code: "P2002" });
    await run(msg(555, "salam"));
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("keeps the message but does not answer when the bot is off or cannot reply", async () => {
    h.telegramBusinessConnection.findUnique.mockResolvedValue({ ...CONN, canReply: false });
    await run(msg(555, "salam"));
    expect(h.conversationMessage.create).toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
    h.telegramBusinessConnection.findUnique.mockResolvedValue(CONN);
    await handleBusinessUpdate({ ...STORE, automationEnabled: false }, msg(555, "again"));
    await Promise.all(h.pending.splice(0));
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("ignores a connection that belongs to another store", async () => {
    h.telegramBusinessConnection.findUnique.mockResolvedValue({ ...CONN, storeId: "other" });
    await run(msg(555, "salam"));
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });

  it("an edit changes only unanswered inbound rows; a delete drops only unanswered ones", async () => {
    await run({ update_id: 2, edited_business_message: { ...msg(555, "fixed").business_message } });
    const e = h.conversationMessage.updateMany.mock.calls[0][0];
    expect(e.where).toMatchObject({ externalMessageId: "bc1|555:7", direction: "INBOUND", status: "RECEIVED", outcome: null, outcomeReason: null });
    expect(e.data).toEqual({ content: "fixed" });
    await run({ update_id: 3, deleted_business_messages: { business_connection_id: "bc1", chat: { id: 555 }, message_ids: [7, 8] } });
    const d = h.conversationMessage.deleteMany.mock.calls[0][0];
    expect(d.where.externalMessageId).toEqual({ in: ["bc1|555:7", "bc1|555:8"] });
    expect(d.where).toMatchObject({ direction: "INBOUND", status: "RECEIVED", outcome: null });
  });

  it("flag off ignores every business update", async () => {
    delete process.env.TELEGRAM_BUSINESS;
    await run(msg(555, "salam"));
    await run({ update_id: 1, business_connection: { id: "bc1", user_chat_id: 900 } });
    process.env.TELEGRAM_BUSINESS = "1";
    delete process.env.TELEGRAM_ENABLED;
    await run(msg(555, "salam"));
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.telegramBusinessConnection.upsert).not.toHaveBeenCalled();
  });
});

describe("business sending", () => {
  const fetchOk = () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    return f;
  };
  const sentBody = (f: ReturnType<typeof fetchOk>) => JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));

  it("thread ids round-trip and plain chat ids are not business threads", () => {
    expect(businessThreadId("bc1", "555")).toBe(THREAD);
    expect(parseBusinessThread(THREAD)).toEqual({ connectionId: "bc1", chatId: "555" });
    expect(isBusinessThread("555")).toBe(false);
    expect(parseBusinessThread("bc1|abc")).toBeNull();
  });

  it("the reply carries the connection id and the thread id stays on the job", async () => {
    const f = fetchOk();
    h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 60_000) });
    const r = await sendBusinessThread("123:TEST", THREAD, { text: "price 5000", quick_replies: [{ content_type: "text", title: "Order", payload: "gt:order" }] } as never);
    expect(r).toEqual({ ok: true, id: "99", recipientId: THREAD });
    const body = sentBody(f);
    expect(body).toMatchObject({ business_connection_id: "bc1", chat_id: "555", text: "price 5000" });
    expect(body.reply_markup.inline_keyboard[0][0]).toEqual({ text: "Order", callback_data: "gt:order" });
  });

  it("refuses after 24 hours, without a reply right, or when the connection is off: nothing is sent", async () => {
    const f = fetchOk();
    h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 25 * 3600_000) });
    expect(await sendBusinessThread("123:TEST", THREAD, { text: "x" })).toMatchObject({ ok: false, failure: "window" });
    h.telegramBusinessConnection.findUnique.mockResolvedValue({ ...CONN, canReply: false });
    expect(await sendBusinessThread("123:TEST", THREAD, { text: "x" })).toMatchObject({ ok: false, failure: "gone" });
    h.telegramBusinessConnection.findUnique.mockResolvedValue({ ...CONN, isEnabled: false });
    expect(await sendBusinessThread("123:TEST", THREAD, { text: "x" })).toMatchObject({ ok: false, failure: "gone" });
    expect(f).not.toHaveBeenCalled();
  });

  it("with the flag off a business thread is never sent", async () => {
    delete process.env.TELEGRAM_BUSINESS;
    const f = fetchOk();
    expect(await sendBusinessThread("123:TEST", THREAD, { text: "x" })).toMatchObject({ ok: false });
    expect(f).not.toHaveBeenCalled();
  });

  it("sendDm picks the business path only for a thread id; a plain chat id still goes to sendMessage without a connection", async () => {
    const f = fetchOk();
    h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date() });
    await sendDm({ platform: "TELEGRAM", accountId: "123", token: "123:TEST" }, "555", { text: "hi" });
    expect(sentBody(f).business_connection_id).toBeUndefined();
    f.mockClear();
    await sendDm({ platform: "TELEGRAM", accountId: "123", token: "123:TEST" }, THREAD, { text: "hi" });
    expect(sentBody(f).business_connection_id).toBe("bc1");
  });
});
