import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteCommands,
  getCommands,
  getDescription,
  getMenuButton,
  getName,
  getShortDescription,
  isUnsupported,
  removeProfilePhoto,
  setCommands,
  setDescription,
  setMenuButtonCommands,
  setMenuButtonWebApp,
  setName,
  setProfilePhoto,
  setShortDescription,
} from "@/lib/telegram/api-profile";

const TOKEN = "123:TEST";
const reply = (status: number, body: unknown) =>
  vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify(body), { status }));
const sent = (f: ReturnType<typeof reply>) => {
  const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
  return { url, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body };
};

afterEach(() => vi.unstubAllGlobals());

describe("name and descriptions", () => {
  it("sets with language code", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await setName(TOKEN, "Shop", "ku")).ok).toBe(true);
    expect(sent(f).url).toBe("https://api.telegram.org/bot123:TEST/setMyName");
    expect(sent(f).body).toEqual({ name: "Shop", language_code: "ku" });
  });
  it("omits language_code when not given, sends empty string when empty", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    await setDescription(TOKEN, "d");
    expect(sent(f).body).toEqual({ description: "d" });
    const g = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", g);
    await setShortDescription(TOKEN, "s", "");
    expect(sent(g).body).toEqual({ short_description: "s", language_code: "" });
  });
  it("refuses too long text and bad language, no request", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await setName(TOKEN, "x".repeat(65))).ok).toBe(false);
    expect((await setDescription(TOKEN, "x".repeat(513))).ok).toBe(false);
    expect((await setShortDescription(TOKEN, "x".repeat(121))).ok).toBe(false);
    expect((await setName(TOKEN, "ok", "kur")).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it("reads map the answer", async () => {
    vi.stubGlobal("fetch", reply(200, { ok: true, result: { name: "N", description: "D", short_description: "S" } }));
    expect(await getName(TOKEN)).toEqual({ ok: true, result: "N" });
    expect(await getDescription(TOKEN)).toEqual({ ok: true, result: "D" });
    expect(await getShortDescription(TOKEN)).toEqual({ ok: true, result: "S" });
  });
});

describe("commands", () => {
  it("validates the command shape and count", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await setCommands(TOKEN, [{ command: "Start", description: "x" }])).ok).toBe(false);
    expect((await setCommands(TOKEN, [{ command: "a".repeat(33), description: "x" }])).ok).toBe(false);
    expect((await setCommands(TOKEN, [{ command: "a", description: "" }])).ok).toBe(false);
    expect((await setCommands(TOKEN, [{ command: "a", description: "x".repeat(257) }])).ok).toBe(false);
    expect((await setCommands(TOKEN, [{ command: "a", description: "x" }, { command: "a", description: "y" }])).ok).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => ({ command: `c${i}`, description: "x" }));
    expect((await setCommands(TOKEN, many)).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it("sends scope and language", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    await setCommands(TOKEN, [{ command: "price", description: "Prices" }], {
      lang: "ar",
      scope: { type: "all_private_chats" },
    });
    expect(sent(f).body).toEqual({
      commands: [{ command: "price", description: "Prices" }],
      scope: { type: "all_private_chats" },
      language_code: "ar",
    });
  });
  it("get and delete", async () => {
    vi.stubGlobal("fetch", reply(200, { ok: true, result: [{ command: "a", description: "b" }] }));
    expect(await getCommands(TOKEN)).toEqual({ ok: true, result: [{ command: "a", description: "b" }] });
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    await deleteCommands(TOKEN);
    expect(sent(f).url).toContain("/deleteMyCommands");
  });
});

describe("menu button", () => {
  it("commands and web app", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    await setMenuButtonCommands(TOKEN);
    expect(sent(f).body).toEqual({ menu_button: { type: "commands" } });
    const g = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", g);
    await setMenuButtonWebApp(TOKEN, { text: "Shop", url: "https://gituas.com/s" });
    expect(sent(g).body).toEqual({
      menu_button: { type: "web_app", text: "Shop", web_app: { url: "https://gituas.com/s" } },
    });
  });
  it("refuses http links and bad text", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await setMenuButtonWebApp(TOKEN, { text: "Shop", url: "http://x.com" })).ok).toBe(false);
    expect((await setMenuButtonWebApp(TOKEN, { text: "", url: "https://x.com" })).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it("reads the button", async () => {
    vi.stubGlobal("fetch", reply(200, { ok: true, result: { type: "commands" } }));
    expect(await getMenuButton(TOKEN)).toEqual({ ok: true, result: { type: "commands" } });
  });
});

describe("profile photo", () => {
  const png = { bytes: new Uint8Array(4), filename: "a.png", mime: "image/png", size: 4 };
  it("uploads multipart with an attach reference", async () => {
    const f = reply(200, { ok: true, result: true });
    vi.stubGlobal("fetch", f);
    expect((await setProfilePhoto(TOKEN, png)).ok).toBe(true);
    const { url, body } = sent(f);
    expect(url).toContain("/setMyProfilePhoto");
    expect(body).toBeInstanceOf(FormData);
    expect(JSON.parse(String((body as FormData).get("photo")))).toEqual({
      type: "static",
      photo: "attach://photo_file",
    });
  });
  it("404 means unsupported so the UI can show the BotFather fallback", async () => {
    vi.stubGlobal("fetch", reply(404, { ok: false, error_code: 404, description: "Not Found" }));
    const r = await setProfilePhoto(TOKEN, png);
    expect(r.ok).toBe(false);
    expect(isUnsupported(r)).toBe(true);
    const g = await removeProfilePhoto(TOKEN);
    expect(isUnsupported(g)).toBe(true);
  });
  it("other failures are not unsupported; 11 MB and non-image refused locally", async () => {
    const f = reply(400, { ok: false, error_code: 400, description: "Bad Request" });
    vi.stubGlobal("fetch", f);
    expect(isUnsupported(await removeProfilePhoto(TOKEN))).toBe(false);
    const calls = f.mock.calls.length;
    expect((await setProfilePhoto(TOKEN, { ...png, size: 11 * 1024 * 1024 })).ok).toBe(false);
    expect((await setProfilePhoto(TOKEN, { ...png, mime: "image/gif" })).ok).toBe(false);
    expect(f.mock.calls.length).toBe(calls);
  });
});

describe("errors", () => {
  it("429, 403 and network never throw nor leak the token", async () => {
    vi.stubGlobal("fetch", reply(429, { ok: false, error_code: 429, description: "slow", parameters: { retry_after: 3 } }));
    expect(await setName(TOKEN, "x")).toMatchObject({ ok: false, retryAfter: 3 });
    vi.stubGlobal("fetch", reply(403, { ok: false, error_code: 403, description: `kicked ${TOKEN}` }));
    expect(JSON.stringify(await setName(TOKEN, "x"))).not.toContain(TOKEN);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error(TOKEN); }));
    const r = await setName(TOKEN, "x");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});
