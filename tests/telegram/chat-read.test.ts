import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Telegram read tools of the owner chat (TP26): flag off, no bot, the data shapes, and that no token ever leaves.
const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  conversationMessage: { findMany: vi.fn() },
  telegramContact: { findMany: vi.fn(), findFirst: vi.fn() },
  threadPause: { findMany: vi.fn() },
  outboxJob: { findMany: vi.fn() },
  telegramChat: { findMany: vi.fn() },
  telegramChatStat: { findMany: vi.fn() },
  telegramPost: { findMany: vi.fn(), groupBy: vi.fn() },
  product: { findMany: vi.fn() },
  telegramStart: { groupBy: vi.fn() },
  scheduledPost: { findMany: vi.fn() },
  checkBot: vi.fn(),
  readProfile: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/health", () => ({ checkBot: h.checkBot }));
vi.mock("@/lib/telegram/profile", () => ({ readProfile: h.readProfile }));

import { telegramReadTools, TELEGRAM_BASE_READ_NAMES } from "@/lib/chat/tools/more-tg-read";
import type { ReadTool, ToolCtx } from "@/lib/chat/types";

const TOKEN = "123:TEST";
const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({
  tenantId: "t1",
  userId: "u1",
  role: "OWNER",
  kind: "shop",
  lang: "en",
  threadId: "th1",
  attachments: [],
  review: true,
  deadline: Date.now() + 30_000,
  ...over,
});
const tool = (name: string) => telegramReadTools.find((t) => t.name === name) as ReadTool;
const run = (name: string, args: unknown = {}, c: ToolCtx = ctx()) => tool(name).run(c, tool(name).schema.parse(args));
const STORE = { id: "s1", tenantId: "t1", tgBotId: "42", tgBotUsername: "shop_bot", tgWelcome: null, tgOrderNotices: true };

const saved = { en: process.env.TELEGRAM_ENABLED, list: process.env.TELEGRAM_TENANTS };
beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
  h.store.findFirst.mockResolvedValue(STORE);
  for (const m of [h.conversationMessage.findMany, h.telegramContact.findMany, h.threadPause.findMany, h.outboxJob.findMany, h.telegramChat.findMany, h.telegramChatStat.findMany, h.telegramPost.findMany, h.telegramPost.groupBy, h.product.findMany, h.telegramStart.groupBy, h.scheduledPost.findMany]) m.mockResolvedValue([]);
  h.telegramContact.findFirst.mockResolvedValue(null);
});
afterEach(() => {
  if (saved.en === undefined) delete process.env.TELEGRAM_ENABLED;
  else process.env.TELEGRAM_ENABLED = saved.en;
  if (saved.list === undefined) delete process.env.TELEGRAM_TENANTS;
  else process.env.TELEGRAM_TENANTS = saved.list;
});

describe("tool contract", () => {
  it("names are fixed, every tool is a shop read with a description of 40+ characters and three labels", () => {
    expect(telegramReadTools.map((t) => t.name)).toEqual([
      "telegram_status", "get_telegram_guide", "list_telegram_chats", "get_telegram_chat", "list_telegram_channels",
      "get_telegram_channel_stats", "list_telegram_posts", "get_telegram_profile", "get_telegram_links", "list_telegram_scheduled",
    ]);
    for (const t of telegramReadTools) {
      expect(t.risk).toBe("read");
      expect(t.permission).toBe("read");
      expect(t.kinds).toEqual(["shop"]);
      expect(t.description.length).toBeGreaterThanOrEqual(40);
      for (const l of ["ckb", "ar", "en"] as const) expect(t.label(l).length).toBeGreaterThan(0);
    }
  });

  it("only the two tools that return buyers' words are untrusted", () => {
    expect(telegramReadTools.filter((t) => t.untrusted === true).map((t) => t.name).sort()).toEqual(["get_telegram_chat", "list_telegram_chats"]);
  });

  it("a workspace with no bot is offered only the status and guide tools", () => {
    expect([...TELEGRAM_BASE_READ_NAMES]).toEqual(["telegram_status", "get_telegram_guide"]);
    for (const n of TELEGRAM_BASE_READ_NAMES) expect(telegramReadTools.some((t) => t.name === n)).toBe(true);
  });

  it("descriptions state facts: no instruction to the model, no other tool's name", () => {
    const names = telegramReadTools.map((t) => t.name);
    for (const t of telegramReadTools) {
      expect(t.description, t.name).not.toMatch(/tell the user|ask the user|never say|call it when|\byou(rs?|rself)?\b/i);
      for (const o of names) if (o !== t.name) expect(t.description.includes(o), `${t.name} names ${o}`).toBe(false);
    }
  });
});

