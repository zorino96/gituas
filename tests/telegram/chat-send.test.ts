import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Telegram messaging tools of the owner chat (TP27): contract, flag off, every tool, a blocked buyer, over-length, the guard on the To line.
const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), findUnique: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), create: vi.fn() },
  telegramContact: { findFirst: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
  threadPause: { findFirst: vi.fn(), findUnique: vi.fn() },
  mcpMedia: { findFirst: vi.fn() },
  auditLog: { create: vi.fn() },
  tgTokenFor: vi.fn(),
  sendTgOwnerText: vi.fn(),
  sendOwnerButtons: vi.fn(),
  sendOwnerMedia: vi.fn(),
  sendOwnerLocation: vi.fn(),
  setReaction: vi.fn(),
  sendChatAction: vi.fn(),
  pauseThread: vi.fn(),
  resumeThread: vi.fn(),
  answerMissed: vi.fn(),
  setTelegramOrderNotices: vi.fn(),
  speak: vi.fn(),
  chargeAllowance: vi.fn(),
  refundAllowance: vi.fn(),
  put: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.tgTokenFor }));
vi.mock("@/lib/telegram/send", () => ({ sendTgOwnerText: h.sendTgOwnerText }));
vi.mock("@/lib/telegram/owner-send", () => ({ sendOwnerButtons: h.sendOwnerButtons, sendOwnerMedia: h.sendOwnerMedia, sendOwnerLocation: h.sendOwnerLocation }));
vi.mock("@/lib/telegram/api-more", async (orig) => ({ ...(await orig<typeof import("@/lib/telegram/api-more")>()), setReaction: h.setReaction }));
vi.mock("@/lib/telegram/api", async (orig) => ({ ...(await orig<typeof import("@/lib/telegram/api")>()), sendChatAction: h.sendChatAction }));
vi.mock("@/lib/shop/pause", async (orig) => ({ ...(await orig<typeof import("@/lib/shop/pause")>()), pauseThread: h.pauseThread, resumeThread: h.resumeThread }));
vi.mock("@/lib/shop/missed", () => ({ answerMissed: h.answerMissed }));
vi.mock("@/lib/telegram/order-notice", () => ({ setTelegramOrderNotices: h.setTelegramOrderNotices }));
vi.mock("@/lib/voice/tts", async (orig) => ({ ...(await orig<typeof import("@/lib/voice/tts")>()), speak: h.speak }));
vi.mock("@/lib/ai/render-spend", () => ({ chargeAllowance: h.chargeAllowance, refundAllowance: h.refundAllowance }));
vi.mock("@/lib/storage", () => ({ put: h.put }));

import { messageToOther, ownerCorpus } from "@/lib/chat/guard";
import { recipientsOf } from "@/lib/chat/recipients";
import { NEW } from "@/lib/chat/tools/writes-words";
import { telegramSendTools, TELEGRAM_SEND_TOOL_NAMES } from "@/lib/chat/tools/more-tg-send";
import { MAX_QUICK_REPLIES, MAX_QUICK_REPLY_TITLE } from "@/lib/shop/quick-replies";
import { ToolRefusal, type ToolCtx, type WriteTool } from "@/lib/chat/types";

const TOKEN = "123:TEST";
const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({
  tenantId: "t1",
  userId: "u1",
  role: "OWNER",
  kind: "shop",
  lang: "en",
  threadId: "th1",
  attachments: [
    { id: "a1", url: "https://blob.example/merchant/t1/a1.jpg", pathname: "merchant/t1/a1.jpg", kind: "image", name: "a1.jpg" },
    { id: "d1", url: "https://blob.example/merchant/t1/d1.pdf", pathname: "merchant/t1/d1.pdf", kind: "document", name: "d1.pdf" },
  ],
  review: true,
  deadline: Date.now() + 30_000,
  ...over,
});
const tool = (name: string) => telegramSendTools.find((t) => t.name === name) as WriteTool;
const parse = (name: string, args: unknown) => tool(name).schema.parse(args);
const card = (name: string, args: unknown, c: ToolCtx = ctx()) => tool(name).card(c, parse(name, args));
const exec = (name: string, args: unknown, c: ToolCtx = ctx()) => tool(name).execute(c, parse(name, args));

