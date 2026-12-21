import { afterEach, describe, expect, it, vi } from "vitest";
import {
  sendDocumentFile,
  sendMediaGroupFiles,
  sendPhotoFile,
  sendVideoFile,
  sendVoiceFile,
  tgUpload,
} from "@/lib/telegram/api-upload";

const TOKEN = "123:TEST";
const reply = (status: number, body: unknown) =>
  vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify(body), { status }));
const okMsg = { ok: true, result: { message_id: 7, chat: { id: -1001234567890 } } };
const file = (size = 10, mime = "image/png") => ({
  bytes: new Uint8Array(Math.min(size, 16)),
  filename: "a.bin",
  mime,
  size,
});

afterEach(() => vi.unstubAllGlobals());

describe("tgUpload", () => {
  it("sends a FormData body to the method URL and maps the message", async () => {
    const f = reply(200, okMsg);
    vi.stubGlobal("fetch", f);
    const r = await sendPhotoFile(TOKEN, "-1001234567890", file(), { caption: "hi", silent: true });
    expect(r).toEqual({ ok: true, result: { messageId: "7", chatId: "-1001234567890" } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/bot123:TEST/sendPhoto");
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get("chat_id")).toBe("-1001234567890");
    expect(form.get("caption")).toBe("hi");
    expect(form.get("disable_notification")).toBe("true");
    expect(form.get("photo")).toBeInstanceOf(Blob);
  });

  it("refuses a 51 MB document locally, no request", async () => {
    const f = reply(200, okMsg);
    vi.stubGlobal("fetch", f);
    const r = await sendDocumentFile(TOKEN, "1", file(51 * 1024 * 1024, "application/pdf"));
    expect(r).toMatchObject({ ok: false, status: 0, description: expect.stringContaining("too big") });
    expect(f).not.toHaveBeenCalled();
  });

  it("photo cap is 10 MB, video may be 50 MB", async () => {
    const f = reply(200, okMsg);
    vi.stubGlobal("fetch", f);
    const big = file(11 * 1024 * 1024);
    expect((await sendPhotoFile(TOKEN, "1", big)).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect((await sendVideoFile(TOKEN, "1", { ...big, mime: "video/mp4" })).ok).toBe(true);
  });

  it("refuses a caption over 1024", async () => {
    const f = reply(200, okMsg);
    vi.stubGlobal("fetch", f);
    const r = await sendPhotoFile(TOKEN, "1", file(), { caption: "x".repeat(1025) });
    expect(r).toMatchObject({ ok: false, description: "too long: caption 1024" });
    expect(f).not.toHaveBeenCalled();
  });

  it("accepts a stream and checks its real size", async () => {
    const f = reply(200, okMsg);
    vi.stubGlobal("fetch", f);
    const stream = new Response(new Uint8Array(5)).body as ReadableStream;
    const r = await tgUpload(TOKEN, "sendDocument", { chat_id: "1" }, {
      field: "document",
      bytes: stream,
      filename: "a.txt",
      mime: "text/plain",
      size: 5,
    });
    expect(r.ok).toBe(true);
  });

  it("voice accepts OGG and refuses wav", async () => {
    const f = reply(200, okMsg);
    vi.stubGlobal("fetch", f);
    expect((await sendVoiceFile(TOKEN, "1", file(10, "audio/ogg"))).ok).toBe(true);
    const bad = await sendVoiceFile(TOKEN, "1", file(10, "audio/wav"));
    expect(bad).toMatchObject({ ok: false, status: 0 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("429 carries retry_after, 403 comes through", async () => {
    vi.stubGlobal(
      "fetch",
      reply(429, { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 9 } }),
    );
    expect(await sendPhotoFile(TOKEN, "1", file())).toMatchObject({ ok: false, code: 429, retryAfter: 9 });
    vi.stubGlobal("fetch", reply(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }));
    expect(await sendPhotoFile(TOKEN, "1", file())).toMatchObject({ ok: false, code: 403 });
  });

  it("network error never throws and never leaks the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error(`boom bot${TOKEN}`); }));
    const r = await sendPhotoFile(TOKEN, "1", file());
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("scrubs the token from a Telegram description", async () => {
    vi.stubGlobal("fetch", reply(400, { ok: false, error_code: 400, description: `bad ${TOKEN}` }));
    const r = await sendPhotoFile(TOKEN, "1", file());
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});

describe("sendMediaGroupFiles", () => {
  const item = (kind: "photo" | "video" | "document", caption?: string) => ({
    kind,
    file: file(10, "image/png"),
    caption,
  });

  it("refuses 1 and 11 items", async () => {
    const f = reply(200, { ok: true, result: [] });
    vi.stubGlobal("fetch", f);
    expect((await sendMediaGroupFiles(TOKEN, "1", [item("photo")])).ok).toBe(false);
    expect((await sendMediaGroupFiles(TOKEN, "1", Array.from({ length: 11 }, () => item("photo")))).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("refuses documents mixed with photos", async () => {
    const f = reply(200, { ok: true, result: [] });
    vi.stubGlobal("fetch", f);
    expect((await sendMediaGroupFiles(TOKEN, "1", [item("photo"), item("document")])).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("builds attach:// media with the caption on the first item only", async () => {
    const f = reply(200, {
      ok: true,
      result: [
        { message_id: 1, chat: { id: 5 } },
        { message_id: 2, chat: { id: 5 } },
      ],
    });
    vi.stubGlobal("fetch", f);
    const r = await sendMediaGroupFiles(TOKEN, "5", [item("photo", "cap"), item("video")]);
    expect(r).toEqual({ ok: true, result: { messageIds: ["1", "2"], chatId: "5" } });
    const form = (f.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(JSON.parse(String(form.get("media")))).toEqual([
      { type: "photo", media: "attach://f0", caption: "cap" },
      { type: "video", media: "attach://f1" },
    ]);
    expect(form.get("f0")).toBeInstanceOf(Blob);
    expect(form.get("f1")).toBeInstanceOf(Blob);
  });

  it("refuses a caption on a later item or over 1024", async () => {
    const f = reply(200, { ok: true, result: [] });
    vi.stubGlobal("fetch", f);
    expect((await sendMediaGroupFiles(TOKEN, "1", [item("photo"), item("photo", "x")])).ok).toBe(false);
    expect((await sendMediaGroupFiles(TOKEN, "1", [item("photo", "x".repeat(1025)), item("photo")])).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});
