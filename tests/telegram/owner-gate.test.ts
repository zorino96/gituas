import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  consume: vi.fn(),
  unlink: vi.fn(),
  send: vi.fn(),
  token: vi.fn(),
  answer: vi.fn(),
  claim: vi.fn(),
  db: { store: { update: vi.fn() }, conversationMessage: { create: vi.fn() }, telegramContact: { upsert: vi.fn() }, outboxJob: { create: vi.fn() } },
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/lib/telegram/owner-link", () => ({ consumeOwnerLink: h.consume, unlinkOwner: h.unlink }));
vi.mock("@/lib/telegram/send", () => ({ sendTgMessage: h.send }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/telegram/api", () => ({ answerCallbackQuery: h.answer }));
vi.mock("@/lib/telegram/owner-util", async () => {
  const actual = await vi.importActual<typeof import("@/lib/telegram/owner-util")>("@/lib/telegram/owner-util");
  return { ...actual, ownerLangOf: async () => "en", claimOnce: h.claim };
});

import { handleOwnerChat } from "@/lib/telegram/owner-gate";
import type { TgDmEvent } from "@/lib/telegram/parse";

const store = { id: "s1", tenantId: "t1", tgBotId: "42", tgOwnerChatId: "555" };
const ev = (o: Partial<TgDmEvent>): TgDmEvent => ({
  kind: "dm", updateId: 1, chatId: "555", messageId: "555:1", senderName: "Ava", handle: null, lang: "en", text: "hi",
  payload: null, audioRef: null, media: null, callbackQueryId: null, startParam: null, ...o,
});
const sentTexts = () => h.send.mock.calls.map((c) => (c[2] as { text: string }).text);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_OWNER_ALERTS = "1";
  h.token.mockResolvedValue("tok");
  h.send.mockResolvedValue({ ok: true });
  h.claim.mockResolvedValue(true);
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_OWNER_ALERTS;
});

describe("handleOwnerChat", () => {
  it("flag off: false and nothing is touched", async () => {
    delete process.env.TELEGRAM_OWNER_ALERTS;
    expect(await handleOwnerChat(store, ev({ startParam: "own_abc" }))).toBe(false);
    expect(await handleOwnerChat(store, ev({}))).toBe(false);
    expect(h.consume).not.toHaveBeenCalled();
    expect(h.token).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("a valid code: handled, 'linked' sent to that chat", async () => {
    h.consume.mockResolvedValue({ status: "linked", previousChatId: null, botUsername: "shop_bot" });
    expect(await handleOwnerChat({ ...store, tgOwnerChatId: null }, ev({ startParam: "own_" + "a".repeat(32), chatId: "777" }))).toBe(true);
    expect(h.consume).toHaveBeenCalledWith("s1", "a".repeat(32), "777");
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send.mock.calls[0][1]).toBe("777");
    expect(sentTexts()[0]).toContain("shop_bot");
  });

  it("a replaced chat gets the moved line", async () => {
    h.consume.mockResolvedValue({ status: "linked", previousChatId: "old", botUsername: "shop_bot" });
    await handleOwnerChat(store, ev({ startParam: "own_" + "a".repeat(32), chatId: "777" }));
    expect(h.send.mock.calls.map((c) => c[1])).toEqual(["777", "old"]);
  });

  it("wrong or expired code: handled with a polite line and nothing linked", async () => {
    for (const status of ["invalid", "expired", "no_code"]) {
      h.send.mockClear();
      h.consume.mockResolvedValue({ status });
      expect(await handleOwnerChat({ ...store, tgOwnerChatId: null }, ev({ startParam: "own_zzz", chatId: "777" }))).toBe(true);
      expect(sentTexts()).toHaveLength(1);
      expect(sentTexts()[0]).toMatch(/wrong or has expired/);
    }
    expect(h.db.store.update).not.toHaveBeenCalled();
  });

  it("the owner chat is never a buyer: plain text is handled and creates nothing", async () => {
    expect(await handleOwnerChat(store, ev({ text: "do you have shoes?" }))).toBe(true);
    expect(h.db.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.db.telegramContact.upsert).not.toHaveBeenCalled();
    expect(h.db.outboxJob.create).not.toHaveBeenCalled();
    expect(sentTexts()).toHaveLength(1);
  });

  it("the help line is sent once per window", async () => {
    h.claim.mockResolvedValue(false);
    expect(await handleOwnerChat(store, ev({ text: "hello again" }))).toBe(true);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("/stop and /stop@bot unlink", async () => {
    for (const text of ["/stop", "/stop@shop_bot"]) {
      h.unlink.mockClear();
      expect(await handleOwnerChat(store, ev({ text }))).toBe(true);
      expect(h.unlink).toHaveBeenCalledWith("s1", "555");
    }
    expect(sentTexts().at(-1)).toMatch(/off/i);
  });

  it("a button tap in the owner chat is answered and ends there", async () => {
    expect(await handleOwnerChat(store, ev({ callbackQueryId: "cb1", text: "x" }))).toBe(true);
    expect(h.answer).toHaveBeenCalledWith("tok", "cb1");
    expect(h.send).not.toHaveBeenCalled();
  });

  it("any other chat is a buyer: false, no call at all", async () => {
    expect(await handleOwnerChat(store, ev({ chatId: "999", text: "price?" }))).toBe(false);
    expect(await handleOwnerChat({ ...store, tgOwnerChatId: null }, ev({ text: "price?" }))).toBe(false);
    expect(h.consume).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.unlink).not.toHaveBeenCalled();
  });
});