const STORE = { id: "s1", tenantId: "t1", tgBotId: "42" };
const CHAT = "555";

const saved = { en: process.env.TELEGRAM_ENABLED, list: process.env.TELEGRAM_TENANTS };
beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
  vi.stubGlobal("fetch", vi.fn());
  h.store.findFirst.mockResolvedValue(STORE);
  h.store.findUnique.mockResolvedValue({ automationEnabled: true });
  h.conversationMessage.findFirst.mockResolvedValue({ authorName: "Ali Karim", externalMessageId: `${CHAT}:91` });
  h.conversationMessage.create.mockResolvedValue({});
  h.telegramContact.findFirst.mockResolvedValue({ name: null, handle: "ali_k", blockedBot: false, ownerBlocked: false });
  h.telegramContact.updateMany.mockResolvedValue({ count: 1 });
  h.telegramContact.upsert.mockResolvedValue({});
  h.threadPause.findFirst.mockResolvedValue(null);
  h.threadPause.findUnique.mockResolvedValue(null);
  h.mcpMedia.findFirst.mockResolvedValue({ id: "m1", kind: "image", pathname: "merchant/t1/m1.jpg" });
  h.auditLog.create.mockResolvedValue({});
  h.tgTokenFor.mockResolvedValue(TOKEN);
  h.sendTgOwnerText.mockResolvedValue({ ok: true, id: "92", recipientId: CHAT });
  h.sendOwnerButtons.mockResolvedValue({ ok: true, messageId: "93" });
  h.sendOwnerMedia.mockResolvedValue({ ok: true, messageId: "94" });
  h.sendOwnerLocation.mockResolvedValue({ ok: true, messageId: "95" });
  h.setReaction.mockResolvedValue({ ok: true, result: true });
  h.sendChatAction.mockResolvedValue({ ok: true, result: true });
  h.pauseThread.mockResolvedValue(undefined);
  h.resumeThread.mockResolvedValue(undefined);
  h.answerMissed.mockResolvedValue(false);
  h.setTelegramOrderNotices.mockResolvedValue({ ok: true, on: true });
  h.speak.mockResolvedValue({ audio: Buffer.from("mp3"), mime: "audio/mpeg", provider: "pawan" });
  h.chargeAllowance.mockResolvedValue({ ok: true });
  h.refundAllowance.mockResolvedValue(undefined);
  h.put.mockResolvedValue({ url: "https://blob.example/merchant/t1/telegram-voice/voice-x.mp3", pathname: "merchant/t1/telegram-voice/voice-x.mp3" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (saved.en === undefined) delete process.env.TELEGRAM_ENABLED;
  else process.env.TELEGRAM_ENABLED = saved.en;
  if (saved.list === undefined) delete process.env.TELEGRAM_TENANTS;
  else process.env.TELEGRAM_TENANTS = saved.list;
});

