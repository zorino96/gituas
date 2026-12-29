import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findUnique: vi.fn() },
  conversationMessage: { create: vi.fn(), updateMany: vi.fn() },
  product: { findFirst: vi.fn() },
  telegramContact: { upsert: vi.fn() },
  telegramStart: { create: vi.fn() },
  threadPause: { count: vi.fn() },
  recordMember: vi.fn(),
  send: vi.fn(),
  processMessage: vi.fn(),
  transcribe: vi.fn(),
  storeMedia: vi.fn(),
  tokenFor: vi.fn(),
  answer: vi.fn(),
  opsLog: vi.fn(),
  order: [] as string[],
  pending: [] as Promise<unknown>[],
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => void h.pending.push(fn()) }));
vi.mock("@/lib/shop/pipeline", () => ({ processMessage: h.processMessage }));
vi.mock("@/lib/shop/voice-note", () => ({ transcribeVoiceNote: h.transcribe }));
vi.mock("@/lib/ops-log", () => ({ opsLog: h.opsLog }));
vi.mock("@/lib/telegram/media", () => ({ storeTgMedia: h.storeMedia }));
vi.mock("@/lib/telegram/api", () => ({ answerCallbackQuery: h.answer }));
vi.mock("@/lib/telegram/channels", () => ({ recordMyChatMember: h.recordMember }));
vi.mock("@/lib/telegram/send", () => ({ sendTgMessage: h.send }));
vi.mock("@/lib/telegram/account", async () => {
  const actual = await vi.importActual<typeof import("@/lib/telegram/account")>("@/lib/telegram/account");
  return { ...actual, tgTokenFor: h.tokenFor };
});

import { GET, POST } from "@/app/api/webhooks/telegram/[botId]/route";
import { buildDefaults } from "@/lib/telegram/profile";

const SECRET = "s3cret_value";
const HASH = createHash("sha256").update(SECRET).digest("hex");
const STORE = {
  id: "s1", tenantId: "t1", tgBotId: "123456", tgWebhookSecretHash: HASH, automationEnabled: true,
  name: "Nawa", videoLang: null, tgWelcome: null, aiNotice: false, tenant: { region: "iraq" },
};

async function call(body: unknown, opts: { secret?: string | null; botId?: string; raw?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.secret !== null) headers["x-telegram-bot-api-secret-token"] = opts.secret ?? SECRET;
  const req = new Request("https://gituas.com/api/webhooks/telegram/123456", {
    method: "POST",
    headers,
    body: opts.raw ?? JSON.stringify(body),
  });
  const res = await POST(req, { params: Promise.resolve({ botId: opts.botId ?? "123456" }) });
  await Promise.all(h.pending.splice(0)); // the work scheduled with after()
  return res;
}

