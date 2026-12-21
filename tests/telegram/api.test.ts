import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fileUrl,
  getFileInfo,
  getMe,
  setWebhook,
  tgCall,
  tgErrorText,
  tgFailure,
  type TgErr,
} from "@/lib/telegram/api";

const TOKEN = "123:TEST";
const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("tgCall", () => {
  it("builds the URL and returns the result", async () => {
    const f = reply(200, { ok: true, result: { id: 9007199254740991, username: "bot" } });
    vi.stubGlobal("fetch", f);
    const r = await getMe(TOKEN);
    expect(r).toEqual({ ok: true, result: { id: "9007199254740991", username: "bot" } });
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://api.telegram.org/bot123:TEST/getMe",
    );
  });
  it("401 is a token failure", async () => {
    vi.stubGlobal("fetch", reply(401, { ok: false, error_code: 401, description: "Unauthorized" }));
    const r = (await tgCall(TOKEN, "getMe")) as TgErr;
    expect(r.ok).toBe(false);
    expect(tgFailure(r)).toBe("token");
  });
  it("403 blocked is gone", async () => {
    vi.stubGlobal(
      "fetch",
      reply(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }),
    );
    expect(tgFailure((await tgCall(TOKEN, "sendMessage")) as TgErr)).toBe("gone");
  });
  it("429 carries retry_after", async () => {
    vi.stubGlobal(
      "fetch",
      reply(429, { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 7 } }),
    );
    const r = (await tgCall(TOKEN, "sendMessage")) as TgErr;
    expect(r.retryAfter).toBe(7);
    expect(tgFailure(r)).toBe("rate");
  });
  it("400 too long and chat not found", async () => {
    vi.stubGlobal("fetch", reply(400, { ok: false, error_code: 400, description: "Bad Request: message is too long" }));
    expect(tgFailure((await tgCall(TOKEN, "sendMessage")) as TgErr)).toBe("too_long");
    vi.stubGlobal("fetch", reply(400, { ok: false, error_code: 400, description: "Bad Request: chat not found" }));
    expect(tgFailure((await tgCall(TOKEN, "sendMessage")) as TgErr)).toBe("gone");
  });
  it("network throw returns status 0 and never throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error(`fail https://x/bot${TOKEN}/y`); }));
    const r = (await tgCall(TOKEN, "getMe")) as TgErr;
    expect(r.status).toBe(0);
    expect(tgFailure(r)).toBe("other");
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
  it("5xx is other", async () => {
    vi.stubGlobal("fetch", reply(502, { ok: false, error_code: 502, description: "Bad Gateway" }));
    expect(tgFailure((await tgCall(TOKEN, "getMe")) as TgErr)).toBe("other");
  });
  it("token never appears in error text", async () => {
    vi.stubGlobal("fetch", reply(400, { ok: false, error_code: 400, description: `bad url bot${TOKEN}/x` }));
    const r = (await tgCall(TOKEN, "getMe")) as TgErr;
    expect(r.description).not.toContain(TOKEN);
    expect(tgErrorText({ ...r, description: `x ${TOKEN}` }, TOKEN)).not.toContain(TOKEN);
    expect(tgErrorText({ ...r, description: "a".repeat(500) }).length).toBe(300);
  });
});

describe("helpers", () => {
  it("setWebhook sends secret and default updates", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    await setWebhook(TOKEN, { url: "https://a/b", secret: "s" });
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({
      url: "https://a/b",
      secret_token: "s",
      allowed_updates: ["message", "callback_query"],
      max_connections: 40,
      drop_pending_updates: false,
    });
  });
  it("getFileInfo and fileUrl", async () => {
    vi.stubGlobal("fetch", reply(200, { ok: true, result: { file_path: "voice/f.oga", file_size: 12 } }));
    expect(await getFileInfo(TOKEN, "F")).toEqual({ ok: true, result: { path: "voice/f.oga", size: 12 } });
    expect(fileUrl(TOKEN, "voice/f.oga")).toBe("https://api.telegram.org/file/bot123:TEST/voice/f.oga");
  });
});
