import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findUnique: vi.fn() },
  conversationMessage: { create: vi.fn() },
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
vi.mock("@/lib/telegram/account", async () => {
  const actual = await vi.importActual<typeof import("@/lib/telegram/account")>("@/lib/telegram/account");
  return { ...actual, tgTokenFor: h.tokenFor };
});

import { GET, POST } from "@/app/api/webhooks/telegram/[botId]/route";

const SECRET = "s3cret_value";
const HASH = createHash("sha256").update(SECRET).digest("hex");
const STORE = { id: "s1", tenantId: "t1", tgBotId: "123456", tgWebhookSecretHash: HASH, automationEnabled: true };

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
  for (const f of [h.store.findUnique, h.conversationMessage.create, h.processMessage, h.transcribe, h.storeMedia, h.tokenFor, h.answer, h.opsLog]) f.mockReset();
  h.order.length = 0;
  h.store.findUnique.mockResolvedValue(STORE);
  h.conversationMessage.create.mockResolvedValue({ id: "m1" });
  h.processMessage.mockImplementation(async () => void h.order.push("process"));
  h.transcribe.mockImplementation(async () => void h.order.push("transcribe"));
  h.tokenFor.mockResolvedValue("123456:TEST");
  h.answer.mockResolvedValue({ ok: true, result: true });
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
