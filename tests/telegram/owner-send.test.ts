import { beforeEach, describe, expect, it, vi } from "vitest";

const MB = 1024 * 1024;
const h = vi.hoisted(() => ({
  ws: null as null | { id: string; kind: string; role: string },
  storeFind: vi.fn(),
  msgFind: vi.fn(),
  msgCreate: vi.fn(),
  mediaFind: vi.fn(),
  contactUpdate: vi.fn(),
  auditCreate: vi.fn(),
  pause: vi.fn(),
  token: vi.fn(),
  head: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: h.auditCreate },
    store: { findFirst: h.storeFind },
    conversationMessage: { findFirst: h.msgFind, create: h.msgCreate },
    mcpMedia: { findFirst: h.mediaFind },
    telegramContact: { updateMany: h.contactUpdate },
  },
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "u1" }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pause }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/storage", async (orig) => ({ ...(await orig<typeof import("@/lib/storage")>()), head: h.head }));
// Only the ownership check of dm-media-send is used; the Meta senders it imports are not needed here.
vi.mock("@/lib/oauth/account-scope", () => ({ withAccounts: vi.fn() }));
vi.mock("@/lib/publishers/facebook-engage", () => ({ sendMessengerMedia: vi.fn() }));
vi.mock("@/lib/publishers/instagram-engage", () => ({ sendInstagramDMMedia: vi.fn(), sendInstagramMediaShare: vi.fn() }));
vi.mock("../../src/app/app/data", () => ({ currentWorkspace: async () => h.ws }));

import { sendTelegramButtonsAction, sendTelegramLocationAction, sendTelegramMediaAction } from "@/app/app/telegram/media-actions";
import { telegramSendWords } from "@/lib/i18n/telegram-send";
import { telegramEn } from "@/lib/i18n/telegram.en";
import { ownerMarkup, sendOwnerButtons, sendOwnerLocation, sendOwnerMedia } from "@/lib/telegram/owner-send";

const TOKEN = "123:TEST";
const OWN = "https://media.gituas.com/merchant/t1/tg-1.jpg";
const okMsg = { ok: true, result: { message_id: 55, chat: { id: 777 } } };
const bodies = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => ({ url: String(c[0]), init: c[1] as RequestInit }));
let fetchMock: ReturnType<typeof vi.fn>;

function reply(res: unknown, status = 200) {
  fetchMock.mockImplementation(async (url: unknown) => {
    // Our own storage answers with bytes, Telegram with JSON.
    if (String(url).startsWith("https://media.gituas.com/")) return new Response(new Uint8Array(32), { status: 200 });
    return new Response(JSON.stringify(res), { status });
  });
}

