import { afterEach, describe, expect, it, vi } from "vitest";
import { sendTgMessage, sendTgOwnerText } from "@/lib/telegram/send";

const TOKEN = "123:TEST";
const okBody = { ok: true, result: { message_id: 77 } };
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const sent = (f: ReturnType<typeof reply>, i = 0) => {
  const c = f.mock.calls[i] as unknown as [string, { body: string }];
  return { url: c[0], body: JSON.parse(c[1].body) };
};

afterEach(() => vi.unstubAllGlobals());

describe("sendTgMessage", () => {
  it("sends plain text", async () => {
    const f = reply(200, okBody);
    vi.stubGlobal("fetch", f);
    const r = await sendTgMessage(TOKEN, "42", { text: "hi" });
    expect(r).toEqual({ ok: true, id: "77", recipientId: "42" });
    const s = sent(f);
    expect(s.url).toContain("/sendMessage");
    expect(s.body).toEqual({ chat_id: "42", text: "hi" });
  });
  it("maps quick replies to inline buttons and drops a long payload", async () => {
    const f = reply(200, okBody);
    vi.stubGlobal("fetch", f);
    await sendTgMessage(TOKEN, "42", {
      text: "pick",
      quick_replies: [
        { content_type: "text", title: "Price", payload: "gt:price:ckb" },
        { content_type: "text", title: "Long", payload: "x".repeat(65) },
      ],
    });
    expect(sent(f).body.reply_markup).toEqual({ inline_keyboard: [[{ text: "Price", callback_data: "gt:price:ckb" }]] });
  });
  it("refuses text over 4096 without calling the API", async () => {
    const f = reply(200, okBody);
    vi.stubGlobal("fetch", f);
    const r = await sendTgMessage(TOKEN, "42", { text: "a".repeat(4097) });
    expect(r).toEqual({ ok: false, failure: "too_long", error: "text > 4096" });
    expect(f).not.toHaveBeenCalled();
  });
  it("maps 403 to gone and 401 to token", async () => {
    vi.stubGlobal("fetch", reply(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }));
    expect(await sendTgMessage(TOKEN, "42", { text: "x" })).toMatchObject({ ok: false, failure: "gone" });
    vi.stubGlobal("fetch", reply(401, { ok: false, error_code: 401, description: "Unauthorized" }));
    expect(await sendTgMessage(TOKEN, "42", { text: "x" })).toMatchObject({ ok: false, failure: "token" });
  });
  it("429 keeps retry_after in the error text", async () => {
    vi.stubGlobal("fetch", reply(429, { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 9 } }));
    const r = await sendTgMessage(TOKEN, "42", { text: "x" });
    expect(r).toMatchObject({ ok: false, failure: "rate" });
    expect((r as { error: string }).error).toContain("retry_after=9");
  });
  it("a network throw is other and never leaks the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error(`boom ${TOKEN}`); }));
    const r = await sendTgMessage(TOKEN, "42", { text: "x" });
    expect(r).toMatchObject({ ok: false, failure: "other" });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
  it("sends an image attachment with sendPhoto", async () => {
    const f = reply(200, okBody);
    vi.stubGlobal("fetch", f);
    const r = await sendTgMessage(TOKEN, "42", { attachment: { type: "image", payload: { url: "https://x.test/a.jpg" } } });
    expect(r.ok).toBe(true);
    expect(sent(f).url).toContain("/sendPhoto");
    expect(sent(f).body.photo).toBe("https://x.test/a.jpg");
  });
  it("template element with image becomes a photo with url button; long caption goes as second message", async () => {
    const f = reply(200, okBody);
    vi.stubGlobal("fetch", f);
    await sendTgMessage(TOKEN, "42", {
      attachment: { type: "template", payload: { template_type: "generic", elements: [
        { title: "T", subtitle: "S", image_url: "https://x.test/a.jpg", buttons: [{ type: "web_url", url: "https://x.test", title: "Open" }] },
      ] } },
    });
    const s = sent(f);
    expect(s.body.caption).toBe("T\nS");
    expect(s.body.reply_markup).toEqual({ inline_keyboard: [[{ text: "Open", url: "https://x.test" }]] });
    const g = reply(200, okBody);
    vi.stubGlobal("fetch", g);
    await sendTgMessage(TOKEN, "42", {
      attachment: { type: "template", payload: { template_type: "generic", elements: [{ title: "a".repeat(1100), image_url: "https://x.test/a.jpg" }] } },
    });
    expect(g).toHaveBeenCalledTimes(2);
    expect(sent(g, 0).url).toContain("/sendPhoto");
    expect(sent(g, 1).url).toContain("/sendMessage");
    expect(sent(g, 1).body.text).toHaveLength(1100);
  });
  it("sendTgOwnerText uses the same path", async () => {
    vi.stubGlobal("fetch", reply(200, okBody));
    expect(await sendTgOwnerText(TOKEN, "42", "hello")).toMatchObject({ ok: true, id: "77" });
  });
});
