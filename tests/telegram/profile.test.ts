import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), update: vi.fn() },
  oAuthCredential: { findFirst: vi.fn() },
  head: vi.fn(),
  variants: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/vault", () => ({ vaultEncrypt: (s: string) => s, vaultDecrypt: () => "123:TEST" }));
vi.mock("@/lib/storage", () => ({ head: h.head, publicUrl: (p: string) => `https://media.test/${p}`, isStorageHost: () => true }));
vi.mock("@/lib/image-pipeline", () => ({ buildAllVariants: h.variants }));

import {
  buildDefaults,
  COMMAND_TEXT,
  defaultsFromShop,
  readProfile,
  readWelcome,
  saveProfile,
  saveWelcome,
  setPhoto,
} from "@/lib/telegram/profile";

const TOKEN = "123:TEST";
const STORE = { id: "s1", tenantId: "t1", name: "Rozh Shop", videoLang: null, shopPlace: "Erbil", tgBotId: "42", tgWelcome: null };
const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
const err = (status: number, description: string) =>
  new Response(JSON.stringify({ ok: false, error_code: status, description }), { status });

function fetchBy(map: Record<string, (body: Record<string, unknown>) => Response>, log: Array<{ m: string; body: Record<string, unknown> }> = []) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const m = String(url).split("/").pop() as string;
    let body: Record<string, unknown> = {};
    if (typeof init?.body === "string") body = JSON.parse(init.body);
    log.push({ m, body });
    return (map[m] ?? (() => ok(true)))(body);
  });
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.stubEnv("TELEGRAM_TENANTS", "");
  for (const f of [h.store.findFirst, h.store.update, h.oAuthCredential.findFirst, h.head, h.variants]) f.mockReset();
  h.store.findFirst.mockResolvedValue({ ...STORE });
  h.store.update.mockResolvedValue({});
  h.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: "x" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("saveProfile", () => {
  it("validates lengths and commands before any call, one bad field does not stop the others", async () => {
    const log: Array<{ m: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", fetchBy({}, log));
    const r = await saveProfile("s1", "t1", {
      name: { "": "x".repeat(65), en: "Shop" },
      short: { "": "y".repeat(121) },
      description: { ar: "z".repeat(513) },
      commands: { "": [{ command: "Bad Cmd", description: "x" }], en: [{ command: "start", description: "Start" }] },
    });
    if (!r.ok) throw new Error("gate");
    expect(r.fields.name).toMatchObject({ ok: false, code: "invalid" });
    expect(r.fields["short"]).toMatchObject({ ok: false, code: "invalid" });
    expect(r.fields["description:ar"]).toMatchObject({ ok: false, code: "invalid" });
    expect(r.fields.commands).toMatchObject({ ok: false, code: "invalid" });
    expect(r.fields["name:en"]).toEqual({ ok: true });
    expect(r.fields["commands:en"]).toEqual({ ok: true });
    expect(log.map((l) => l.m)).toEqual(["setMyName", "setMyCommands"]);
  });

  it("rejects too many and duplicate commands", async () => {
    vi.stubGlobal("fetch", fetchBy({}));
    const many = Array.from({ length: 101 }, (_, i) => ({ command: `c${i}`, description: "d" }));
    const r = await saveProfile("s1", "t1", { commands: { "": many, ar: [{ command: "a", description: "d" }, { command: "a", description: "d" }] } });
    if (!r.ok) throw new Error("gate");
    expect(r.fields.commands.ok).toBe(false);
    expect(r.fields["commands:ar"].ok).toBe(false);
  });

  it("reports a partial failure per field and keeps going; empty text and empty commands clear", async () => {
    const log: Array<{ m: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      fetchBy({ setMyName: () => err(400, "Bad Request: name is invalid"), setMyShortDescription: () => ok(true), deleteMyCommands: () => ok(true) }, log),
    );
    const r = await saveProfile("s1", "t1", { name: { "": "Shop" }, short: { "": "" }, commands: { ar: [] }, menu: "commands" });
    if (!r.ok) throw new Error("gate");
    expect(r.fields.name).toMatchObject({ ok: false, code: "telegram" });
    expect(r.fields.short).toEqual({ ok: true });
    expect(r.fields["commands:ar"]).toEqual({ ok: true });
    expect(r.fields.menu).toEqual({ ok: true });
    expect(log.find((l) => l.m === "setMyShortDescription")?.body).toEqual({ short_description: "", language_code: "" });
    expect(log.find((l) => l.m === "deleteMyCommands")?.body).toEqual({ language_code: "ar" });
    expect(log.find((l) => l.m === "setChatMenuButton")?.body).toEqual({ menu_button: { type: "commands" } });
  });

  it("is refused for another tenant's store", async () => {
    h.store.findFirst.mockResolvedValue(null);
    const r = await saveProfile("s1", "other", { name: { "": "A" } });
    expect(r).toMatchObject({ ok: false, code: "no_store" });
    expect(h.store.findFirst.mock.calls[0][0].where).toEqual({ id: "s1", tenantId: "other" });
  });
});

describe("readProfile", () => {
  it("one failing field never hides the others", async () => {
    vi.stubGlobal(
      "fetch",
      fetchBy({
        getMyName: (b) => ok({ name: b.language_code === "ar" ? "اسم" : "Shop" }),
        getMyShortDescription: () => err(500, "oops"),
        getMyDescription: () => ok({ description: "d" }),
        getMyCommands: () => ok([{ command: "start", description: "Start" }]),
        getChatMenuButton: () => ok({ type: "commands" }),
      }),
    );
    const r = await readProfile("s1");
    if (!r.ok) throw new Error("gate");
    expect(r.profile.name.ar).toEqual({ ok: true, value: "اسم" });
    expect(r.profile.name[""]).toEqual({ ok: true, value: "Shop" });
    expect(r.profile.short.en).toMatchObject({ ok: false, code: "telegram" });
    expect(r.profile.description.en).toEqual({ ok: true, value: "d" });
    expect(r.profile.commands[""]).toEqual({ ok: true, value: [{ command: "start", description: "Start" }] });
    expect(r.profile.menu).toEqual({ ok: true, value: "commands" });
  });

  it("never puts the token in any result", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMyName: () => err(401, `Unauthorized ${TOKEN}`) }));
    const r = await readProfile("s1");
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});