describe("telegram owner send", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
    h.storeFind.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "99", shopLat: null, shopLng: null, shopPlace: null });
    h.msgFind.mockResolvedValue({ id: "m0" });
    h.msgCreate.mockResolvedValue({});
    h.token.mockResolvedValue(TOKEN);
    h.head.mockResolvedValue({ contentType: "image/jpeg", size: 100 * 1024 });
    h.contactUpdate.mockResolvedValue({ count: 1 });
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    reply({ ok: true, result: okMsg.result });
  });

  it("sends a small picture by address, stores the row and rests the bot", async () => {
    const r = await sendOwnerMedia("s1", "777", { kind: "image", url: OWN, caption: "  the bag  " });
    expect(r).toEqual({ ok: true, messageId: "55" });
    const call = bodies(fetchMock).find((c) => c.url.includes("/sendPhoto"))!;
    const sent = JSON.parse(String(call.init.body));
    expect(sent).toMatchObject({ chat_id: "777", photo: OWN, caption: "the bag" });
    expect(h.msgCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ platform: "TELEGRAM", direction: "OUTBOUND", content: "[image] the bag", audioUrl: OWN, externalMessageId: "777:55", authorId: "777" }),
    });
    expect(h.pause).toHaveBeenCalledWith("t1", "TELEGRAM", "777");
    expect(h.auditCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "app.telegram_reply_media" }) });
  });

  it("uploads the bytes when the picture is too big for Telegram to fetch itself", async () => {
    h.head.mockResolvedValue({ contentType: "image/png", size: 6 * MB });
    const r = await sendOwnerMedia("s1", "777", { kind: "image", url: OWN });
    expect(r.ok).toBe(true);
    const calls = bodies(fetchMock);
    expect(calls.some((c) => c.url.startsWith("https://media.gituas.com/"))).toBe(true);
    const up = calls.find((c) => c.url.includes("/sendPhoto"))!;
    expect(up.init.body).toBeInstanceOf(FormData);
  });

  it("refuses a file over the cap in words and sends nothing", async () => {
    h.head.mockResolvedValue({ contentType: "image/jpeg", size: 11 * MB });
    expect(await sendOwnerMedia("s1", "777", { kind: "image", url: OWN })).toEqual({ ok: false, reason: "too_big", maxMb: 10 });
    const a = await sendTelegramMediaAction("777", { kind: "image", url: OWN });
    expect(a).toEqual({ ok: false, error: telegramSendWords("en").errors.tooBig(10) });
    expect(bodies(fetchMock)).toHaveLength(0);
    expect(h.msgCreate).not.toHaveBeenCalled();
  });

  it("refuses someone else's file and a wrong type", async () => {
    const other = "https://media.gituas.com/merchant/t2/tg-1.jpg";
    expect(await sendOwnerMedia("s1", "777", { kind: "image", url: other })).toEqual({ ok: false, reason: "bad_url" });
    expect(await sendOwnerMedia("s1", "777", { kind: "image", url: "https://evil.example/a.jpg" })).toEqual({ ok: false, reason: "bad_url" });
    h.mediaFind.mockResolvedValue(null);
    expect(await sendOwnerMedia("s1", "777", { kind: "image", mediaId: "nope" })).toEqual({ ok: false, reason: "missing" });
    h.head.mockResolvedValue({ contentType: "video/mp4", size: 1000 });
    expect(await sendOwnerMedia("s1", "777", { kind: "image", url: OWN })).toEqual({ ok: false, reason: "type" });
    expect(bodies(fetchMock)).toHaveLength(0);
    expect(h.pause).not.toHaveBeenCalled();
  });

  it("refuses a caption over 1024 and a buyer who never wrote", async () => {
    expect(await sendOwnerMedia("s1", "777", { kind: "image", url: OWN, caption: "x".repeat(1025) })).toEqual({ ok: false, reason: "caption_too_long" });
    h.msgFind.mockResolvedValue(null);
    expect(await sendOwnerMedia("s1", "777", { kind: "image", url: OWN })).toEqual({ ok: false, reason: "unknown_chat" });
    expect(bodies(fetchMock)).toHaveLength(0);
  });

  it("maps a buyer who blocked the bot and remembers it", async () => {
    reply({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }, 403);
    expect(await sendOwnerMedia("s1", "777", { kind: "image", url: OWN })).toEqual({ ok: false, reason: "blocked" });
    expect(h.contactUpdate).toHaveBeenCalledWith({ where: { storeId: "s1", chatId: "777" }, data: { blockedBot: true } });
    expect(h.msgCreate).not.toHaveBeenCalled();
    expect(h.pause).not.toHaveBeenCalled();
    const a = await sendTelegramMediaAction("777", { kind: "image", url: OWN });
    expect(a).toEqual({ ok: false, error: telegramEn.blockedByBuyer, code: "blocked" });
  });

  it("never puts the token in an error", async () => {
    reply({ ok: false, error_code: 500, description: `boom ${TOKEN}` }, 500);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await sendOwnerMedia("s1", "777", { kind: "image", url: OWN });
    expect(r).toEqual({ ok: false, reason: "failed" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
    warn.mockRestore();
  });

  it("sends buttons: quick replies and https links only, payload within 64 bytes", async () => {
    expect(ownerMarkup({ quickReplies: [{ title: "Price", payload: "p".repeat(65) }] })).toEqual({ ok: false });
    expect(ownerMarkup({ links: [{ title: "Shop", url: "http://shop.example" }] })).toEqual({ ok: false });
    expect(ownerMarkup({ links: Array.from({ length: 6 }, (_, i) => ({ title: `L${i}`, url: "https://a.example" })) })).toEqual({ ok: false });
    expect(await sendOwnerButtons("s1", "777", "pick", { quickReplies: [{ title: "Price", payload: "p".repeat(65) }] })).toEqual({ ok: false, reason: "bad_buttons" });
    expect(await sendOwnerButtons("s1", "777", "pick", {})).toEqual({ ok: false, reason: "bad_buttons" });
    expect(await sendOwnerButtons("s1", "777", "  ", { links: [{ title: "Shop", url: "https://a.example" }] })).toEqual({ ok: false, reason: "empty_text" });
    expect(bodies(fetchMock)).toHaveLength(0);

    const r = await sendOwnerButtons("s1", "777", "pick", { quickReplies: [{ title: "Price", payload: "gt:price:en" }], links: [{ title: "Shop", url: "https://a.example/x" }] });
    expect(r).toEqual({ ok: true, messageId: "55" });
    const sent = JSON.parse(String(bodies(fetchMock).find((c) => c.url.includes("/sendMessage"))!.init.body));
    expect(sent.reply_markup.inline_keyboard).toEqual([[{ text: "Price", callback_data: "gt:price:en" }], [{ text: "Shop", url: "https://a.example/x" }]]);
    expect(h.pause).toHaveBeenCalledWith("t1", "TELEGRAM", "777");
  });

  it("sends the shop pin, a venue when it has a name, and refuses without a pin", async () => {
    expect(await sendOwnerLocation("s1", "777")).toEqual({ ok: false, reason: "no_pin" });
    expect(await sendOwnerLocation("s1", "777", { lat: 95, lng: 10 })).toEqual({ ok: false, reason: "bad_pin" });
    h.storeFind.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "99", shopLat: 36.19, shopLng: 44.01, shopPlace: "Our shop" });
    expect(await sendOwnerLocation("s1", "777")).toEqual({ ok: true, messageId: "55" });
    expect(bodies(fetchMock).some((c) => c.url.includes("/sendVenue"))).toBe(true);
    expect(h.msgCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ content: "[location] Our shop (36.190000, 44.010000)" }) });
    expect(h.pause).toHaveBeenCalledWith("t1", "TELEGRAM", "777");
    fetchMock.mockClear();
    expect(await sendOwnerLocation("s1", "777", { lat: 36.1, lng: 44.1 })).toEqual({ ok: true, messageId: "55" });
    expect(bodies(fetchMock).some((c) => c.url.includes("/sendLocation"))).toBe(true);
  });

  it("flag off: every action refuses and nothing is called", async () => {
    process.env.TELEGRAM_ENABLED = "0";
    expect(await sendTelegramMediaAction("777", { kind: "image", url: OWN })).toEqual({ ok: false, error: "off" });
    expect(await sendTelegramLocationAction("777")).toEqual({ ok: false, error: "off" });
    expect(await sendTelegramButtonsAction("777", "hi", { links: [{ title: "Shop", url: "https://a.example" }] })).toEqual({ ok: false, error: "off" });
    expect(bodies(fetchMock)).toHaveLength(0);
    expect(h.msgCreate).not.toHaveBeenCalled();
  });

  it("refuses a role that cannot engage", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "VIEWER" };
    expect(await sendTelegramMediaAction("777", { kind: "image", url: OWN })).toEqual({ ok: false, error: telegramEn.errors.notAllowed });
    expect(bodies(fetchMock)).toHaveLength(0);
  });
});
