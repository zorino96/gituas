import { describe, expect, it } from "vitest";
import { parseTgUpdate } from "@/lib/telegram/parse";

const from = { id: 555, is_bot: false, first_name: "Aso", last_name: "K", username: "aso", language_code: "ku" };
const chat = { id: 555, type: "private" };
const msg = (extra: object) => ({ update_id: 9, message: { message_id: 7, date: 1, chat, from, ...extra } });

describe("parseTgUpdate", () => {
  it("text", () => {
    const e = parseTgUpdate(msg({ text: "slaw" }))!;
    expect(e).toMatchObject({ chatId: "555", messageId: "555:7", text: "slaw", senderName: "Aso K", handle: "@aso", lang: "ku", updateId: 9, payload: null, startParam: null });
  });
  it("/start and payload", () => {
    expect(parseTgUpdate(msg({ text: "/start" }))).toMatchObject({ text: "/start", startParam: null });
    expect(parseTgUpdate(msg({ text: "/start abc_1" }))).toMatchObject({ text: "/start", startParam: "abc_1" });
    expect(parseTgUpdate(msg({ text: "/start@MyBot abc_1" }))).toMatchObject({ text: "/start", startParam: "abc_1" });
  });
  it("photo picks the largest", () => {
    const e = parseTgUpdate(msg({ photo: [
      { file_id: "a", width: 90, height: 90, file_size: 1000 },
      { file_id: "c", width: 800, height: 800, file_size: 90000 },
      { file_id: "b", width: 320, height: 320, file_size: 20000 },
    ] }))!;
    expect(e.text).toBe("[photo]");
    expect(e.media).toMatchObject({ type: "image", fileId: "c", size: 90000 });
    expect(parseTgUpdate(msg({ caption: "this one", photo: [{ file_id: "a", width: 1, height: 1 }] }))!.text).toBe("this one");
  });
  it("voice", () => {
    const e = parseTgUpdate(msg({ voice: { file_id: "v1", duration: 3, mime_type: "audio/ogg" } }))!;
    expect(e.text).toBe("[audio]");
    expect(e.audioRef).toBe("tg-file:v1");
    expect(e.media).toBeNull();
  });
  it("document", () => {
    const e = parseTgUpdate(msg({ document: { file_id: "d1", file_name: "a.pdf", mime_type: "application/pdf", file_size: 5 } }))!;
    expect(e.text).toBe("[document]");
    expect(e.media).toEqual({ type: "document", fileId: "d1", mime: "application/pdf", name: "a.pdf", size: 5 });
  });
  it("sticker", () => {
    const e = parseTgUpdate(msg({ sticker: { file_id: "s" } }))!;
    expect(e.text).toBe("[sticker]");
    expect(e.media).toBeNull();
  });
  it("callback_query", () => {
    const e = parseTgUpdate({ update_id: 1, callback_query: { id: "cq1", from, data: "gt:price:ckb", message: { message_id: 3, chat, reply_markup: { inline_keyboard: [[{ text: "Nirx", callback_data: "gt:price:ckb" }]] } } } })!;
    expect(e).toMatchObject({ messageId: "555:cb:cq1", callbackQueryId: "cq1", payload: "gt:price:ckb", text: "Nirx", chatId: "555" });
    const e2 = parseTgUpdate({ update_id: 1, callback_query: { id: "cq2", from, data: "zzz" } })!;
    expect(e2).toMatchObject({ text: "zzz", chatId: "555" });
  });
  it("ignored", () => {
    expect(parseTgUpdate({ update_id: 1, message: { message_id: 1, chat: { id: -100, type: "group" }, from, text: "x" } })).toBeNull();
    expect(parseTgUpdate(msg({ from: { ...from, is_bot: true }, text: "x" }))).toBeNull();
    expect(parseTgUpdate({ update_id: 1, edited_message: { message_id: 1, chat, from, text: "x" } })).toBeNull();
    expect(parseTgUpdate({ update_id: 1, business_message: { message_id: 1, chat, from, text: "x" } })).toBeNull();
    expect(parseTgUpdate({ update_id: 1, channel_post: { message_id: 1, chat, text: "x" } })).toBeNull();
  });
  it("garbage", () => {
    for (const g of [null, undefined, 5, "x", [], {}, { message: 3 }, { message: { chat: 1, from: 2 } }]) expect(parseTgUpdate(g)).toBeNull();
  });
  it("huge ids", () => {
    const big = 2 ** 53 - 1;
    const e = parseTgUpdate({ update_id: 1, message: { message_id: big, chat: { id: big, type: "private" }, from: { ...from, id: big }, text: "hi" } })!;
    expect(e.messageId).toBe(`${big}:${big}`);
  });
});
