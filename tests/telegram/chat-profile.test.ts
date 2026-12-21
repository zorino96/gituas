import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP29: the owner chat's Telegram profile and settings tools. The libraries are replaced at their edge; what is tested is the tool layer:
// the flag, the limits, what a card says, what execute passes on, that no tool takes a bot token, and that nothing leaks one.

const h = vi.hoisted(() => ({
  storeFind: vi.fn(),
  auditCreate: vi.fn(),
  mediaFind: vi.fn(),
  saveProfile: vi.fn(),
  saveWelcome: vi.fn(),
  setPhoto: vi.fn(),
  defaultsFromShop: vi.fn(),
  listChannels: vi.fn(),
  addChannel: vi.fn(),
  removeChannel: vi.fn(),
  setAutopost: vi.fn(),
  checkBot: vi.fn(),
  repairWebhook: vi.fn(),
  disconnectBot: vi.fn(),
  forget: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: { findFirst: h.storeFind }, auditLog: { create: h.auditCreate }, mcpMedia: { findFirst: h.mediaFind } } }));
vi.mock("@/lib/telegram/profile", async () => {
  const real = await vi.importActual<typeof import("@/lib/telegram/profile")>("@/lib/telegram/profile");
  return { ...real, saveProfile: h.saveProfile, saveWelcome: h.saveWelcome, setPhoto: h.setPhoto, defaultsFromShop: h.defaultsFromShop };
});
vi.mock("@/lib/telegram/channels", () => ({ listChannels: h.listChannels, addChannel: h.addChannel, removeChannel: h.removeChannel, setAutopost: h.setAutopost }));
vi.mock("@/lib/telegram/health", () => ({ checkBot: h.checkBot, repairWebhook: h.repairWebhook }));
vi.mock("@/lib/telegram/account", () => ({ disconnectBot: h.disconnectBot }));
vi.mock("@/lib/shop/forget", () => ({ forgetStoredMessages: h.forget }));

import {
  TELEGRAM_PROFILE_TOOL_NAMES,
  add_telegram_channel,
  disconnect_telegram,
  fill_telegram_profile_from_shop,
  remove_telegram_channel,
  repair_telegram_webhook,
  set_telegram_channel_autopost,
  set_telegram_commands,
  set_telegram_menu_button,
  set_telegram_photo,
  set_telegram_profile,
  set_telegram_welcome,
  telegramProfileTools,
} from "@/lib/chat/tools/more-tg-profile";
import { ToolRefusal, type ChatAttachment, type ToolCtx, type WriteTool } from "@/lib/chat/types";
import { buildDefaults, TG_WELCOME_MAX } from "@/lib/telegram/profile";

const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "T1", userId: "U1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: false, deadline: Date.now() + 20_000, ...over });
const STORE = { id: "S1", name: "Neo Shop", tgBotId: "555", tgBotUsername: "neo_shop_bot" };
const CHANNEL = { id: "C1", chatId: "-1001", kind: "channel", title: "Neo News", username: "neonews", canPost: true, autopost: false, members: 120, membersAt: null };
const TOKEN_SHAPE = /\d{5,16}:[A-Za-z0-9_-]{30,50}/;

const OK_FIELDS = { fields: { name: { ok: true } } };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
  h.storeFind.mockResolvedValue(STORE);
  h.auditCreate.mockResolvedValue({});
  h.saveProfile.mockResolvedValue({ ok: true, ...OK_FIELDS });
  h.saveWelcome.mockResolvedValue({ ok: true });
  h.setPhoto.mockResolvedValue({ ok: true });
  h.defaultsFromShop.mockResolvedValue({ ok: true, defaults: buildDefaults({ name: "Neo Shop", place: "Erbil" }, "ckb") });
  h.listChannels.mockResolvedValue([CHANNEL]);
  h.addChannel.mockResolvedValue({ ok: true, channel: CHANNEL });
  h.removeChannel.mockResolvedValue(true);
  h.setAutopost.mockResolvedValue({ ok: true });
  h.checkBot.mockResolvedValue({ state: "ok", username: "neo_shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: true });
  h.repairWebhook.mockResolvedValue({ ok: true });
  h.disconnectBot.mockResolvedValue({ ok: true, oldBotId: "555" });
  h.forget.mockResolvedValue(3);
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
});

