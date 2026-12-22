import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerCallbackQuery } from "@/lib/telegram/api";
import { orderButtonsEnabled } from "@/lib/telegram/owner-flag";
import { parseTgUpdate, type TgDmEvent } from "@/lib/telegram/parse";
import { sendTgKeyboard } from "@/lib/telegram/send";

const TOKEN = "123:TESTTOKEN";

function okFetch(result: unknown) {
  return vi.fn(async () => new Response(JSON.stringify({ ok: true, result }), { status: 200 }));
}

function bodyOf(f: ReturnType<typeof vi.fn>, call = 0): Record<string, unknown> {
  const init = (f.mock.calls[call] as unknown as [string, RequestInit])[1];
  return JSON.parse(String(init.body));
}

describe("orderButtonsEnabled", () => {
  const saved = { a: process.env.TELEGRAM_ORDER_BUTTONS, b: process.env.TELEGRAM_OWNER_ALERTS, c: process.env.TELEGRAM_ENABLED };
  afterEach(() => {
    process.env.TELEGRAM_ORDER_BUTTONS = saved.a;
    process.env.TELEGRAM_OWNER_ALERTS = saved.b;
    process.env.TELEGRAM_ENABLED = saved.c;
  });
  it("is off unless both owner alerts and TELEGRAM_ORDER_BUTTONS=1 are on", () => {
    process.env.TELEGRAM_ENABLED = "1";
    process.env.TELEGRAM_OWNER_ALERTS = "1";
    delete process.env.TELEGRAM_ORDER_BUTTONS;
    expect(orderButtonsEnabled()).toBe(false);
    process.env.TELEGRAM_ORDER_BUTTONS = "1";
    expect(orderButtonsEnabled()).toBe(true);
    process.env.TELEGRAM_OWNER_ALERTS = "0";
    expect(orderButtonsEnabled()).toBe(false);
  });
});

describe("answerCallbackQuery", () => {
  let f: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    f = okFetch(true);
    vi.stubGlobal("fetch", f);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("with no opts sends exactly callback_query_id", async () => {
    await answerCallbackQuery(TOKEN, "cbq1");
    expect(bodyOf(f)).toEqual({ callback_query_id: "cbq1" });
  });
  it("sends text and show_alert when given, clipping text to 200 characters", async () => {
    await answerCallbackQuery(TOKEN, "cbq1", { text: "x".repeat(250), showAlert: true });
    const b = bodyOf(f);
    expect(b.callback_query_id).toBe("cbq1");
    expect(b.show_alert).toBe(true);
    expect(Array.from(String(b.text))).toHaveLength(200);
  });
  it("omits text when empty", async () => {
    await answerCallbackQuery(TOKEN, "cbq1", { text: "" });
    expect(bodyOf(f)).toEqual({ callback_query_id: "cbq1" });
  });
});

describe("sendTgKeyboard", () => {
  let f: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    f = vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 }));
    vi.stubGlobal("fetch", f);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends plain text with one button per row as given, and returns the message id", async () => {
    const r = await sendTgKeyboard(TOKEN, "555", "hello", [
      [{ text: "A", callback_data: "oa:1" }, { text: "B", callback_data: "ob:1" }],
      [{ text: "C", callback_data: "oc:1" }],
    ]);
    expect(r).toEqual({ ok: true, id: "42", recipientId: "555" });
    const b = bodyOf(f);
    expect(b).toMatchObject({ chat_id: "555", text: "hello" });
    expect(b).not.toHaveProperty("parse_mode");
    expect(b.reply_markup).toEqual({
      inline_keyboard: [
        [{ text: "A", callback_data: "oa:1" }, { text: "B", callback_data: "ob:1" }],
        [{ text: "C", callback_data: "oc:1" }],
      ],
    });
  });
  it("leaves out a button whose callback data is over 64 bytes", async () => {
    await sendTgKeyboard(TOKEN, "555", "hi", [[{ text: "long", callback_data: "x".repeat(65) }, { text: "ok", callback_data: "ok:1" }]]);
    expect(bodyOf(f).reply_markup).toEqual({ inline_keyboard: [[{ text: "ok", callback_data: "ok:1" }]] });
  });
  it("sends no reply_markup when no button is left", async () => {
    await sendTgKeyboard(TOKEN, "555", "hi", []);
    expect(bodyOf(f)).not.toHaveProperty("reply_markup");
  });
});

describe("parseTgUpdate tapMessageId", () => {
  const from = { id: 555, is_bot: false, first_name: "Aso" };
  const chat = { id: 555, type: "private" };
  it("carries the tapped message id on callbacks", () => {
    const e = parseTgUpdate({
      update_id: 3,
      callback_query: { id: "cbq9", from, data: "oa:1", message: { message_id: 88, chat, text: "x", reply_markup: { inline_keyboard: [[{ text: "Accept", callback_data: "oa:1" }]] } } },
    }) as TgDmEvent;
    expect(e).toMatchObject({ kind: "dm", callbackQueryId: "cbq9", payload: "oa:1", tapMessageId: "88" });
  });
  it("leaves the key out when the message is absent", () => {
    const e = parseTgUpdate({ update_id: 3, callback_query: { id: "cbq9", from, data: "oa:1" } }) as TgDmEvent;
    expect(e).toBeTruthy();
    expect(e).not.toHaveProperty("tapMessageId");
  });
});