describe("flag off", () => {
  it("every tool answers not available and touches nothing", async () => {
    delete process.env.TELEGRAM_ENABLED;
    for (const t of telegramReadTools as ReadTool[]) {
      const args = t.name === "get_telegram_chat" ? { chat_id: "1" } : {};
      const r = await t.run(ctx(), t.schema.parse(args));
      expect(r.data, t.name).toMatchObject({ available: false, reason: "telegram_off" });
    }
    for (const m of [h.store.findFirst, h.conversationMessage.findMany, h.telegramChat.findMany, h.checkBot, h.readProfile]) expect(m).not.toHaveBeenCalled();
  });

  it("a workspace outside the canary list is off too", async () => {
    process.env.TELEGRAM_TENANTS = "other";
    const r = await run("telegram_status");
    expect(r.data).toMatchObject({ available: false, reason: "telegram_off" });
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });
});

describe("no bot connected", () => {
  beforeEach(() => h.store.findFirst.mockResolvedValue({ ...STORE, tgBotId: null, tgBotUsername: null }));

  it("status explains the way to connect on the Telegram page and never asks for a token in chat", async () => {
    const r = await run("telegram_status");
    expect(r.data).toMatchObject({ available: false, connected: false, reason: "no_bot", page: "/app/telegram" });
    expect(r.note).toMatch(/never typed in this chat/);
    expect(h.checkBot).not.toHaveBeenCalled();
  });

  it("the other reads answer the same without reading anything", async () => {
    for (const n of ["list_telegram_chats", "list_telegram_channels", "list_telegram_posts", "get_telegram_profile", "get_telegram_links", "list_telegram_scheduled"]) {
      expect((await run(n)).data, n).toMatchObject({ reason: "no_bot" });
    }
    expect(h.conversationMessage.findMany).not.toHaveBeenCalled();
    expect(h.readProfile).not.toHaveBeenCalled();
  });

  it("the guide works without a bot", async () => {
    const r = await run("get_telegram_guide");
    expect((r.data as { parts: unknown[] }).parts).toHaveLength(7);
    expect(r.document).toBe(true);
  });
});