describe("tool contract", () => {
  it("names are fixed and exported for the registry", () => {
    expect(telegramSendTools.map((t) => t.name)).toEqual([
      "send_telegram_message", "send_telegram_media", "send_telegram_location", "send_telegram_voice", "react_telegram_message",
      "set_telegram_chat_bot", "block_telegram_user", "send_telegram_typing", "set_telegram_order_notices",
    ]);
    expect([...TELEGRAM_SEND_TOOL_NAMES]).toEqual(telegramSendTools.map((t) => t.name));
  });

  it("shop kind, long enough description, three labels, no token argument, chat id never a phone", () => {
    for (const t of telegramSendTools) {
      expect(t.kinds).toEqual(["shop"]);
      expect(t.description.length).toBeGreaterThanOrEqual(40);
      for (const l of ["ckb", "ar", "en"] as const) expect(t.label(l).length).toBeGreaterThan(0);
      expect(JSON.stringify(t.schema.toJSONSchema?.() ?? {})).not.toMatch(/"token"/);
    }
    expect(() => parse("send_telegram_message", { chat_id: "+9647701234567", text: "hi" })).toThrow();
    expect(() => parse("send_telegram_message", { chat_id: CHAT, text: "hi", extra: 1 })).toThrow();
  });

  it("permissions and risks: messages outbound, block destructive, notices configure", () => {
    for (const n of ["send_telegram_message", "send_telegram_media", "send_telegram_location", "send_telegram_voice"]) {
      expect(tool(n).risk).toBe("outbound");
      expect(tool(n).permission).toBe("engage");
    }
    expect(tool("block_telegram_user").risk).toBe("destructive");
    expect(tool("set_telegram_order_notices").permission).toBe("configure");
    expect(tool("set_telegram_order_notices").risk).toBe("low");
    expect(tool("react_telegram_message").risk).toBe("low");
    expect(tool("send_telegram_message").textFields).toEqual(["text", "quick_replies.*"]);
  });

  it("the number limits are the library's", () => {
    expect(MAX_QUICK_REPLIES).toBe(13);
    expect(MAX_QUICK_REPLY_TITLE).toBe(20);
    const many = Array.from({ length: 14 }, (_, i) => `b${i}`);
    expect(() => parse("send_telegram_message", { chat_id: CHAT, text: "hi", quick_replies: many })).toThrow();
    expect(() => parse("send_telegram_message", { chat_id: CHAT, text: "hi", quick_replies: ["x".repeat(21)] })).toThrow();
    expect(parse("send_telegram_message", { chat_id: CHAT, text: "hi", quick_replies: many.slice(0, 13) })).toBeTruthy();
  });

  it("the To label is the one recipients.ts reads, in all three languages", async () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const c = await card("send_telegram_message", { chat_id: CHAT, text: "hi" }, ctx({ lang }));
      expect(c.lines[0].label).toBe(NEW.field.to[lang]);
    }
  });
});

describe("flag off", () => {
  it("every card and every execute refuses in words and touches nothing", async () => {
    process.env.TELEGRAM_ENABLED = "0";
    const calls: [string, unknown][] = [
      ["send_telegram_message", { chat_id: CHAT, text: "hi" }],
      ["send_telegram_media", { chat_id: CHAT, media: "a1", kind: "image" }],
      ["send_telegram_location", { chat_id: CHAT }],
      ["send_telegram_voice", { chat_id: CHAT, text: "hi" }],
      ["react_telegram_message", { chat_id: CHAT, emoji: "👍" }],
      ["set_telegram_chat_bot", { chat_id: CHAT, mode: "off" }],
      ["block_telegram_user", { chat_id: CHAT }],
      ["send_telegram_typing", { chat_id: CHAT }],
      ["set_telegram_order_notices", { on: true }],
    ];
    for (const [name, args] of calls) {
      await expect(card(name, args)).rejects.toBeInstanceOf(ToolRefusal);
      const r = await exec(name, args);
      expect(r.ok).toBe(false);
      expect(r.text).toMatch(/not available/i);
    }
    expect(h.store.findFirst).not.toHaveBeenCalled();
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
    expect(h.sendOwnerMedia).not.toHaveBeenCalled();
    expect(h.setTelegramOrderNotices).not.toHaveBeenCalled();
    expect(h.speak).not.toHaveBeenCalled();
  });

  it("a workspace outside the canary list is off too", async () => {
    process.env.TELEGRAM_TENANTS = "someone-else";
    const r = await exec("send_telegram_message", { chat_id: CHAT, text: "hi" });
    expect(r.ok).toBe(false);
  });

  it("no bot connected: says where to connect and never asks for the token in the chat", async () => {
    h.store.findFirst.mockResolvedValue(null);
    await expect(card("send_telegram_message", { chat_id: CHAT, text: "hi" })).rejects.toThrow(/Telegram page/);
    const r = await exec("send_telegram_typing", { chat_id: CHAT });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/never ask for the token in the chat/i);
  });
});

