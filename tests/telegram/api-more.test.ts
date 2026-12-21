import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteMessages,
  editCaption,
  editText,
  getChat,
  getChatAdministrators,
  getChatMember,
  getChatMemberCount,
  leaveChat,
  pinMessage,
  sendContact,
  sendDocumentUrl,
  sendLocation,
  sendMediaGroupUrl,
  sendPhotoUrl,
  sendPoll,
  sendText,
  sendVenue,
  sendVideoUrl,
  setReaction,
  unpinAll,
  unpinMessage,
} from "@/lib/telegram/api-more";

const TOKEN = "123:TEST";
const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));
const okMsg = (id = 7, chat = -1001234567890) => ({
  ok: true,
  result: { message_id: id, chat: { id: chat } },
});
const lastBody = (f: ReturnType<typeof vi.fn>) =>
  JSON.parse(((f.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string) ?? "{}");
const lastUrl = (f: ReturnType<typeof vi.fn>) => (f.mock.calls.at(-1) as unknown as [string])[0];

afterEach(() => vi.unstubAllGlobals());

describe("chat info", () => {
  it("getChat maps fields and keeps ids as strings", async () => {
    vi.stubGlobal(
      "fetch",
      reply(200, { ok: true, result: { id: -1001234567890, type: "channel", title: "Shop" } }),
    );
    expect(await getChat(TOKEN, "@shop")).toEqual({
      ok: true,
      result: { id: "-1001234567890", type: "channel", title: "Shop", username: null },
    });
  });

  it("getChatMember: channel admin uses can_edit_messages for pinning", async () => {
    vi.stubGlobal(
      "fetch",
      reply(200, {
        ok: true,
        result: {
          status: "administrator",
          can_post_messages: true,
          can_edit_messages: true,
          can_delete_messages: false,
        },
      }),
    );
    const r = await getChatMember(TOKEN, "@shop", "55");
    expect(r).toEqual({
      ok: true,
      result: { status: "administrator", canPost: true, canEdit: true, canDelete: false, canPin: true },
    });
  });

  it("getChatMember: supergroup admin without can_post_messages may post; creator has all", async () => {
    vi.stubGlobal("fetch", reply(200, { ok: true, result: { status: "administrator", can_pin_messages: true } }));
    const a = await getChatMember(TOKEN, "-100", "55");
    expect(a.ok && a.result.canPost).toBe(true);
    expect(a.ok && a.result.canPin).toBe(true);
    vi.stubGlobal("fetch", reply(200, { ok: true, result: { status: "creator" } }));
    const c = await getChatMember(TOKEN, "-100", "55");
    expect(c).toEqual({
      ok: true,
      result: { status: "creator", canPost: true, canEdit: true, canDelete: true, canPin: true },
    });
    vi.stubGlobal("fetch", reply(200, { ok: true, result: { status: "member" } }));
    const m = await getChatMember(TOKEN, "-100", "55");
    expect(m.ok && m.result.canPost).toBe(false);
  });

  it("member count and administrators (ids only)", async () => {
    vi.stubGlobal("fetch", reply(200, { ok: true, result: 1234 }));
    expect(await getChatMemberCount(TOKEN, "@shop")).toEqual({ ok: true, result: 1234 });
    vi.stubGlobal(
      "fetch",
      reply(200, { ok: true, result: [{ user: { id: 1, first_name: "A" } }, { user: { id: 2 } }] }),
    );
    expect(await getChatAdministrators(TOKEN, "@shop")).toEqual({ ok: true, result: ["1", "2"] });
  });
});

describe("send", () => {
  it("sendText builds the body and flags", async () => {
    const f = reply(200, okMsg(9));
    vi.stubGlobal("fetch", f);
    const r = await sendText(TOKEN, "@shop", "hello", {
      silent: true,
      protect: true,
      linkPreview: false,
      businessConnectionId: "bc1",
    });
    expect(r).toEqual({ ok: true, result: { messageId: "9", chatId: "-1001234567890" } });
    expect(lastUrl(f)).toBe("https://api.telegram.org/bot123:TEST/sendMessage");
    expect(lastBody(f)).toMatchObject({
      chat_id: "@shop",
      text: "hello",
      disable_notification: true,
      protect_content: true,
      link_preview_options: { is_disabled: true },
      business_connection_id: "bc1",
    });
  });

  it("refuses too-long text locally without a request", async () => {
    const f = reply(200, okMsg());
    vi.stubGlobal("fetch", f);
    const r = await sendText(TOKEN, "1", "x".repeat(4097));
    expect(r).toMatchObject({ ok: false, status: 0, description: "too long: text 4096" });
    expect(f).not.toHaveBeenCalled();
  });

  it("caption 1025 is refused, 1024 is sent", async () => {
    const f = reply(200, okMsg());
    vi.stubGlobal("fetch", f);
    expect(await sendPhotoUrl(TOKEN, "1", "https://x.test/a.jpg", "c".repeat(1025))).toMatchObject({
      ok: false,
      description: "too long: caption 1024",
    });
    expect(f).not.toHaveBeenCalled();
    expect((await sendPhotoUrl(TOKEN, "1", "https://x.test/a.jpg", "c".repeat(1024))).ok).toBe(true);
    expect(lastBody(f).photo).toBe("https://x.test/a.jpg");
  });

  it("video streams and carries size; document and non-https url", async () => {
    const f = reply(200, okMsg());
    vi.stubGlobal("fetch", f);
    await sendVideoUrl(TOKEN, "1", "https://x.test/v.mp4", "hi", { width: 720, height: 1280, duration: 9 });
    expect(lastBody(f)).toMatchObject({ supports_streaming: true, width: 720, height: 1280, duration: 9 });
    await sendDocumentUrl(TOKEN, "1", "https://x.test/f.pdf");
    expect(lastUrl(f)).toContain("/sendDocument");
    const n = f.mock.calls.length;
    expect((await sendPhotoUrl(TOKEN, "1", "http://x.test/a.jpg")).ok).toBe(false);
    expect(f.mock.calls.length).toBe(n);
  });

  it("album: 1 or 11 items refused, caption on first item only", async () => {
    const f = reply(200, { ok: true, result: [okMsg(1).result, okMsg(2).result] });
    vi.stubGlobal("fetch", f);
    const pic = { type: "photo" as const, url: "https://x.test/a.jpg" };
    expect((await sendMediaGroupUrl(TOKEN, "1", [pic])).ok).toBe(false);
    expect((await sendMediaGroupUrl(TOKEN, "1", Array(11).fill(pic))).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
    const r = await sendMediaGroupUrl(TOKEN, "1", [pic, pic], "cap");
    expect(r).toEqual({ ok: true, result: { messageIds: ["1", "2"], chatId: "-1001234567890" } });
    const media = lastBody(f).media;
    expect(media[0].caption).toBe("cap");
    expect(media[1].caption).toBeUndefined();
    const doc = { type: "document" as const, url: "https://x.test/a.pdf" };
    expect((await sendMediaGroupUrl(TOKEN, "1", [pic, doc])).ok).toBe(false);
  });

  it("poll: limits, quiz index, channel forces anonymous", async () => {
    const f = reply(200, okMsg());
    vi.stubGlobal("fetch", f);
    expect((await sendPoll(TOKEN, "1", { question: "q", options: ["a"] })).ok).toBe(false);
    expect((await sendPoll(TOKEN, "1", { question: "q", options: Array(13).fill("a") })).ok).toBe(false);
    expect((await sendPoll(TOKEN, "1", { question: "q", options: ["a", "b".repeat(101)] })).ok).toBe(false);
    expect((await sendPoll(TOKEN, "1", { question: "q".repeat(301), options: ["a", "b"] })).ok).toBe(false);
    expect((await sendPoll(TOKEN, "1", { question: "q", options: ["a", "b"], quiz: true })).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
    const ch = await sendPoll(TOKEN, "@shop", {
      question: "q",
      options: ["a", "b"],
      anonymous: false,
      chatType: "channel",
    });
    expect(ch).toMatchObject({ ok: true, result: { anonymous: true } });
    expect(lastBody(f).is_anonymous).toBe(true);
    expect(lastBody(f).options).toEqual([{ text: "a" }, { text: "b" }]);
    const g = await sendPoll(TOKEN, "-100", {
      question: "q",
      options: ["a", "b"],
      anonymous: false,
      quiz: true,
      correctOption: 1,
      explanation: "why",
    });
    expect(g).toMatchObject({ ok: true, result: { anonymous: false } });
    expect(lastBody(f)).toMatchObject({ type: "quiz", correct_option_id: 1, explanation: "why" });
  });

  it("location, venue, contact", async () => {
    const f = reply(200, okMsg());
    vi.stubGlobal("fetch", f);
    expect((await sendLocation(TOKEN, "1", 91, 0)).ok).toBe(false);
    expect((await sendLocation(TOKEN, "1", 36.19, 44.01)).ok).toBe(true);
    expect((await sendVenue(TOKEN, "1", { latitude: 36, longitude: 44, title: "Shop", address: "Erbil" })).ok).toBe(true);
    expect(lastUrl(f)).toContain("/sendVenue");
    expect((await sendContact(TOKEN, "1", { phone: "+9647", firstName: "A" })).ok).toBe(true);
    expect(lastBody(f)).toMatchObject({ phone_number: "+9647", first_name: "A" });
  });
});

describe("manage", () => {
  it("edit text and caption validate and call the right methods", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await editText(TOKEN, "1", "5", "new")).ok).toBe(true);
    expect(lastUrl(f)).toContain("/editMessageText");
    expect(lastBody(f)).toMatchObject({ chat_id: "1", message_id: 5, text: "new" });
    expect((await editCaption(TOKEN, "1", "5", "c")).ok).toBe(true);
    expect(lastUrl(f)).toContain("/editMessageCaption");
    const n = f.mock.calls.length;
    expect((await editCaption(TOKEN, "1", "5", "c".repeat(1025))).ok).toBe(false);
    expect((await editText(TOKEN, "1", "abc", "x")).ok).toBe(false);
    expect(f.mock.calls.length).toBe(n);
  });

  it("deleteMessages takes 1 to 100 ids", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await deleteMessages(TOKEN, "1", [])).ok).toBe(false);
    expect((await deleteMessages(TOKEN, "1", Array.from({ length: 101 }, (_, i) => String(i + 1)))).ok).toBe(false);
    expect((await deleteMessages(TOKEN, "1", ["1", "2"])).ok).toBe(true);
    expect(lastBody(f).message_ids).toEqual([1, 2]);
  });

  it("pin, unpin, unpinAll, leave", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    await pinMessage(TOKEN, "1", "5", true);
    expect(lastBody(f)).toMatchObject({ message_id: 5, disable_notification: true });
    await unpinMessage(TOKEN, "1", "5");
    expect(lastUrl(f)).toContain("/unpinChatMessage");
    await unpinAll(TOKEN, "1");
    expect(lastUrl(f)).toContain("/unpinAllChatMessages");
    await leaveChat(TOKEN, "1");
    expect(lastUrl(f)).toContain("/leaveChat");
  });

  it("reaction: allowed emoji goes, others refused, null clears", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await setReaction(TOKEN, "1", "5", "🔥")).ok).toBe(true);
    expect(lastBody(f).reaction).toEqual([{ type: "emoji", emoji: "🔥" }]);
    // heart with the variation selector is normalised
    expect((await setReaction(TOKEN, "1", "5", "❤️")).ok).toBe(true);
    expect(lastBody(f).reaction).toEqual([{ type: "emoji", emoji: "❤" }]);
    const n = f.mock.calls.length;
    expect(await setReaction(TOKEN, "1", "5", "🦖")).toMatchObject({ ok: false, status: 0 });
    expect(f.mock.calls.length).toBe(n);
    await setReaction(TOKEN, "1", "5", null);
    expect(lastBody(f).reaction).toEqual([]);
  });
});

describe("errors", () => {
  it("400 passes the description through", async () => {
    vi.stubGlobal("fetch", reply(400, { ok: false, error_code: 400, description: "Bad Request: chat not found" }));
    expect(await sendText(TOKEN, "1", "hi")).toMatchObject({ ok: false, code: 400 });
  });

  it("429 keeps retry_after", async () => {
    vi.stubGlobal(
      "fetch",
      reply(429, { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 12 } }),
    );
    expect(await sendText(TOKEN, "1", "hi")).toMatchObject({ ok: false, code: 429, retryAfter: 12 });
  });

  it("403 kicked", async () => {
    vi.stubGlobal(
      "fetch",
      reply(403, { ok: false, error_code: 403, description: "Forbidden: bot was kicked from the channel chat" }),
    );
    expect(await sendText(TOKEN, "@shop", "hi")).toMatchObject({ ok: false, code: 403 });
  });

  it("network error never throws and never carries the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("boom 123:TEST"); }));
    const r = await sendText(TOKEN, "1", "hi");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("token echoed by Telegram is scrubbed", async () => {
    vi.stubGlobal("fetch", reply(401, { ok: false, error_code: 401, description: "bad 123:TEST" }));
    const r = await sendText(TOKEN, "1", "hi");
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});