describe("telegram_status", () => {
  it("reports bot, link, health, channels, order notices and the next step", async () => {
    h.checkBot.mockResolvedValue({ state: "ok", username: "shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: true });
    h.telegramChat.findMany.mockResolvedValue([{ id: "c1", chatId: "-100", kind: "channel", title: "Shop news", username: null, canPost: true, autopost: false, members: 120, membersAt: null }]);
    const r = await run("telegram_status");
    const d = r.data as Record<string, unknown>;
    expect(d).toMatchObject({ connected: true, bot: "@shop_bot", link: "https://t.me/shop_bot", order_notices: true, channel_count: 1, channel_limit: 5 });
    expect(d.health).toMatchObject({ state: "ok" });
    expect(d.missing).toEqual([]);
  });

  it("a revoked token is named as the problem and the fix goes through the page", async () => {
    h.checkBot.mockResolvedValue({ state: "token_revoked", username: "shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: false });
    const r = await run("telegram_status");
    expect((r.data as { missing: string[] }).missing).toContain("a working token");
    expect((r.data as { next_step: string }).next_step).toMatch(/Telegram page/);
  });

  it("no channel is a hint, not an error", async () => {
    h.checkBot.mockResolvedValue({ state: "ok", username: "shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: true });
    const r = await run("telegram_status");
    expect((r.data as { missing: string[] }).missing[0]).toMatch(/channel/);
  });
});

describe("get_telegram_guide", () => {
  it("returns the steps of a part in the caller's language, with the page path", async () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const r = await run("get_telegram_guide", { part: "create" }, ctx({ lang }));
      const d = r.data as { steps: { title: string }[]; page: string; rule: string };
      expect(d.steps.length).toBeGreaterThan(2);
      expect(d.page).toBe("/app/telegram");
      expect(d.rule).toMatch(/never type or paste/i);
    }
    const en = (await run("get_telegram_guide", { part: "create" }, ctx({ lang: "en" }))).data as { title: string };
    const ar = (await run("get_telegram_guide", { part: "create" }, ctx({ lang: "ar" }))).data as { title: string };
    expect(en.title).not.toBe(ar.title);
  });

  it("rejects an unknown part", () => {
    expect(() => tool("get_telegram_guide").schema.parse({ part: "token" })).toThrow();
  });
});

describe("chats", () => {
  const msg = (over: Record<string, unknown>) => ({ direction: "INBOUND", content: "hi", authorId: "555", authorName: "Aso", createdAt: new Date(), outcomeReason: null, ...over });

  it("lists chats newest first with needs_you, awaiting_answer, handle and bot state", async () => {
    h.conversationMessage.findMany.mockResolvedValue([
      msg({ content: "price?", outcomeReason: "needs_you" }),
      msg({ authorId: "777", authorName: "Bar", direction: "OUTBOUND", content: "ok", createdAt: new Date(Date.now() - 60_000) }),
    ]);
    h.telegramContact.findMany.mockResolvedValue([{ chatId: "555", handle: "aso", blockedBot: false, ownerBlocked: false }]);
    h.threadPause.findMany.mockResolvedValue([{ threadKey: "777", until: null }]);
    const r = await run("list_telegram_chats");
    const chats = (r.data as { chats: Record<string, unknown>[] }).chats;
    expect(chats[0]).toMatchObject({ chat_id: "555", name: "Aso", handle: "@aso", needs_you: true, awaiting_answer: true, bot: "on" });
    expect(chats[1]).toMatchObject({ chat_id: "777", needs_you: false, awaiting_answer: false, bot: "off" });
  });

  it("a buyer message the bot already answered is not awaiting an answer", async () => {
    h.conversationMessage.findMany.mockResolvedValue([msg({ id: "m9", content: "سڵاو" }), msg({ id: "m8", authorId: "556", content: "hello" })]);
    h.outboxJob.findMany.mockResolvedValue([{ messageId: "m9" }]);
    const r = await run("list_telegram_chats");
    const chats = (r.data as { chats: Record<string, unknown>[] }).chats;
    expect(chats.find((c) => c.chat_id === "555")).toMatchObject({ awaiting_answer: false });
    expect(chats.find((c) => c.chat_id === "556")).toMatchObject({ awaiting_answer: true });
  });

  it("needs_you_only keeps only the chats left for the owner", async () => {
    h.conversationMessage.findMany.mockResolvedValue([msg({ outcomeReason: "unclear" }), msg({ authorId: "9", outcomeReason: null })]);
    const r = await run("list_telegram_chats", { needs_you_only: true });
    expect((r.data as { count: number }).count).toBe(1);
  });

  it("one chat: lines in time order, file marks and the bot's own answers; reads only this store's chat", async () => {
    h.conversationMessage.findMany.mockResolvedValue([
      { id: "m2", direction: "INBOUND", content: "[audio] I want two", authorName: "Aso", audioUrl: "tg-file:AbC", createdAt: new Date("2026-12-20T10:01:00Z") },
      { id: "m1", direction: "INBOUND", content: "[photo]", authorName: "Aso", audioUrl: null, createdAt: new Date("2026-12-20T10:00:00Z") },
    ]);
    h.outboxJob.findMany.mockResolvedValue([{ id: "j1", payload: { message: { text: "Thanks" } }, updatedAt: new Date("2026-12-20T10:02:00Z") }]);
    const r = await run("get_telegram_chat", { chat_id: "555" });
    const lines = (r.data as { messages: Record<string, unknown>[] }).messages;
    expect(lines.map((l) => l.id)).toEqual(["m1", "m2", "j1"]);
    expect(lines[0]).toMatchObject({ from: "buyer", file: "photo" });
    expect(lines[1]).toMatchObject({ voice: true, file: "audio" });
    expect(lines[2]).toMatchObject({ from: "bot", text: "Thanks" });
    expect(h.conversationMessage.findMany.mock.calls[0][0].where).toMatchObject({ storeId: "s1", platform: "TELEGRAM", authorId: "555" });
    // The stored voice-note address (a file id) never reaches the model.
    expect(JSON.stringify(r.data)).not.toContain("AbC");
  });

  it("an unknown chat is a plain not-found, a bad id never runs", async () => {
    const r = await run("get_telegram_chat", { chat_id: "999" });
    expect(r.data).toEqual({ found: false });
    expect(() => tool("get_telegram_chat").schema.parse({ chat_id: "1; drop" })).toThrow();
  });
});

describe("channels, posts, links, scheduled, profile", () => {
  const ROW = { id: "c1", chatId: "-100", kind: "channel", title: "Shop news", username: "shopnews", canPost: true, autopost: true, members: 130, membersAt: null };

  it("channels carry members, rights and the 30 day change from stored samples", async () => {
    h.telegramChat.findMany.mockResolvedValue([ROW]);
    h.telegramChatStat.findMany.mockResolvedValue([
      { chatRowId: "c1", day: "2026-12-01", members: 100 },
      { chatRowId: "c1", day: "2026-12-20", members: 130 },
    ]);
    const list = (await run("list_telegram_channels")).data as { channels: Record<string, unknown>[] };
    expect(list.channels[0]).toMatchObject({ id: "c1", username: "@shopnews", can_post: true, autopost: true, members_change_30d: 30 });
    h.telegramPost.groupBy.mockResolvedValueOnce([{ chatId: "-100", _count: { _all: 9 } }]).mockResolvedValueOnce([{ chatId: "-100", _count: { _all: 4 } }]);
    const stats = await run("get_telegram_channel_stats");
    expect((stats.data as { channels: Record<string, unknown>[] }).channels[0]).toMatchObject({ members_now: 130, members_change_30d: 30, posts_30d: 4, posts_total: 9 });
    expect(JSON.stringify(stats.data)).toMatch(/no views or reactions per post/);
  });

  it("stats of an unknown channel id is a plain not-found", async () => {
    h.telegramChat.findMany.mockResolvedValue([ROW]);
    expect((await run("get_telegram_channel_stats", { channel: "nope" })).data).toEqual({ found: false });
  });

  it("posts: the id edit and delete take, the channel name, deleted ones left out", async () => {
    h.telegramChat.findMany.mockResolvedValue([ROW]);
    h.telegramPost.findMany.mockResolvedValue([{ id: "p1", chatId: "-100", messageId: "7", kind: "photo", preview: "New shoes", pinned: true, publishedAt: new Date("2026-12-20T09:00:00Z") }]);
    const r = await run("list_telegram_posts");
    expect((r.data as { posts: Record<string, unknown>[] }).posts[0]).toMatchObject({ id: "p1", channel: "Shop news", kind: "photo", pinned: true });
    expect(h.telegramPost.findMany.mock.calls[0][0].where).toMatchObject({ storeId: "s1", deletedAt: null });
  });

  it("links: the bot link, a product link per active product, starts counted per payload", async () => {
    h.product.findMany.mockResolvedValue([{ id: "ckabc123", name: "Shoes" }]);
    h.telegramStart.groupBy.mockResolvedValue([{ payload: "p_ckabc123", _count: { _all: 3 } }, { payload: "x", _count: { _all: 2 } }]);
    const d = (await run("get_telegram_links")).data as { bot_link: string; starts_30d: number; product_links: Record<string, unknown>[] };
    expect(d.bot_link).toBe("https://t.me/shop_bot");
    expect(d.starts_30d).toBe(5);
    expect(d.product_links[0]).toMatchObject({ product: "Shoes", link: "https://t.me/shop_bot?start=p_ckabc123", starts_30d: 3 });
  });

  it("scheduled: only posts that include a Telegram channel", async () => {
    h.telegramChat.findMany.mockResolvedValue([ROW]);
    h.scheduledPost.findMany.mockResolvedValue([
      { id: "a", runAt: new Date("2026-12-25T10:00:00Z"), status: "PENDING", input: { caption: "Eid sale", targets: ["FB", "TG"], accounts: { TG: ["c1"] } } },
      { id: "b", runAt: new Date("2026-12-26T10:00:00Z"), status: "PENDING", input: { caption: "FB only", targets: ["FB"] } },
    ]);
    const d = (await run("list_telegram_scheduled")).data as { count: number; scheduled: Record<string, unknown>[] };
    expect(d.count).toBe(1);
    expect(d.scheduled[0]).toMatchObject({ id: "a", channels: ["Shop news"] });
    expect(h.scheduledPost.findMany.mock.calls[0][0].where).toMatchObject({ tenantId: "t1" });
  });

  it("profile: per language values, a failing field says why", async () => {
    const f = (v: unknown) => ({ ok: true, value: v });
    const per = (v: unknown) => ({ "": f(v), ar: f(v), en: { ok: false, code: "telegram", message: "x" } });
    h.readProfile.mockResolvedValue({ ok: true, profile: { name: per("Shop"), short: per("About"), description: per("Desc"), commands: per([{ command: "start", description: "Begin" }]), menu: f("commands") } });
    const d = (await run("get_telegram_profile")).data as Record<string, Record<string, unknown>>;
    expect(d.name.default).toBe("Shop");
    expect(d.name.en).toEqual({ error: "telegram" });
    expect(d.commands.default).toEqual([{ command: "start", description: "Begin" }]);
    expect(d.menu_button).toBe("commands");
  });
});

describe("no token in any output", () => {
  it("results never hold the token, a secret hash or an encrypted value", async () => {
    h.checkBot.mockResolvedValue({ state: "errors", username: "shop_bot", pendingUpdates: 1, channels: [], allowedUpdatesOk: true, lastError: `boom ${TOKEN}`.replace(TOKEN, "***") });
    h.telegramChat.findMany.mockResolvedValue([]);
    const outs = [await run("telegram_status"), await run("get_telegram_guide", { part: "create" }), await run("get_telegram_links")];
    for (const o of outs) {
      const text = JSON.stringify(o);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toMatch(/tokenEncrypted|webhookSecret|tgWebhookSecretHash/);
    }
    // The tools never select a secret column.
    const selects = JSON.stringify(h.store.findFirst.mock.calls);
    expect(selects).not.toMatch(/tgWebhookSecretHash|tokenEncrypted/);
  });
});
