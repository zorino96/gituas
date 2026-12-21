import { describe, expect, it } from "vitest";
import { parseTgUpdate, type TgDmEvent } from "@/lib/telegram/parse";

const dm = (u: unknown): TgDmEvent => parseTgUpdate(u) as TgDmEvent;

const from = { id: 555, is_bot: false, first_name: "Aso", last_name: "K", username: "aso", language_code: "ku" };
const chat = { id: 555, type: "private" };
const msg = (extra: object) => ({ update_id: 9, message: { message_id: 7, date: 1, chat, from, ...extra } });

describe("parseTgUpdate", () => {
  it("text", () => {
    const e = dm(msg({ text: "slaw" }))!;
    expect(e).toMatchObject({ chatId: "555", messageId: "555:7", text: "slaw", senderName: "Aso K", handle: "@aso", lang: "ku", updateId: 9, payload: null, startParam: null });
  });
  it("/start and payload", () => {
    expect(dm(msg({ text: "/start" }))).toMatchObject({ text: "/start", startParam: null });
    expect(dm(msg({ text: "/start abc_1" }))).toMatchObject({ text: "/start", startParam: "abc_1" });
    expect(dm(msg({ text: "/start@MyBot abc_1" }))).toMatchObject({ text: "/start", startParam: "abc_1" });
  });
  it("photo picks the largest", () => {
    const e = dm(msg({ photo: [
      { file_id: "a", width: 90, height: 90, file_size: 1000 },
      { file_id: "c", width: 800, height: 800, file_size: 90000 },
      { file_id: "b", width: 320, height: 320, file_size: 20000 },
    ] }))!;
    expect(e.text).toBe("[photo]");
    expect(e.media).toMatchObject({ type: "image", fileId: "c", size: 90000 });
    expect(dm(msg({ caption: "this one", photo: [{ file_id: "a", width: 1, height: 1 }] }))!.text).toBe("this one");
  });
  it("voice", () => {
    const e = dm(msg({ voice: { file_id: "v1", duration: 3, mime_type: "audio/ogg" } }))!;
    expect(e.text).toBe("[audio]");
    expect(e.audioRef).toBe("tg-file:v1");
    expect(e.media).toBeNull();
  });
  it("document", () => {
    const e = dm(msg({ document: { file_id: "d1", file_name: "a.pdf", mime_type: "application/pdf", file_size: 5 } }))!;
    expect(e.text).toBe("[document]");
    expect(e.media).toEqual({ type: "document", fileId: "d1", mime: "application/pdf", name: "a.pdf", size: 5 });
  });
  it("sticker", () => {
    const e = dm(msg({ sticker: { file_id: "s" } }))!;
    expect(e.text).toBe("[sticker]");
    expect(e.media).toBeNull();
  });
  it("callback_query", () => {
    const e = dm({ update_id: 1, callback_query: { id: "cq1", from, data: "gt:price:ckb", message: { message_id: 3, chat, reply_markup: { inline_keyboard: [[{ text: "Nirx", callback_data: "gt:price:ckb" }]] } } } })!;
    expect(e).toMatchObject({ messageId: "555:cb:cq1", callbackQueryId: "cq1", payload: "gt:price:ckb", text: "Nirx", chatId: "555" });
    const e2 = dm({ update_id: 1, callback_query: { id: "cq2", from, data: "zzz" } })!;
    expect(e2).toMatchObject({ text: "zzz", chatId: "555" });
  });
  it("ignored", () => {
    expect(parseTgUpdate({ update_id: 1, message: { message_id: 1, chat: { id: -100, type: "group" }, from, text: "x" } })).toBeNull();
    expect(parseTgUpdate(msg({ from: { ...from, is_bot: true }, text: "x" }))).toBeNull();
    expect(parseTgUpdate({ update_id: 1, edited_message: { message_id: 1, chat: { id: -100, type: "group" }, from, text: "x" } })).toBeNull();
    expect(parseTgUpdate({ update_id: 1, edited_message: { message_id: 1, chat, from } })).toBeNull();
    expect(parseTgUpdate({ update_id: 1, business_message: { message_id: 1, chat, from, text: "x" } })).toBeNull();
    expect(parseTgUpdate({ update_id: 1, channel_post: { message_id: 1, chat, text: "x" } })).toBeNull();
  });
  it("garbage", () => {
    for (const g of [null, undefined, 5, "x", [], {}, { message: 3 }, { message: { chat: 1, from: 2 } }]) expect(parseTgUpdate(g)).toBeNull();
  });
  it("huge ids", () => {
    const big = 2 ** 53 - 1;
    const e = dm({ update_id: 1, message: { message_id: big, chat: { id: big, type: "private" }, from: { ...from, id: big }, text: "hi" } })!;
    expect(e.messageId).toBe(`${big}:${big}`);
  });
  it("sticker keeps its emoji", () => {
    expect(dm(msg({ sticker: { file_id: "s", emoji: "😀" } })).text).toBe("[sticker 😀]");
  });
  it("location carries coordinates and a map link", () => {
    const e = dm(msg({ location: { latitude: 36.19, longitude: 44.01 } }));
    expect(e.text).toBe("[location 36.19,44.01] https://maps.google.com/?q=36.19,44.01");
    expect(e.text.startsWith("[location")).toBe(true);
  });
  it("contact carries name and phone, brackets removed", () => {
    expect(dm(msg({ contact: { phone_number: "+964 770 111 2233", first_name: "Aso", last_name: "[x]K" } })).text).toBe("[contact Aso x K +9647701112233]");
  });
  it("video is kept up to 20 MB, a bigger one is only named", () => {
    const e = dm(msg({ video: { file_id: "vid", mime_type: "video/mp4", file_size: 1000 } }));
    expect(e.text).toBe("[video]");
    expect(e.media).toMatchObject({ type: "video", fileId: "vid", mime: "video/mp4", size: 1000 });
    const big = dm(msg({ video: { file_id: "vid", file_size: 21 * 1024 * 1024 } }));
    expect(big.text).toBe("[video, too big to keep]");
    expect(big.media).toBeNull();
    expect(dm(msg({ video_note: { file_id: "vn", length: 240, duration: 3 } })).media).toMatchObject({ type: "video", mime: "video/mp4" });
  });
  it("my_chat_member: bot made channel admin", () => {
    const u = { update_id: 3, my_chat_member: { chat: { id: -1001, type: "channel", title: "News", username: "news" }, from, new_chat_member: { status: "administrator", can_post_messages: true } } };
    expect(parseTgUpdate(u)).toEqual({ kind: "member", updateId: 3, chatId: "-1001", chatKind: "channel", title: "News", username: "news", status: "administrator", canPost: true, fromId: "555" });
    const noRight = { update_id: 3, my_chat_member: { chat: { id: -1001, type: "channel" }, from, new_chat_member: { status: "administrator", can_post_messages: false } } };
    expect(parseTgUpdate(noRight)).toMatchObject({ canPost: false });
  });
  it("my_chat_member: private chat kicked and member", () => {
    const u = (status: string) => ({ update_id: 4, my_chat_member: { chat, from, new_chat_member: { status } } });
    expect(parseTgUpdate(u("kicked"))).toMatchObject({ kind: "member", chatKind: "private", status: "kicked", canPost: false });
    expect(parseTgUpdate(u("member"))).toMatchObject({ kind: "member", status: "member" });
  });
  it("edited_message in a private chat", () => {
    expect(parseTgUpdate({ update_id: 5, edited_message: { message_id: 7, chat, from, text: "new words" } })).toEqual({ kind: "edit", updateId: 5, chatId: "555", messageId: "555:7", text: "new words" });
  });
});