const textUpdate = (text = "salam", chatType = "private") => ({
  update_id: 1,
  message: { message_id: 7, date: 1, chat: { id: 555, type: chatType }, from: { id: 555, first_name: "Ava", username: "ava" }, text },
});

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const f of [
    h.store.findUnique, h.conversationMessage.create, h.conversationMessage.updateMany, h.processMessage, h.transcribe, h.storeMedia, h.tokenFor,
    h.answer, h.opsLog, h.product.findFirst, h.telegramContact.upsert, h.telegramStart.create, h.threadPause.count, h.recordMember, h.send,
  ]) f.mockReset();
  h.order.length = 0;
  h.store.findUnique.mockResolvedValue(STORE);
  h.conversationMessage.create.mockResolvedValue({ id: "m1" });
  h.processMessage.mockImplementation(async () => void h.order.push("process"));
  h.transcribe.mockImplementation(async () => void h.order.push("transcribe"));
  h.tokenFor.mockResolvedValue("123456:TEST");
  h.answer.mockResolvedValue({ ok: true, result: true });
  h.telegramContact.upsert.mockResolvedValue({ ownerBlocked: false });
  h.telegramStart.create.mockResolvedValue({});
  h.threadPause.count.mockResolvedValue(0);
  h.product.findFirst.mockResolvedValue(null);
  h.send.mockResolvedValue({ ok: true, id: "1", recipientId: "555" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("telegram webhook route", () => {
  it("GET is 404", () => {
    expect(GET().status).toBe(404);
  });

  it("flag off: 404 and no db call", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "0");
    const res = await call(textUpdate());
    expect(res.status).toBe(404);
    expect(h.store.findUnique).not.toHaveBeenCalled();
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });

  it("bad bot id shape and unknown bot: 404", async () => {
    expect((await call(textUpdate(), { botId: "abc" })).status).toBe(404);
    expect(h.store.findUnique).not.toHaveBeenCalled();
    h.store.findUnique.mockResolvedValue(null);
    expect((await call(textUpdate())).status).toBe(404);
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });

  it("wrong or missing secret: 401, logged, nothing stored", async () => {
    expect((await call(textUpdate(), { secret: "nope" })).status).toBe(401);
    expect((await call(textUpdate(), { secret: null })).status).toBe(401);
    expect(h.opsLog).toHaveBeenCalledWith("webhook_bad_signature", expect.any(String), { source: "telegram" });
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("valid text: stored with the exact mapping and processed once", async () => {
    const res = await call(textUpdate("salam"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(1);
    expect(h.conversationMessage.create.mock.calls[0][0].data).toEqual({
      storeId: "s1",
      platform: "TELEGRAM",
      channelType: "DM",
      direction: "INBOUND",
      status: "RECEIVED",
      content: "salam",
      audioUrl: null,
      externalMessageId: "555:7",
      externalThreadId: "555",
      authorId: "555",
      authorHandle: "@ava",
      authorName: "Ava",
    });
    expect(h.processMessage).toHaveBeenCalledTimes(1);
    expect(h.processMessage).toHaveBeenCalledWith("m1", { delay: false, payload: null });
  });

  it("duplicate (P2002): 200 and not processed", async () => {
    h.conversationMessage.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    const res = await call(textUpdate());
    expect(res.status).toBe(200);
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("other db errors still answer 200 and never leak", async () => {
    h.conversationMessage.create.mockRejectedValue(new Error("db down"));
    const res = await call(textUpdate());
    expect(res.status).toBe(200);
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("voice: transcribed before processing", async () => {
    const res = await call({ update_id: 2, message: { message_id: 8, date: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Ava" }, voice: { file_id: "FILE1", duration: 3 } } });
    expect(res.status).toBe(200);
    expect(h.conversationMessage.create.mock.calls[0][0].data.audioUrl).toBe("tg-file:FILE1");
    expect(h.transcribe).toHaveBeenCalledWith("m1", "s1", { kind: "tg", fileId: "FILE1" });
    expect(h.order).toEqual(["transcribe", "process"]);
  });

  it("photo: copied to storage and processed", async () => {
    await call({ update_id: 3, message: { message_id: 9, date: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Ava" }, photo: [{ file_id: "P1", file_unique_id: "u", width: 10, height: 10, file_size: 100 }] } });
    expect(h.storeMedia).toHaveBeenCalledWith("m1", "s1", expect.objectContaining({ type: "image", fileId: "P1" }));
    expect(h.processMessage).toHaveBeenCalledTimes(1);
  });

  it("callback_query: payload forwarded and the tap answered", async () => {
    const res = await call({
      update_id: 4,
      callback_query: { id: "cq1", from: { id: 555, first_name: "Ava" }, data: "gt:price:ckb", message: { message_id: 3, date: 1, chat: { id: 555, type: "private" } } },
    });
    expect(res.status).toBe(200);
    expect(h.answer).toHaveBeenCalledWith("123456:TEST", "cq1");
    expect(h.processMessage).toHaveBeenCalledWith("m1", { delay: false, payload: "gt:price:ckb" });
  });

  it("group chat: nothing stored", async () => {
    const res = await call(textUpdate("hi", "group"));
    expect(res.status).toBe(200);
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("automation off: every message is kept for the inbox, nothing processed or transcribed", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, automationEnabled: false });
    await call(textUpdate());
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(1);
    await call({ update_id: 2, message: { message_id: 8, date: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Ava" }, voice: { file_id: "FILE1", duration: 3 } } });
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(2);
    expect(h.processMessage).not.toHaveBeenCalled();
    expect(h.transcribe).not.toHaveBeenCalled();
  });

  it("junk body: 200", async () => {
    expect((await call(null, { raw: "{not json" })).status).toBe(200);
    expect((await call([1, 2, 3])).status).toBe(200);
    expect((await call({ update_id: 5, edited_message: {} })).status).toBe(200);
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });
});

const startUpdate = (text = "/start", id = 7) => ({
  update_id: 1,
  message: { message_id: id, date: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Ava", username: "ava", language_code: "en" }, text },
});
const memberUpdate = (chat: object, status: string, extra: object = {}) => ({
  update_id: 20, my_chat_member: { chat, from: { id: 555, first_name: "Ava" }, new_chat_member: { status, ...extra } },
});

describe("telegram webhook route: channels, edits, contacts, start", () => {
  it("bot made admin of a channel: handed to the channel library, nothing stored as a message", async () => {
    const update = memberUpdate({ id: -1001, type: "channel", title: "News" }, "administrator", { can_post_messages: true });
    const res = await call(update);
    expect(res.status).toBe(200);
    expect(h.recordMember).toHaveBeenCalledWith("s1", "t1", update);
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("private chat kicked: the contact is marked blocked; member: unblocked", async () => {
    await call(memberUpdate({ id: 555, type: "private" }, "kicked"));
    expect(h.telegramContact.upsert.mock.calls[0][0]).toMatchObject({ where: { storeId_chatId: { storeId: "s1", chatId: "555" } }, update: { blockedBot: true } });
    await call(memberUpdate({ id: 555, type: "private" }, "member"));
    expect(h.telegramContact.upsert.mock.calls[1][0]).toMatchObject({ update: { blockedBot: false } });
    expect(h.recordMember).not.toHaveBeenCalled();
  });

  it("a failing member update still answers 200", async () => {
    h.recordMember.mockRejectedValue(new Error("db down"));
    expect((await call(memberUpdate({ id: -1001, type: "channel" }, "kicked"))).status).toBe(200);
  });

  it("edit: only an unanswered received message changes", async () => {
    const res = await call({ update_id: 30, edited_message: { message_id: 7, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Ava" }, text: "fixed" } });
    expect(res.status).toBe(200);
    expect(h.conversationMessage.updateMany).toHaveBeenCalledWith({
      where: { storeId: "s1", platform: "TELEGRAM", externalMessageId: "555:7", direction: "INBOUND", status: "RECEIVED", outcome: null, outcomeReason: null },
      data: { content: "fixed" },
    });
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("a message upserts the contact and clears the blocked mark", async () => {
    await call(textUpdate("salam"));
    const arg = h.telegramContact.upsert.mock.calls[0][0];
    expect(arg.create).toMatchObject({ storeId: "s1", chatId: "555", name: "Ava", handle: "@ava" });
    expect(arg.update).toMatchObject({ blockedBot: false, name: "Ava" });
    expect(h.telegramStart.create).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("a failing contact write never stops the message", async () => {
    h.telegramContact.upsert.mockRejectedValue(new Error("no table"));
    await call(textUpdate("salam"));
    expect(h.processMessage).toHaveBeenCalledTimes(1);
  });

  it("/start with a product of this store: start row, binding, no welcome", async () => {
    h.product.findFirst.mockResolvedValue({ id: "prod1" });
    await call(startUpdate("/start p_prod1"));
    expect(h.product.findFirst).toHaveBeenCalledWith({ where: { id: "prod1", storeId: "s1", active: true }, select: { id: true } });
    expect(h.conversationMessage.create.mock.calls[0][0].data.boundProductId).toBe("prod1");
    expect(h.telegramStart.create).toHaveBeenCalledWith({ data: { storeId: "s1", chatId: "555", payload: "p_prod1" } });
    expect(h.send).not.toHaveBeenCalled();
    expect(h.processMessage).toHaveBeenCalledTimes(1);
  });

  it("/start with another store's product: start row, no binding, plain welcome", async () => {
    h.product.findFirst.mockResolvedValue(null);
    await call(startUpdate("/start p_other"));
    expect(h.conversationMessage.create.mock.calls[0][0].data).not.toHaveProperty("boundProductId");
    expect(h.telegramStart.create).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it("bare /start: the standard welcome in the buyer's language, sent once; a redelivery sends nothing", async () => {
    await call(startUpdate());
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledWith("123456:TEST", "555", { text: expect.stringContaining("Welcome to Nawa") });
    expect(h.telegramStart.create).not.toHaveBeenCalled();
    h.conversationMessage.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    await call(startUpdate());
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it("the owner's own welcome text wins", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, tgWelcome: "  Hello from us  " });
    await call(startUpdate());
    expect(h.send).toHaveBeenCalledWith("123456:TEST", "555", { text: "Hello from us" });
  });

  it("a workspace outside Iraq puts the AI notice line first", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, tenant: { region: "outside" } });
    await call(startUpdate());
    const text = h.send.mock.calls[0][2].text as string;
    expect(text.startsWith("This is an automatic AI reply from the shop.")).toBe(true);
    expect(text).toContain("Welcome to Nawa");
  });

  it("outside Iraq a Spanish or Portuguese phone gets the greeting in its language, any other language reads English", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, tenant: { region: "outside" } });
    const hello = async (language_code: string | undefined, id: number) => {
      const u = startUpdate("/start", id);
      (u.message.from as { language_code?: string }).language_code = language_code;
      h.send.mockClear();
      await call(u);
      return h.send.mock.calls[0][2].text as string;
    };
    const es = await hello("es-419", 11);
    expect(es).toContain("Te damos la bienvenida a Nawa.");
    expect(es).not.toContain("undefined");
    const pt = await hello("pt-br", 12);
    expect(pt).toContain("Boas-vindas! Aqui é Nawa.");
    expect(pt).not.toContain("undefined");
    for (const [code, id] of [["fr", 13], [undefined, 14]] as const) expect(await hello(code, id)).toContain("Welcome to Nawa");
  });

  it("in Iraq a Spanish phone gets what it always got", async () => {
    const u = startUpdate();
    (u.message.from as { language_code?: string }).language_code = "es";
    await call(u);
    expect(h.send.mock.calls[0][2].text).toBe(buildDefaults({ name: "Nawa" }, "ckb").welcome);
  });

  it("an owner who switched the notice on gets it too; one who did not does not", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, aiNotice: true });
    await call(startUpdate());
    expect(h.send.mock.calls[0][2].text).toContain("automatic AI reply");
    h.send.mockClear();
    h.store.findUnique.mockResolvedValue(STORE);
    await call(startUpdate("/start", 8));
    expect(h.send.mock.calls[0][2].text).not.toContain("automatic AI reply");
  });

  it("no welcome where only the owner's rules answer (Store.rulesOnly)", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, rulesOnly: true });
    await call(startUpdate());
    expect(h.send).not.toHaveBeenCalled();
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(1);
  });

  it("silent when the bot is off, the chat rests, or the owner muted it; the row is still kept", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, automationEnabled: false });
    await call(startUpdate());
    h.store.findUnique.mockResolvedValue(STORE);
    h.threadPause.count.mockResolvedValue(1);
    await call(startUpdate("/start", 8));
    h.threadPause.count.mockResolvedValue(0);
    h.telegramContact.upsert.mockResolvedValue({ ownerBlocked: true });
    await call(startUpdate("/start", 9));
    expect(h.send).not.toHaveBeenCalled();
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(3);
  });

  it("a failed welcome never stops the processing", async () => {
    h.send.mockRejectedValue(new Error("network"));
    await call(startUpdate());
    expect(h.processMessage).toHaveBeenCalledTimes(1);
  });

  it("a button tap whose label is /start gets no welcome", async () => {
    await call({ update_id: 4, callback_query: { id: "cq9", from: { id: 555, first_name: "Ava" }, data: "gt:x", message: { message_id: 3, chat: { id: 555, type: "private" }, reply_markup: { inline_keyboard: [[{ text: "/start", callback_data: "gt:x" }]] } } } });
    expect(h.send).not.toHaveBeenCalled();
  });
});