describe("defaults", () => {
  it("fit Telegram's limits in every language and carry the shop name", () => {
    for (const main of ["ckb", "ar", "en"] as const) {
      const d = buildDefaults({ name: "Rozh Shop", place: "Erbil" }, main);
      for (const l of ["", "ar", "en"] as const) {
        expect([...d.name[l]].length).toBeLessThanOrEqual(64);
        expect([...d.short[l]].length).toBeLessThanOrEqual(120);
        expect([...d.description[l]].length).toBeLessThanOrEqual(512);
        expect(d.commands[l].map((c) => c.command)).toEqual(["start", "products", "order", "contact", "location"]);
        expect(d.short[l]).toContain("Rozh Shop");
      }
    }
  });

  it("puts Kurdish in the default slot, Arabic and English in theirs", () => {
    const d = buildDefaults({ name: "S" });
    expect(d.welcome).toContain("بەخێربێیت");
    expect(d.description.ar).toContain("أهلاً");
    expect(d.description.en).toContain("Welcome to S");
    expect(d.description[""]).toContain("/products - ");
  });

  it("a very long shop name still fits", () => {
    const d = buildDefaults({ name: "N".repeat(200), place: "P".repeat(200) });
    expect([...d.name[""]].length).toBe(64);
    expect([...d.short[""]].length).toBeLessThanOrEqual(120);
    expect([...d.description[""]].length).toBeLessThanOrEqual(512);
  });

  it("defaultsFromShop reads the store, uses its language and makes no network call", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    h.store.findFirst.mockResolvedValue({ ...STORE, videoLang: "ar" });
    const r = await defaultsFromShop("s1");
    if (!r.ok) throw new Error("gate");
    expect(r.defaults.description[""]).toContain("أهلاً");
    expect(f).not.toHaveBeenCalled();
  });

  it("outside Iraq the text everyone reads is English, unless the shop works in Arabic", async () => {
    for (const [videoLang, start] of [[null, "Welcome to"], ["ckb", "Welcome to"], ["ar", "أهلاً"]] as const) {
      h.store.findFirst.mockResolvedValue({ ...STORE, videoLang, tenant: { region: "outside" } });
      const r = await defaultsFromShop("s1");
      if (!r.ok) throw new Error("gate");
      expect(r.defaults.welcome).toContain(start);
    }
    h.store.findFirst.mockResolvedValue({ ...STORE, videoLang: null, tenant: { region: "iraq" } });
    const home = await defaultsFromShop("s1");
    if (!home.ok) throw new Error("gate");
    expect(home.defaults.welcome).toContain("بەخێربێیت");
  });

  it("COMMAND_TEXT has plain requests and no start", () => {
    expect(COMMAND_TEXT.products).toBe("show my products");
    expect(COMMAND_TEXT.start).toBeUndefined();
  });
});