const ARGS: Record<string, unknown> = {
  set_telegram_profile: { name: "Neo" },
  set_telegram_commands: { commands: [{ command: "products", description: "Show products" }] },
  set_telegram_menu_button: {},
  set_telegram_photo: { remove: true },
  set_telegram_welcome: { text: "Hello" },
  fill_telegram_profile_from_shop: {},
  add_telegram_channel: { channel: "@neonews" },
  remove_telegram_channel: { channel: "C1" },
  set_telegram_channel_autopost: { channel: "C1", on: true },
  repair_telegram_webhook: {},
  disconnect_telegram: {},
};

describe("the list", () => {
  it("has the eleven fixed names, once each, all shop tools with a three-language label", () => {
    expect(telegramProfileTools.map((x) => x.name)).toEqual([...TELEGRAM_PROFILE_TOOL_NAMES]);
    expect(new Set(TELEGRAM_PROFILE_TOOL_NAMES).size).toBe(11);
    for (const x of telegramProfileTools) {
      expect(x.kinds).toEqual(["shop"]);
      expect(x.description.length, x.name).toBeGreaterThanOrEqual(40);
      for (const l of ["ckb", "ar", "en"] as const) expect(x.label(l).length, `${x.name} ${l}`).toBeGreaterThan(3);
      expect(x.label("ckb")).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it("settings need the configure right; disconnect is destructive; the autopost switch is standing only when turned on", () => {
    for (const x of telegramProfileTools) expect(x.permission, x.name).toBe("configure");
    expect(disconnect_telegram.risk).toBe("destructive");
    expect(set_telegram_channel_autopost.riskFor?.({ channel: "C1", on: true })).toBe("standing");
    expect(set_telegram_channel_autopost.riskFor?.({ channel: "C1", on: false })).toBe("low");
  });

  it("no tool takes a bot token, and no description asks for one", () => {
    for (const x of telegramProfileTools) {
      const shape = JSON.stringify(Object.keys((x.schema as unknown as { shape: Record<string, unknown> }).shape));
      expect(shape, x.name).not.toMatch(/token|secret|password/i);
      expect(x.description, x.name).not.toMatch(/paste (the|its|your) token|send (me )?the token/i);
    }
    expect(telegramProfileTools.map((x) => x.name).join(" ")).not.toMatch(/(^| )connect_telegram|telegram_token/);
  });

  it("the greeting limit is the library's", () => {
    expect(TG_WELCOME_MAX).toBe(1000);
    expect(set_telegram_welcome.schema.safeParse({ text: "x".repeat(1000) }).success).toBe(true);
    expect(set_telegram_welcome.schema.safeParse({ text: "x".repeat(1001) }).success).toBe(false);
  });
});

describe("flag off", () => {
  it("every card refuses in plain words and every execute answers not ok, with no database or Telegram call", async () => {
    delete process.env.TELEGRAM_ENABLED;
    for (const x of telegramProfileTools as WriteTool[]) {
      await expect(x.card(ctx(), ARGS[x.name]), x.name).rejects.toBeInstanceOf(ToolRefusal);
      const r = await x.execute(ctx(), ARGS[x.name]);
      expect(r.ok, x.name).toBe(false);
      expect(r.text).toMatch(/not available/);
    }
    expect(h.storeFind).not.toHaveBeenCalled();
    for (const f of [h.saveProfile, h.saveWelcome, h.setPhoto, h.addChannel, h.removeChannel, h.setAutopost, h.repairWebhook, h.disconnectBot, h.forget, h.auditCreate]) expect(f).not.toHaveBeenCalled();
  });

  it("a workspace outside the canary list is off too", async () => {
    process.env.TELEGRAM_TENANTS = "T9";
    await expect(set_telegram_welcome.card(ctx(), { text: "Hi" })).rejects.toThrow(/not available/);
    process.env.TELEGRAM_TENANTS = "T1,T9";
    await expect(set_telegram_welcome.card(ctx(), { text: "Hi" })).resolves.toBeTruthy();
  });
});

describe("no bot connected", () => {
  it("every tool says to use the Telegram page and never asks for the token in the chat", async () => {
    h.storeFind.mockResolvedValue(null);
    for (const x of telegramProfileTools as WriteTool[]) {
      const err = await x.card(ctx(), ARGS[x.name]).then(
        () => null,
        (e) => e as Error,
      );
      expect(err, x.name).toBeInstanceOf(ToolRefusal);
      expect(err!.message).toMatch(/\/app\/telegram/);
      expect(err!.message).toMatch(/Never ask for the token in the chat/);
      const r = await x.execute(ctx(), ARGS[x.name]);
      expect(r.ok).toBe(false);
    }
  });
});

describe("set_telegram_profile", () => {
  it("limits: name 64, short 120, description 512 characters (an emoji is one)", () => {
    const s = set_telegram_profile.schema;
    expect(s.safeParse({ name: "a".repeat(64) }).success).toBe(true);
    expect(s.safeParse({ name: "a".repeat(65) }).success).toBe(false);
    expect(s.safeParse({ short: "a".repeat(120) }).success).toBe(true);
    expect(s.safeParse({ short: "a".repeat(121) }).success).toBe(false);
    expect(s.safeParse({ description: "a".repeat(512) }).success).toBe(true);
    expect(s.safeParse({ description: "a".repeat(513) }).success).toBe(false);
    expect(s.safeParse({ name: "😀".repeat(64) }).success).toBe(true);
    expect(s.safeParse({ name: "x", extra: 1 }).success).toBe(false);
    expect(s.safeParse({ language: "ku", name: "x" }).success).toBe(false);
  });

  it("card shows the language and the exact texts, refuses an empty call", async () => {
    const c = await set_telegram_profile.card(ctx(), { language: "ar", name: "متجر", short: "قصير" });
    const text = JSON.stringify(c.lines);
    expect(text).toContain("Arabic");
    expect(text).toContain("متجر");
    expect(text).toContain("قصير");
    await expect(set_telegram_profile.card(ctx(), {})).rejects.toThrow(/at least one/);
    expect(h.saveProfile).not.toHaveBeenCalled();
  });

  it("execute puts each text in the chosen language slot (default is the empty one) and logs only field names", async () => {
    h.saveProfile.mockResolvedValue({ ok: true, fields: { "name:ar": { ok: true }, "short:ar": { ok: true } } });
    const r = await set_telegram_profile.execute(ctx(), { language: "ar", name: "متجر", short: "قصير" });
    expect(r.ok).toBe(true);
    expect(h.saveProfile).toHaveBeenCalledWith("S1", "T1", { name: { ar: "متجر" }, short: { ar: "قصير" } });
    await set_telegram_profile.execute(ctx(), { description: "Kurdish text" });
    expect(h.saveProfile).toHaveBeenLastCalledWith("S1", "T1", { description: { "": "Kurdish text" } });
    const logged = JSON.stringify(h.auditCreate.mock.calls);
    expect(logged).not.toContain("Kurdish text");
    expect(logged).not.toContain("متجر");
  });

  it("one field failing is reported with the ones that worked", async () => {
    h.saveProfile.mockResolvedValue({ ok: true, fields: { name: { ok: true }, short: { ok: false, code: "telegram", message: "Telegram 400: bad" } } });
    const r = await set_telegram_profile.execute(ctx(), { name: "A", short: "B" });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Updated: name/);
    expect(r.text).toMatch(/short: Telegram 400/);
  });

  it("a library gate (bot gone meanwhile) is a plain failure", async () => {
    h.saveProfile.mockResolvedValue({ ok: false, code: "no_bot", message: "no bot connected" });
    const r = await set_telegram_profile.execute(ctx(), { name: "A" });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/\/app\/telegram/);
  });
});

describe("set_telegram_commands", () => {
  const cmd = (i: number) => ({ command: `c${i}`, description: "d" });

  it("up to 100 commands; 101 is refused by the schema", () => {
    expect(set_telegram_commands.schema.safeParse({ commands: Array.from({ length: 100 }, (_, i) => cmd(i)) }).success).toBe(true);
    expect(set_telegram_commands.schema.safeParse({ commands: Array.from({ length: 101 }, (_, i) => cmd(i)) }).success).toBe(false);
    expect(set_telegram_commands.schema.safeParse({ commands: [{ command: "a", description: "x".repeat(257) }] }).success).toBe(false);
  });

  it("card refuses a bad name or a duplicate in plain words", async () => {
    await expect(set_telegram_commands.card(ctx(), { commands: [{ command: "Bad Name", description: "d" }] })).rejects.toThrow(/Telegram's rules/);
    await expect(set_telegram_commands.card(ctx(), { commands: [cmd(1), cmd(1)] })).rejects.toThrow(/twice/);
    const c = await set_telegram_commands.card(ctx(), { commands: [{ command: "/Products", description: "Show products" }] });
    expect(JSON.stringify(c.lines)).toContain("/products");
  });

  it("execute strips the slash, lowercases and sends the list for the chosen language; an empty list clears", async () => {
    h.saveProfile.mockResolvedValue({ ok: true, fields: { "commands:en": { ok: true } } });
    const r = await set_telegram_commands.execute(ctx(), { language: "en", commands: [{ command: "/Products", description: "Show products" }] });
    expect(r.ok).toBe(true);
    expect(h.saveProfile).toHaveBeenCalledWith("S1", "T1", { commands: { en: [{ command: "products", description: "Show products" }] } });
    await set_telegram_commands.execute(ctx(), { commands: [] });
    expect(h.saveProfile).toHaveBeenLastCalledWith("S1", "T1", { commands: { "": [] } });
  });
});

describe("set_telegram_menu_button", () => {
  it("asks the library for the commands menu", async () => {
    h.saveProfile.mockResolvedValue({ ok: true, fields: { menu: { ok: true } } });
    expect((await set_telegram_menu_button.card(ctx(), {})).title).toMatch(/Menu button/);
    expect((await set_telegram_menu_button.execute(ctx(), {})).ok).toBe(true);
    expect(h.saveProfile).toHaveBeenCalledWith("S1", "T1", { menu: "commands" });
  });
});

describe("set_telegram_photo", () => {
  const att = (over: Partial<ChatAttachment> = {}): ChatAttachment => ({ id: "a1", url: "https://x/y.jpg", pathname: "merchant/T1/y.jpg", kind: "image", name: "y.jpg", ...over });

  it("needs a picture or remove, not both", async () => {
    await expect(set_telegram_photo.card(ctx(), {})).rejects.toThrow(/Give the id/);
    await expect(set_telegram_photo.card(ctx(), { media: "a1", remove: true })).rejects.toThrow(/not both/);
  });

  it("a picture attached in the chat goes by its stored pathname", async () => {
    const r = await set_telegram_photo.execute(ctx({ attachments: [att()] }), { media: "a1" });
    expect(r.ok).toBe(true);
    expect(h.setPhoto).toHaveBeenCalledWith("S1", "merchant/T1/y.jpg");
  });

  it("a video or document attachment is refused; a library id is looked up in this workspace only", async () => {
    await expect(set_telegram_photo.card(ctx({ attachments: [att({ kind: "video" })] }), { media: "a1" })).rejects.toThrow(/must be a picture/);
    h.mediaFind.mockResolvedValue({ pathname: "merchant/T1/lib.png" });
    const r = await set_telegram_photo.execute(ctx(), { media: "m123" });
    expect(r.ok).toBe(true);
    expect(h.mediaFind).toHaveBeenCalledWith({ where: { id: "m123", tenantId: "T1" }, select: { pathname: true } });
    expect(h.setPhoto).toHaveBeenCalledWith("S1", "merchant/T1/lib.png");
    h.mediaFind.mockResolvedValue(null);
    await expect(set_telegram_photo.card(ctx(), { media: "nope" })).rejects.toThrow(/not found/);
  });

  it("remove clears the picture; unsupported points to BotFather", async () => {
    await set_telegram_photo.execute(ctx(), { remove: true });
    expect(h.setPhoto).toHaveBeenCalledWith("S1", null);
    h.setPhoto.mockResolvedValue({ ok: false, code: "unsupported", message: "x", fallbackKey: "photo_botfather" });
    const r = await set_telegram_photo.execute(ctx(), { remove: true });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/BotFather/);
    expect(r.text).toMatch(/setuserpic/);
  });
});

describe("set_telegram_welcome", () => {
  it("card shows the text; execute saves it; an empty text clears", async () => {
    const c = await set_telegram_welcome.card(ctx(), { text: "Welcome to Neo" });
    expect(JSON.stringify(c.lines)).toContain("Welcome to Neo");
    expect((await set_telegram_welcome.execute(ctx(), { text: "Welcome to Neo" })).ok).toBe(true);
    expect(h.saveWelcome).toHaveBeenCalledWith("S1", "Welcome to Neo");
    const cleared = await set_telegram_welcome.execute(ctx(), { text: "" });
    expect(cleared.text).toMatch(/cleared/);
    expect(set_telegram_welcome.textFields).toEqual(["text"]);
  });
});

describe("fill_telegram_profile_from_shop", () => {
  it("the card shows the proposal and changes nothing; execute applies profile and greeting", async () => {
    const c = await fill_telegram_profile_from_shop.card(ctx(), {});
    const text = JSON.stringify(c.lines);
    expect(text).toContain("Neo Shop");
    expect(text).toContain("/products");
    expect(h.saveProfile).not.toHaveBeenCalled();
    expect(h.saveWelcome).not.toHaveBeenCalled();
    h.saveProfile.mockResolvedValue({ ok: true, fields: { name: { ok: true }, menu: { ok: true } } });
    const r = await fill_telegram_profile_from_shop.execute(ctx(), {});
    expect(r.ok).toBe(true);
    const patch = h.saveProfile.mock.calls[0][2];
    expect(patch.name).toEqual({ "": "Neo Shop", ar: "Neo Shop", en: "Neo Shop" });
    expect(patch.menu).toBe("commands");
    expect(patch.commands[""].map((x: { command: string }) => x.command)).toEqual(["start", "products", "order", "contact", "location"]);
    expect(h.saveWelcome).toHaveBeenCalledTimes(1);
  });

  it("a failing greeting shows up in the answer", async () => {
    h.saveWelcome.mockResolvedValue({ ok: false, code: "too_long", message: "too long: greeting 1000" });
    const r = await fill_telegram_profile_from_shop.execute(ctx(), {});
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/welcome/);
  });
});