describe("send_telegram_message", () => {
  it("the card names the buyer on the To line and says the bot rests", async () => {
    const c = await card("send_telegram_message", { chat_id: CHAT, text: "The price is 25000", quick_replies: ["Order", "Later"] });
    expect(recipientsOf(c)).toEqual(["Ali Karim"]);
    expect(c.lines.map((l) => l.value).join("\n")).toMatch(/25000/);
    expect(c.lines.find((l) => l.label === "Buttons")?.value).toBe("Order | Later");
    expect(c.lines.find((l) => l.label === "Note")?.value).toMatch(/30 minutes/);
  });

  it("sends plain text, records the row, starts the rest, audits", async () => {
    const r = await exec("send_telegram_message", { chat_id: CHAT, text: " price is 25000 " });
    expect(r.ok).toBe(true);
    expect(h.sendTgOwnerText).toHaveBeenCalledWith(TOKEN, CHAT, "price is 25000");
    expect(h.conversationMessage.create.mock.calls[0][0].data).toMatchObject({ storeId: "s1", platform: "TELEGRAM", direction: "OUTBOUND", externalMessageId: `${CHAT}:92`, authorId: CHAT });
    expect(h.pauseThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT);
    expect(h.resumeThread).not.toHaveBeenCalled();
    expect(h.auditLog.create).toHaveBeenCalled();
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("with buttons it goes through the owner-send library", async () => {
    const r = await exec("send_telegram_message", { chat_id: CHAT, text: "Choose", quick_replies: ["Yes", "No"] });
    expect(r.ok).toBe(true);
    expect(h.sendOwnerButtons).toHaveBeenCalledWith("s1", CHAT, "Choose", { quickReplies: [{ title: "Yes" }, { title: "No" }] });
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
  });

  it("keep_bot lifts the rest the send started, but leaves a rest or an off that was already there", async () => {
    await exec("send_telegram_message", { chat_id: CHAT, text: "hi", keep_bot: true });
    expect(h.resumeThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT);
    h.resumeThread.mockClear();
    h.threadPause.findFirst.mockResolvedValue({ id: "p1" });
    await exec("send_telegram_message", { chat_id: CHAT, text: "hi", keep_bot: true });
    expect(h.resumeThread).not.toHaveBeenCalled();
    const c = await card("send_telegram_message", { chat_id: CHAT, text: "hi", keep_bot: true });
    expect(c.lines.find((l) => l.label === "Note")?.value).toMatch(/keep working/);
  });

  it("only to a chat that wrote first", async () => {
    h.conversationMessage.findFirst.mockResolvedValue(null);
    await expect(card("send_telegram_message", { chat_id: CHAT, text: "hi" })).rejects.toThrow(/cannot start a chat/);
    const r = await exec("send_telegram_message", { chat_id: CHAT, text: "hi" });
    expect(r.ok).toBe(false);
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
  });

  it("a buyer who blocked the bot, and a buyer the shop blocked, are refused before anything is sent", async () => {
    h.telegramContact.findFirst.mockResolvedValue({ name: "Ali", handle: null, blockedBot: true, ownerBlocked: false });
    await expect(card("send_telegram_message", { chat_id: CHAT, text: "hi" })).rejects.toThrow(/blocked the bot/);
    expect((await exec("send_telegram_message", { chat_id: CHAT, text: "hi" })).ok).toBe(false);
    h.telegramContact.findFirst.mockResolvedValue({ name: "Ali", handle: null, blockedBot: false, ownerBlocked: true });
    await expect(card("send_telegram_message", { chat_id: CHAT, text: "hi" })).rejects.toThrow(/blocked by the shop/);
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
  });

  it("a buyer who blocks the bot while we send is remembered", async () => {
    h.sendTgOwnerText.mockResolvedValue({ ok: false, failure: "gone", error: "Forbidden: bot was blocked by the user" });
    const r = await exec("send_telegram_message", { chat_id: CHAT, text: "hi" });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/blocked the bot/);
    expect(h.telegramContact.updateMany).toHaveBeenCalledWith({ where: { storeId: "s1", chatId: CHAT }, data: { blockedBot: true } });
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.pauseThread).not.toHaveBeenCalled();
  });

  it("over 4096 characters is refused in words, never cut; empty is refused", () => {
    expect(() => parse("send_telegram_message", { chat_id: CHAT, text: "a".repeat(4097) })).toThrow(/4096/);
    expect(parse("send_telegram_message", { chat_id: CHAT, text: "a".repeat(4096) })).toBeTruthy();
    expect(() => parse("send_telegram_message", { chat_id: CHAT, text: "   " })).toThrow();
  });
});