describe("welcome", () => {
  it("saves, reads, clears and limits", async () => {
    expect(await saveWelcome("s1", "  Hello  ")).toEqual({ ok: true });
    expect(h.store.update).toHaveBeenLastCalledWith({ where: { id: "s1" }, data: { tgWelcome: "Hello" } });
    await saveWelcome("s1", "   ");
    expect(h.store.update).toHaveBeenLastCalledWith({ where: { id: "s1" }, data: { tgWelcome: null } });
    expect(await saveWelcome("s1", "x".repeat(1001))).toMatchObject({ ok: false, code: "too_long" });
    h.store.findFirst.mockResolvedValue({ ...STORE, tgWelcome: "Hi" });
    expect(await readWelcome("s1")).toBe("Hi");
  });
});

describe("photo", () => {
  const sq = { ratio: "RATIO_1_1", buffer: Buffer.from("jpeg") };
  beforeEach(() => {
    h.head.mockResolvedValue({ contentType: "image/png", size: 1000 });
    h.variants.mockResolvedValue([{ ratio: "RATIO_16_9", buffer: Buffer.from("x") }, sq]);
  });

  it("refuses a picture that is not under this workspace", async () => {
    expect(await setPhoto("s1", "merchant/other/a.png")).toMatchObject({ ok: false, code: "bad_path" });
    expect(await setPhoto("s1", "https://evil.test/a.png")).toMatchObject({ ok: false, code: "bad_path" });
  });

  it("uploads the square JPEG", async () => {
    const log: Array<{ m: string; body: Record<string, unknown> }> = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const m = String(url).split("/").pop() as string;
      log.push({ m, body: {} });
      if (m === "setMyProfilePhoto") expect(init?.body).toBeInstanceOf(FormData);
      return m === "setMyProfilePhoto" ? ok(true) : new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });
    vi.stubGlobal("fetch", f);
    expect(await setPhoto("s1", "merchant/t1/shop.png")).toEqual({ ok: true });
    expect(log.map((l) => l.m)).toEqual(["shop.png", "setMyProfilePhoto"]);
  });

  it("answers unsupported with the BotFather fallback key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith("setMyProfilePhoto") ? err(404, "Not Found") : new Response(new Uint8Array([1]), { status: 200 }),
      ),
    );
    const r = await setPhoto("s1", "merchant/t1/shop.png");
    expect(r).toMatchObject({ ok: false, code: "unsupported", fallbackKey: "photo_botfather" });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("refuses a non-picture and a huge file", async () => {
    h.head.mockResolvedValue({ contentType: "application/pdf", size: 10 });
    expect(await setPhoto("s1", "merchant/t1/a.pdf")).toMatchObject({ code: "not_image" });
    h.head.mockResolvedValue({ contentType: "image/png", size: 11 * 1024 * 1024 });
    expect(await setPhoto("s1", "merchant/t1/a.png")).toMatchObject({ code: "too_big" });
  });
});

describe("flag off", () => {
  it("every entry point answers flag_off and makes no call", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await readProfile("s1")).toMatchObject({ code: "flag_off" });
    expect(await saveProfile("s1", "t1", { name: { "": "A" } })).toMatchObject({ code: "flag_off" });
    expect(await defaultsFromShop("s1")).toMatchObject({ code: "flag_off" });
    expect(await saveWelcome("s1", "Hi")).toMatchObject({ code: "flag_off" });
    expect(await readWelcome("s1")).toBeNull();
    expect(await setPhoto("s1", "merchant/t1/a.png")).toMatchObject({ code: "flag_off" });
    expect(f).not.toHaveBeenCalled();
    expect(h.store.update).not.toHaveBeenCalled();
  });
});
