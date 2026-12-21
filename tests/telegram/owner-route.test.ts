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
  consume: vi.fn(),
  unlink: vi.fn(),
  gateThrows: false,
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
vi.mock("@/lib/telegram/owner-link", () => ({
  consumeOwnerLink: (...a: unknown[]) => {
    if (h.gateThrows) throw new Error("gate down");
    return h.consume(...a);
  },
  unlinkOwner: h.unlink,
}));
vi.mock("@/lib/telegram/owner-util", async () => {
  const actual = await vi.importActual<typeof import("@/lib/telegram/owner-util")>("@/lib/telegram/owner-util");
  return { ...actual, ownerLangOf: async () => "en", claimOnce: async () => true };
});
vi.mock("@/lib/telegram/account", async () => {
  const actual = await vi.importActual<typeof import("@/lib/telegram/account")>("@/lib/telegram/account");
  return { ...actual, tgTokenFor: h.tokenFor };
});

import { POST } from "@/app/api/webhooks/telegram/[botId]/route";

const SECRET = "s3cret_value";
const HASH = createHash("sha256").update(SECRET).digest("hex");
const STORE = {
  id: "s1", tenantId: "t1", tgBotId: "123456", tgWebhookSecretHash: HASH, automationEnabled: true,
  name: "Nawa", videoLang: null, tgWelcome: null, aiNotice: false, tenant: { region: "iraq" }, tgOwnerChatId: "555",
};

async function call(body: unknown) {
  const req = new Request("https://gituas.com/api/webhooks/telegram/123456", {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
    body: JSON.stringify(body),
  });
  const res = await POST(req, { params: Promise.resolve({ botId: "123456" }) });
  await Promise.all(h.pending.splice(0));
  return res;
}
const update = (text: string, chatId = 555) => ({
  update_id: 1,
  message: { message_id: 7, date: 1, chat: { id: chatId, type: "private" }, from: { id: chatId, first_name: "Ava" }, text },
});
const sentTexts = () => h.send.mock.calls.map((c) => (c[2] as { text: string }).text);

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.stubEnv("TELEGRAM_OWNER_ALERTS", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const f of [h.store.findUnique, h.conversationMessage.create, h.processMessage, h.tokenFor, h.answer, h.telegramContact.upsert, h.telegramStart.create, h.threadPause.count, h.product.findFirst, h.send, h.consume, h.unlink]) f.mockReset();
  h.gateThrows = false;
  h.store.findUnique.mockResolvedValue(STORE);
  h.conversationMessage.create.mockResolvedValue({ id: "m1" });
  h.processMessage.mockResolvedValue(undefined);
  h.tokenFor.mockResolvedValue("123456:TEST");
  h.answer.mockResolvedValue({ ok: true });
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

describe("telegram webhook route: owner chat gate", () => {
  it("flag unset: an update from the stored owner chat is processed exactly as before", async () => {
    await call(update("hello"));
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(1);
    expect(h.processMessage).toHaveBeenCalledTimes(1);
    expect(h.consume).not.toHaveBeenCalled();
  });

  it("flag on: /start own_<code> links, replies, and stores nothing", async () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    h.consume.mockResolvedValue({ status: "linked", previousChatId: null, botUsername: "shop_bot" });
    const res = await call(update("/start own_" + "a".repeat(32), 777));
    expect(await res.json()).toEqual({ received: true });
    expect(h.consume).toHaveBeenCalledWith("s1", "a".repeat(32), "777");
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.telegramContact.upsert).not.toHaveBeenCalled();
    expect(h.telegramStart.create).not.toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
    expect(sentTexts()).toHaveLength(1);
  });

  it("flag on: a wrong code is answered politely and stored nowhere", async () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    h.consume.mockResolvedValue({ status: "invalid" });
    await call(update("/start own_nope", 777));
    expect(h.telegramStart.create).not.toHaveBeenCalled();
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(sentTexts()[0]).toMatch(/wrong or has expired/);
  });

  it("flag on: a message from the owner chat is not ingested, not processed", async () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    await call(update("is this open?"));
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.telegramContact.upsert).not.toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("flag on: a buyer from another chat goes the normal way", async () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    await call(update("price?", 999));
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(1);
    expect(h.processMessage).toHaveBeenCalledTimes(1);
  });

  it("flag on and the gate throws: the buyer path still runs", async () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    h.gateThrows = true;
    await call(update("/start own_" + "a".repeat(32), 999));
    expect(h.conversationMessage.create).toHaveBeenCalledTimes(1);
  });

  it("Telegram flag off wins: 404 even with the alerts flag on", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "0");
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    expect((await call(update("hi"))).status).toBe(404);
  });
});