describe("guard: the To line decides whether a message to a buyer waits for Confirm", () => {
  it("a tainted turn and a buyer the owner did not name = waits; naming the buyer lets it through", async () => {
    h.telegramContact.findFirst.mockResolvedValue({ name: null, handle: null, blockedBot: false, ownerBlocked: false });
    h.conversationMessage.findFirst.mockResolvedValue({ authorName: null, externalMessageId: `${CHAT}:91` });
    const unnamed = await card("send_telegram_message", { chat_id: CHAT, text: "hi" });
    expect(recipientsOf(unnamed)).toEqual(["Buyer"]);
    expect(messageToOther({ tool: "send_telegram_message", recipients: recipientsOf(unnamed), corpus: ownerCorpus(["send a reply to my customer"]) })).toBe(true);
    expect(messageToOther({ tool: "send_telegram_message", recipients: [], corpus: ownerCorpus(["reply to Ali"]) })).toBe(true);

    h.conversationMessage.findFirst.mockResolvedValue({ authorName: "Ali Karim", externalMessageId: `${CHAT}:91` });
    const named = await card("send_telegram_message", { chat_id: CHAT, text: "hi" });
    expect(recipientsOf(named)).toEqual(["Ali Karim"]);
    expect(messageToOther({ tool: "send_telegram_message", recipients: recipientsOf(named), corpus: ownerCorpus(["reply to my Telegram buyer Ali Karim"]) })).toBe(false);
    expect(messageToOther({ tool: "send_telegram_message", recipients: recipientsOf(named), corpus: ownerCorpus(["reply to my last buyer"]) })).toBe(true);
  });

  it("the other outbound tools carry the same To line", async () => {
    for (const [name, args] of [
      ["send_telegram_media", { chat_id: CHAT, media: "a1", kind: "image" }],
      ["send_telegram_location", { chat_id: CHAT }],
      ["send_telegram_voice", { chat_id: CHAT, text: "hi" }],
    ] as [string, unknown][]) {
      h.store.findFirst.mockResolvedValue({ ...STORE, shopLat: 1, shopLng: 2, shopPlace: "Erbil" });
      expect(recipientsOf(await card(name, args))).toEqual(["Ali Karim"]);
    }
  });
});