describe("channels", () => {
  it("add: a bad reference or an invite link is refused before Telegram is asked; the sixth channel too", async () => {
    await expect(add_telegram_channel.card(ctx(), { channel: "not a channel!" })).rejects.toThrow(/not a channel name/);
    await expect(add_telegram_channel.card(ctx(), { channel: "https://t.me/+abcDEF123" })).rejects.toThrow(/invite link/);
    h.listChannels.mockResolvedValue(Array.from({ length: 5 }, (_, i) => ({ ...CHANNEL, id: `C${i}` })));
    await expect(add_telegram_channel.card(ctx(), { channel: "@neonews" })).rejects.toThrow(/5 channels/);
    expect(h.addChannel).not.toHaveBeenCalled();
  });

  it("add: success names the channel; not_admin says the steps in Telegram", async () => {
    const r = await add_telegram_channel.execute(ctx(), { channel: "@neonews" });
    expect(r.ok).toBe(true);
    expect(h.addChannel).toHaveBeenCalledWith("S1", "T1", "@neonews");
    expect(r.text).toContain("@neonews");
    h.addChannel.mockResolvedValue({ ok: false, code: "not_admin" });
    const bad = await add_telegram_channel.execute(ctx(), { channel: "@neonews" });
    expect(bad.ok).toBe(false);
    expect(bad.text).toMatch(/Add administrator/);
    expect(bad.text).toMatch(/Post messages/);
    h.addChannel.mockResolvedValue({ ok: false, code: "limit" });
    expect((await add_telegram_channel.execute(ctx(), { channel: "@neonews" })).text).toMatch(/5 channels/);
  });

  it("remove: finds the channel by id or @name among THIS shop's channels only", async () => {
    const c = await remove_telegram_channel.card(ctx(), { channel: "C1" });
    expect(JSON.stringify(c.lines)).toContain("Neo News");
    await expect(remove_telegram_channel.card(ctx(), { channel: "C99" })).rejects.toThrow(/not found/);
    expect(h.listChannels).toHaveBeenCalledWith("S1");
    const r = await remove_telegram_channel.execute(ctx(), { channel: "@neonews" });
    expect(r.ok).toBe(true);
    expect(h.removeChannel).toHaveBeenCalledWith("S1", "C1");
    expect(r.text).toMatch(/still in the channel/);
    const miss = await remove_telegram_channel.execute(ctx(), { channel: "C99" });
    expect(miss.ok).toBe(false);
    expect(h.removeChannel).toHaveBeenCalledTimes(1);
  });

  it("autopost: on needs a channel the bot may post in; the switch goes through the library", async () => {
    h.listChannels.mockResolvedValue([{ ...CHANNEL, canPost: false }]);
    await expect(set_telegram_channel_autopost.card(ctx(), { channel: "C1", on: true })).rejects.toThrow(/Post messages/);
    await expect(set_telegram_channel_autopost.card(ctx(), { channel: "C1", on: false })).resolves.toBeTruthy();
    h.listChannels.mockResolvedValue([CHANNEL]);
    const r = await set_telegram_channel_autopost.execute(ctx(), { channel: "C1", on: true });
    expect(r.ok).toBe(true);
    expect(h.setAutopost).toHaveBeenCalledWith("S1", "C1", true);
    h.setAutopost.mockResolvedValue({ ok: false, code: "no_post_right" });
    expect((await set_telegram_channel_autopost.execute(ctx(), { channel: "C1", on: true })).ok).toBe(false);
  });
});