describe("send_telegram_media", () => {
  it("an attached picture goes by its address", async () => {
    const c = await card("send_telegram_media", { chat_id: CHAT, media: "a1", kind: "image", caption: "New" });
    expect(recipientsOf(c)).toEqual(["Ali Karim"]);
    const r = await exec("send_telegram_media", { chat_id: CHAT, media: "a1", kind: "image", caption: "New" });
    expect(r.ok).toBe(true);
    expect(h.sendOwnerMedia).toHaveBeenCalledWith("s1", CHAT, { kind: "image", url: "https://blob.example/merchant/t1/a1.jpg", caption: "New" });
  });

  it("a media-library id goes by id, scoped to the workspace", async () => {
    const r = await exec("send_telegram_media", { chat_id: CHAT, media: "m1", kind: "image" });
    expect(r.ok).toBe(true);
    expect(h.mcpMedia.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "m1", tenantId: "t1" } }));
    expect(h.sendOwnerMedia).toHaveBeenCalledWith("s1", CHAT, { kind: "image", mediaId: "m1", caption: "" });
  });

  it("a wrong kind, an unknown id and a caption over 1024 are refused", async () => {
    await expect(card("send_telegram_media", { chat_id: CHAT, media: "a1", kind: "video" })).rejects.toThrow(/is a image/);
    h.mcpMedia.findFirst.mockResolvedValue(null);
    await expect(card("send_telegram_media", { chat_id: CHAT, media: "zzz", kind: "image" })).rejects.toThrow(/not a file of this workspace/);
    expect(() => parse("send_telegram_media", { chat_id: CHAT, media: "a1", kind: "image", caption: "c".repeat(1025) })).toThrow(/1024/);
    expect(h.sendOwnerMedia).not.toHaveBeenCalled();
  });

  it("the library's refusal reaches the model in words", async () => {
    h.sendOwnerMedia.mockResolvedValue({ ok: false, reason: "too_big", maxMb: 10 });
    const r = await exec("send_telegram_media", { chat_id: CHAT, media: "a1", kind: "image" });
    expect(r).toMatchObject({ ok: false });
    expect(r.text).toMatch(/too big/i);
    h.sendOwnerMedia.mockResolvedValue({ ok: false, reason: "blocked" });
    expect((await exec("send_telegram_media", { chat_id: CHAT, media: "a1", kind: "image" })).text).toMatch(/blocked the bot/);
  });
});

describe("send_telegram_location", () => {
  it("the shop's own pin when none is given; refuses when the shop has none", async () => {
    h.store.findFirst.mockResolvedValue({ ...STORE, shopLat: 36.19, shopLng: 44.01, shopPlace: "Erbil" });
    const c = await card("send_telegram_location", { chat_id: CHAT });
    expect(c.lines.find((l) => l.label === "Location")?.value).toMatch(/Erbil/);
    await exec("send_telegram_location", { chat_id: CHAT });
    expect(h.sendOwnerLocation).toHaveBeenCalledWith("s1", CHAT, undefined);
    h.store.findFirst.mockResolvedValue({ ...STORE, shopLat: null, shopLng: null, shopPlace: null });
    await expect(card("send_telegram_location", { chat_id: CHAT })).rejects.toThrow(/no saved location/);
  });

  it("a pin the owner gives, both coordinates or neither", async () => {
    const r = await exec("send_telegram_location", { chat_id: CHAT, latitude: 36.2, longitude: 44, title: "Shop" });
    expect(r.ok).toBe(true);
    expect(h.sendOwnerLocation).toHaveBeenCalledWith("s1", CHAT, { lat: 36.2, lng: 44, title: "Shop" });
    expect(() => parse("send_telegram_location", { chat_id: CHAT, latitude: 36.2 })).toThrow();
    expect(() => parse("send_telegram_location", { chat_id: CHAT, latitude: 91, longitude: 0 })).toThrow();
  });
});

describe("send_telegram_voice", () => {
  it("charges the allowance, makes the voice, stores it under the workspace and sends it as a voice note", async () => {
    const c = await card("send_telegram_voice", { chat_id: CHAT, text: "Hello" });
    expect(c.lines.find((l) => l.label === "Note")?.value).toMatch(/AI/);
    const r = await exec("send_telegram_voice", { chat_id: CHAT, text: "Hello" });
    expect(r.ok).toBe(true);
    expect(h.chargeAllowance).toHaveBeenCalled();
    expect(h.put.mock.calls[0][0]).toMatch(/^merchant\/t1\/telegram-voice\//);
    expect(h.sendOwnerMedia).toHaveBeenCalledWith("s1", CHAT, { kind: "voice", url: "https://blob.example/merchant/t1/telegram-voice/voice-x.mp3" });
  });

  it("no allowance = no voice; no voice made = the allowance goes back; only an MP3 voice is asked for", async () => {
    h.chargeAllowance.mockResolvedValue({ ok: false });
    expect((await exec("send_telegram_voice", { chat_id: CHAT, text: "Hello" })).text).toMatch(/part of the AI allowance that AI voice may use is used up/);
    expect(h.speak).not.toHaveBeenCalled();
    h.chargeAllowance.mockResolvedValue({ ok: true });
    const { SpeechUnavailable } = await import("@/lib/voice/tts");
    h.speak.mockRejectedValue(new SpeechUnavailable(["none"]));
    expect((await exec("send_telegram_voice", { chat_id: CHAT, text: "Hello" })).ok).toBe(false);
    expect(h.refundAllowance).toHaveBeenCalledTimes(1);
    expect(h.sendOwnerMedia).not.toHaveBeenCalled();
    h.speak.mockResolvedValue({ audio: Buffer.from("mp3"), mime: "audio/mpeg", provider: "eleven" });
    expect((await exec("send_telegram_voice", { chat_id: CHAT, text: "Hello", language: "en" })).ok).toBe(true);
    expect(h.speak).toHaveBeenLastCalledWith(expect.objectContaining({ lang: "en", mp3: true }));
  });

  it("over 600 characters is refused in words", () => {
    expect(() => parse("send_telegram_voice", { chat_id: CHAT, text: "a".repeat(601) })).toThrow();
  });
});

describe("react_telegram_message", () => {
  it("reacts to the buyer's newest message by its Telegram number", async () => {
    const r = await exec("react_telegram_message", { chat_id: CHAT, emoji: "👍" });
    expect(r.ok).toBe(true);
    expect(h.setReaction).toHaveBeenCalledWith(TOKEN, CHAT, "91", "👍");
  });

  it("no emoji takes the reaction away; an emoji Telegram does not allow is refused", async () => {
    await exec("react_telegram_message", { chat_id: CHAT });
    expect(h.setReaction).toHaveBeenCalledWith(TOKEN, CHAT, "91", null);
    await expect(card("react_telegram_message", { chat_id: CHAT, emoji: "🦖" })).rejects.toThrow(/does not allow/);
  });

  it("a message id of another chat or shop is not found", async () => {
    h.conversationMessage.findFirst.mockResolvedValueOnce({ authorName: "Ali", externalMessageId: `${CHAT}:91` }).mockResolvedValueOnce(null);
    const r = await exec("react_telegram_message", { chat_id: CHAT, emoji: "👍", message: "other" });
    expect(r.ok).toBe(false);
    expect(h.setReaction).not.toHaveBeenCalled();
  });
});

describe("send_telegram_typing", () => {
  it("shows typing", async () => {
    const r = await exec("send_telegram_typing", { chat_id: CHAT });
    expect(r.ok).toBe(true);
    expect(h.sendChatAction).toHaveBeenCalledWith(TOKEN, CHAT, "typing");
  });
});

describe("set_telegram_chat_bot", () => {
  it("off: no end; rest: a clean 30 minutes; on: back at once and the waiting question taken up", async () => {
    await exec("set_telegram_chat_bot", { chat_id: CHAT, mode: "off" });
    expect(h.pauseThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT, { forGood: true });
    h.pauseThread.mockClear();
    await exec("set_telegram_chat_bot", { chat_id: CHAT, mode: "rest" });
    expect(h.resumeThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT);
    expect(h.pauseThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT);
    h.resumeThread.mockClear();
    const since = new Date("2026-12-21T10:00:00Z");
    h.threadPause.findUnique.mockResolvedValue({ createdAt: since });
    h.answerMissed.mockResolvedValue(true);
    const r = await exec("set_telegram_chat_bot", { chat_id: CHAT, mode: "on" });
    expect(r.text).toMatch(/waiting message was taken up/);
    expect(h.resumeThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT);
    expect(h.answerMissed).toHaveBeenCalledWith("s1", CHAT, since, expect.any(Date), "TELEGRAM");
  });

  it("on says so when the shop's automatic replies are off, and refuses a person the shop blocked", async () => {
    h.store.findUnique.mockResolvedValue({ automationEnabled: false });
    expect((await exec("set_telegram_chat_bot", { chat_id: CHAT, mode: "on" })).text).toMatch(/switched off/);
    h.telegramContact.findFirst.mockResolvedValue({ name: "Ali", handle: null, blockedBot: false, ownerBlocked: true });
    await expect(card("set_telegram_chat_bot", { chat_id: CHAT, mode: "on" })).rejects.toThrow(/Unblock them first/);
    expect((await exec("set_telegram_chat_bot", { chat_id: CHAT, mode: "on" })).ok).toBe(false);
  });

  it("riskFor: on is standing, rest and off are low", () => {
    const t = tool("set_telegram_chat_bot");
    expect(t.riskFor?.({ mode: "on" } as never)).toBe("standing");
    expect(t.riskFor?.({ mode: "off" } as never)).toBe("low");
    expect(t.riskFor?.({ mode: "rest" } as never)).toBe("low");
  });
});

describe("block_telegram_user", () => {
  it("blocks locally: the list, and the bot out for good", async () => {
    const r = await exec("block_telegram_user", { chat_id: CHAT });
    expect(r.ok).toBe(true);
    expect(h.telegramContact.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { ownerBlocked: true } }));
    expect(h.pauseThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT, { forGood: true });
  });

  it("unblock lifts both", async () => {
    await exec("block_telegram_user", { chat_id: CHAT, action: "unblock" });
    expect(h.telegramContact.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { ownerBlocked: false } }));
    expect(h.resumeThread).toHaveBeenCalledWith("t1", "TELEGRAM", CHAT);
    expect(tool("block_telegram_user").riskFor?.({ action: "unblock" } as never)).toBe("standing");
    expect(tool("block_telegram_user").riskFor?.({} as never)).toBe("destructive");
  });

  it("over /mcp the first call only returns a confirm token", async () => {
    process.env.AUTH_SECRET = process.env.AUTH_SECRET ?? "test-secret";
    const mcp = ctx({ threadId: "mcp" });
    let token = "";
    try {
      await card("block_telegram_user", { chat_id: CHAT }, mcp);
    } catch (e) {
      expect(e).toBeInstanceOf(ToolRefusal);
      token = /confirm_token "([^"]+)"/.exec((e as Error).message)?.[1] ?? "";
    }
    expect(token).not.toBe("");
    await expect(card("block_telegram_user", { chat_id: CHAT, confirm_token: token }, mcp)).resolves.toBeTruthy();
    await expect(card("block_telegram_user", { chat_id: "556", confirm_token: token }, mcp)).rejects.toThrow(/not valid/);
    expect(h.telegramContact.upsert).not.toHaveBeenCalled();
  });
});