describe("repair_telegram_webhook and disconnect_telegram", () => {
  it("repair: a revoked token is refused with the way out; otherwise the library repairs", async () => {
    h.checkBot.mockResolvedValue({ state: "token_revoked", username: "neo_shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: false });
    await expect(repair_telegram_webhook.card(ctx(), {})).rejects.toThrow(/Telegram page/);
    h.checkBot.mockResolvedValue({ state: "webhook_missing", username: "neo_shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: false });
    const c = await repair_telegram_webhook.card(ctx(), {});
    expect(JSON.stringify(c.lines)).toContain("webhook_missing");
    expect((await repair_telegram_webhook.execute(ctx(), {})).ok).toBe(true);
    expect(h.repairWebhook).toHaveBeenCalledWith("S1");
    h.repairWebhook.mockResolvedValue({ ok: false, code: "no_origin" });
    expect((await repair_telegram_webhook.execute(ctx(), {})).ok).toBe(false);
  });

  it("disconnect: the card says it cannot be undone; execute forgets the chats of the old bot like the button does", async () => {
    const c = await disconnect_telegram.card(ctx(), {});
    expect(JSON.stringify(c.lines)).toMatch(/cannot be undone/);
    expect(h.disconnectBot).not.toHaveBeenCalled();
    const r = await disconnect_telegram.execute(ctx(), {});
    expect(r.ok).toBe(true);
    expect(h.disconnectBot).toHaveBeenCalledWith("S1", "T1");
    expect(h.forget).toHaveBeenCalledWith("T1", "TELEGRAM", "555");
    h.disconnectBot.mockResolvedValue({ ok: true, oldBotId: null });
    h.forget.mockClear();
    await disconnect_telegram.execute(ctx(), {});
    expect(h.forget).not.toHaveBeenCalled();
  });
});

describe("no secret in any answer", () => {
  it("cards and results of every tool carry no token-shaped text (the store row has none)", async () => {
    for (const x of telegramProfileTools as WriteTool[]) {
      const c = await x.card(ctx({ attachments: [] }), ARGS[x.name]).catch((e: Error) => ({ title: "", lines: [{ label: "", value: e.message }] }));
      expect(JSON.stringify(c), x.name).not.toMatch(TOKEN_SHAPE);
      const r = await x.execute(ctx(), ARGS[x.name]);
      expect(JSON.stringify(r), x.name).not.toMatch(TOKEN_SHAPE);
    }
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toMatch(TOKEN_SHAPE);
  });
});