describe("set_telegram_order_notices", () => {
  it("switches through the order-notice library with the person's id", async () => {
    const r = await exec("set_telegram_order_notices", { on: true });
    expect(r).toMatchObject({ ok: true });
    expect(h.setTelegramOrderNotices).toHaveBeenCalledWith("t1", true, { userId: "u1" });
    h.setTelegramOrderNotices.mockResolvedValue({ ok: true, on: false });
    expect((await exec("set_telegram_order_notices", { on: false })).text).toMatch(/off/);
  });

  it("says in words when there is no bot", async () => {
    h.setTelegramOrderNotices.mockResolvedValue({ ok: false, reason: "no_store" });
    const r = await exec("set_telegram_order_notices", { on: true });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/No Telegram bot/);
  });
});

describe("no token in any output", () => {
  it("results and cards never hold the token", async () => {
    const out: string[] = [];
    out.push(JSON.stringify(await exec("send_telegram_message", { chat_id: CHAT, text: "hi" })));
    out.push(JSON.stringify(await exec("send_telegram_typing", { chat_id: CHAT })));
    out.push(JSON.stringify(await exec("react_telegram_message", { chat_id: CHAT, emoji: "👍" })));
    out.push(JSON.stringify(await card("send_telegram_message", { chat_id: CHAT, text: "hi" })));
    h.setReaction.mockResolvedValue({ ok: false, code: 400, description: `Bad Request ${TOKEN}`, failure: "other" });
    out.push(JSON.stringify(await exec("react_telegram_message", { chat_id: CHAT, emoji: "👍" })));
    for (const s of out) expect(s).not.toContain(TOKEN);
  });
});
