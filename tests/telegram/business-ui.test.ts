import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP38: Business mode card, its server action, the two chat tools and the story post. Flag off (either switch): nothing is read, nothing is listed.

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  telegramBusinessConnection: { findMany: vi.fn() },
  auditLog: { create: vi.fn() },
  tgTokenFor: vi.fn(),
  currentWorkspace: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.tgTokenFor }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: h.currentWorkspace }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));

import { loadBusinessStateAction } from "@/app/app/telegram/business-actions";
import { BusinessCard } from "@/app/app/telegram/business-card";
import { LangProvider } from "@/lib/i18n/client";
import { telegramBusinessWords } from "@/lib/i18n/telegram-business";
import { businessState, postBusinessStory } from "@/lib/telegram/business-state";
import type { ToolCtx } from "@/lib/chat/types";

const STORE = { id: "s1", tgBotId: "42", tgBotUsername: "shopbot", automationEnabled: true };
const ROW = (over: Record<string, unknown> = {}) => ({ id: "r1", canReply: true, isEnabled: true, rights: { can_reply: true, can_manage_stories: true }, createdAt: new Date("2026-12-01T00:00:00Z"), ...over });
const ctx = (over: Partial<ToolCtx> = {}) =>
  ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", attachments: [{ id: "a1", url: "https://files.example/p.jpg", pathname: "p.jpg", kind: "image", name: "p.jpg" }], deadline: Date.now() + 60_000, ...over }) as ToolCtx;
const saved = { tg: process.env.TELEGRAM_ENABLED, biz: process.env.TELEGRAM_BUSINESS, list: process.env.TELEGRAM_TENANTS };

beforeEach(() => {
  vi.resetAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_BUSINESS = "1";
  delete process.env.TELEGRAM_TENANTS;
  h.store.findFirst.mockResolvedValue(STORE);
  h.telegramBusinessConnection.findMany.mockResolvedValue([ROW()]);
  h.tgTokenFor.mockResolvedValue("123:TEST");
  h.currentWorkspace.mockResolvedValue({ id: "t1", kind: "MERCHANT", role: "OWNER" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [k, v] of [["TELEGRAM_ENABLED", saved.tg], ["TELEGRAM_BUSINESS", saved.biz], ["TELEGRAM_TENANTS", saved.list]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("businessState", () => {
  it("is off without the second switch, and reads nothing", async () => {
    delete process.env.TELEGRAM_BUSINESS;
    expect(await businessState("t1")).toEqual({ ok: false, reason: "off" });
    process.env.TELEGRAM_BUSINESS = "1";
    delete process.env.TELEGRAM_ENABLED;
    expect(await businessState("t1")).toEqual({ ok: false, reason: "off" });
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });
  it("says no_bot, and fails soft when the table is missing", async () => {
    h.store.findFirst.mockResolvedValue({ ...STORE, tgBotId: null });
    expect(await businessState("t1")).toEqual({ ok: false, reason: "no_bot" });
    h.store.findFirst.mockResolvedValue(STORE);
    h.telegramBusinessConnection.findMany.mockRejectedValue(new Error("relation does not exist"));
    expect(await businessState("t1")).toEqual({ ok: false, reason: "error" });
  });
  it("reads the rights and whether the bot answers", async () => {
    const s = await businessState("t1");
    expect(s.ok && s.answering && s.canStories && s.connections[0].rights).toEqual(["can_reply", "can_manage_stories"]);
    h.telegramBusinessConnection.findMany.mockResolvedValue([ROW({ isEnabled: false })]);
    const off = await businessState("t1");
    expect(off.ok && off.answering).toBe(false);
    h.telegramBusinessConnection.findMany.mockResolvedValue([ROW({ rights: { can_reply: true } })]);
    const noStories = await businessState("t1");
    expect(noStories.ok && noStories.canStories).toBe(false);
    h.telegramBusinessConnection.findMany.mockResolvedValue([]);
    const none = await businessState("t1");
    expect(none.ok && none.answering).toBe(false);
  });
  it("never hands out Telegram's connection id", async () => {
    h.telegramBusinessConnection.findMany.mockResolvedValue([{ ...ROW(), connectionId: "SECRET-CONN" }]);
    expect(JSON.stringify(await businessState("t1"))).not.toContain("SECRET-CONN");
  });
});

describe("the server action", () => {
  it("flag off: answers off and reads nothing", async () => {
    delete process.env.TELEGRAM_BUSINESS;
    const r = await loadBusinessStateAction();
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("off");
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });
  it("refuses a workspace that is not a shop and a role without the engage right", async () => {
    h.currentWorkspace.mockResolvedValue({ id: "t1", kind: "NEWSROOM", role: "OWNER" });
    expect((await loadBusinessStateAction()).ok).toBe(false);
    h.currentWorkspace.mockResolvedValue({ id: "t1", kind: "MERCHANT", role: "VIEWER" });
    const r = await loadBusinessStateAction();
    expect(!r.ok && r.reason).toBe("denied");
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });
  it("flag on: returns the state", async () => {
    const r = await loadBusinessStateAction();
    expect(r.ok && r.state.answering).toBe(true);
  });
});

describe("the card", () => {
  it("shows the title and the steps in each language, with no state yet", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = telegramBusinessWords(lang);
      // The provider's props type wants `children`; the rule wants it as an argument. A cast satisfies both.
      const html = renderToStaticMarkup(createElement(LangProvider as never, { lang }, createElement(BusinessCard)));
      expect(html).toContain(w.title);
      expect(html).toContain(w.stepsTitle);
      expect(html).toContain(w.premiumNote);
    }
  });
  it("has every word in all three languages", () => {
    const en = telegramBusinessWords("en");
    for (const lang of ["ckb", "ar"] as const) {
      const w = telegramBusinessWords(lang);
      expect(Object.keys(w).sort()).toEqual(Object.keys(en).sort());
      expect(w.steps.length).toBe(en.steps.length);
    }
  });
});

describe("postBusinessStory", () => {
  const fileFetch = () =>
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("https://files.example/")) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
      calls.push({ url: u, body: init?.body as FormData });
      return new Response(JSON.stringify({ ok: true, result: { id: 9 } }), { status: 200 });
    });
  const calls: { url: string; body: FormData }[] = [];
  beforeEach(() => {
    calls.length = 0;
    h.telegramBusinessConnection.findMany.mockResolvedValue([{ connectionId: "bc1", rights: { can_manage_stories: true } }]);
  });

  it("uploads the file with the connection, the content and the period", async () => {
    vi.stubGlobal("fetch", fileFetch());
    const r = await postBusinessStory("t1", { url: "https://files.example/p.jpg", kind: "photo", period: 43200, caption: "Sale" });
    expect(r).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/postStory");
    expect(calls[0].body.get("business_connection_id")).toBe("bc1");
    expect(calls[0].body.get("content")).toBe('{"type":"photo","photo":"attach://story"}');
    expect(calls[0].body.get("active_period")).toBe("43200");
    expect(calls[0].body.get("caption")).toBe("Sale");
    expect(calls[0].body.get("story")).toBeInstanceOf(Blob);
  });
  it("refuses without the stories right, before any download", async () => {
    h.telegramBusinessConnection.findMany.mockResolvedValue([{ connectionId: "bc1", rights: { can_reply: true } }]);
    const f = fileFetch();
    vi.stubGlobal("fetch", f);
    const r = await postBusinessStory("t1", { url: "https://files.example/p.jpg", kind: "photo" });
    expect(!r.ok && r.code).toBe("no_right");
    expect(f).not.toHaveBeenCalled();
  });
  it("flag off: no query, no network", async () => {
    delete process.env.TELEGRAM_BUSINESS;
    const f = fileFetch();
    vi.stubGlobal("fetch", f);
    const r = await postBusinessStory("t1", { url: "https://files.example/p.jpg", kind: "photo" });
    expect(!r.ok && r.code).toBe("off");
    expect(h.store.findFirst).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });
  it("hands Telegram's refusal back without the token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url).startsWith("https://files.example/")
          ? new Response(new Uint8Array([1]), { status: 200 })
          : new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: STORY_PERIOD_INVALID 123:TEST" }), { status: 400 }),
      ),
    );
    const r = await postBusinessStory("t1", { url: "https://files.example/p.jpg", kind: "photo" });
    expect(!r.ok && r.code).toBe("telegram");
    expect(JSON.stringify(r)).not.toContain("123:TEST");
  });
  it("rejects a file that is not https and a bad period", async () => {
    const f = fileFetch();
    vi.stubGlobal("fetch", f);
    const r = await postBusinessStory("t1", { url: "http://files.example/p.jpg", kind: "photo" });
    expect(!r.ok && r.code).toBe("bad_file");
    const p = await postBusinessStory("t1", { url: "https://files.example/p.jpg", kind: "photo", period: 5 as never });
    expect(!p.ok && p.code).toBe("bad_file");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("the chat tools", () => {
  async function tools() {
    vi.resetModules();
    return await import("@/lib/chat/tools/more-tg-business");
  }
  it("are listed only while TELEGRAM_BUSINESS=1, and TELEGRAM_CHAT_TOOLS holds them then only", async () => {
    delete process.env.TELEGRAM_BUSINESS;
    delete process.env.TELEGRAM_OWNER_ALERTS; // the owner alert tools have their own pin (owner-tools.test.ts)
    vi.resetModules();
    const off = await import("@/lib/chat/tools/more-tg-index");
    expect(off.TELEGRAM_TOOL_NAMES.has("telegram_business_status")).toBe(false);
    expect(off.TELEGRAM_TOOL_NAMES.size).toBe(37);
    process.env.TELEGRAM_BUSINESS = "1";
    vi.resetModules();
    const on = await import("@/lib/chat/tools/more-tg-index");
    expect(on.TELEGRAM_TOOL_NAMES.has("telegram_business_status")).toBe(true);
    expect(on.TELEGRAM_TOOL_NAMES.has("post_telegram_story")).toBe(true);
    expect(on.TELEGRAM_BASE_NAMES.has("telegram_business_status")).toBe(false);
  });
  it("have the right shape", async () => {
    const { telegramBusinessTools } = await tools();
    const [status, story] = telegramBusinessTools;
    expect([status.name, status.permission, status.risk]).toEqual(["telegram_business_status", "read", "read"]);
    expect([story.name, story.permission, story.risk]).toEqual(["post_telegram_story", "publish", "public"]);
    for (const t of telegramBusinessTools) {
      expect(t.description.length).toBeGreaterThanOrEqual(40);
      expect(t.kinds).toEqual(["shop"]);
      for (const l of ["ckb", "ar", "en"] as const) expect(t.label(l).length).toBeGreaterThan(0);
    }
  });
  it("status answers off without a query when the switch is off", async () => {
    const { telegramBusinessTools } = await tools();
    delete process.env.TELEGRAM_BUSINESS;
    const r = await (telegramBusinessTools[0] as unknown as { run: (c: ToolCtx, a: object) => Promise<{ data: { available: boolean } }> }).run(ctx(), {});
    expect(r.data.available).toBe(false);
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });
  it("status reads the state and never shows an internal connection id", async () => {
    const { telegramBusinessTools } = await tools();
    h.telegramBusinessConnection.findMany.mockResolvedValue([{ ...ROW(), connectionId: "SECRET-CONN" }]);
    const r = await (telegramBusinessTools[0] as unknown as { run: (c: ToolCtx, a: object) => Promise<{ data: Record<string, unknown> }> }).run(ctx(), {});
    expect(r.data.answering).toBe(true);
    expect(r.data.can_post_stories).toBe(true);
    expect(JSON.stringify(r)).not.toContain("SECRET-CONN");
  });
  type W = { schema: { safeParse: (v: unknown) => { success: boolean } }; card: (c: ToolCtx, a: unknown) => Promise<{ lines: unknown[] }>; execute: (c: ToolCtx, a: unknown) => Promise<{ ok: boolean; text: string }> };
  it("the story card refuses without the right, with a missing file, and when off", async () => {
    const { telegramBusinessTools } = await tools();
    const story = telegramBusinessTools[1] as unknown as W;
    h.telegramBusinessConnection.findMany.mockResolvedValue([ROW({ rights: { can_reply: true } })]);
    await expect(story.card(ctx(), { media: "a1" })).rejects.toThrow(/right to manage stories|manage stories/);
    h.telegramBusinessConnection.findMany.mockResolvedValue([ROW()]);
    await expect(story.card(ctx(), { media: "zz" })).rejects.toThrow(/not a picture or video/);
    const card = await story.card(ctx(), { media: "a1", hours: 12 });
    expect(card.lines.length).toBeGreaterThanOrEqual(3);
    delete process.env.TELEGRAM_BUSINESS;
    await expect(story.card(ctx(), { media: "a1" })).rejects.toThrow(/not available/);
  });
  it("the story schema is strict and takes only 6, 12, 24, 48 hours", async () => {
    const { telegramBusinessTools } = await tools();
    const story = telegramBusinessTools[1] as unknown as W;
    expect(story.schema.safeParse({ media: "a1" }).success).toBe(true);
    expect(story.schema.safeParse({ media: "a1", hours: 5 }).success).toBe(false);
    expect(story.schema.safeParse({ media: "a1", extra: 1 }).success).toBe(false);
  });
  it("the story execute posts once and logs only the fact", async () => {
    const { telegramBusinessTools } = await tools();
    const story = telegramBusinessTools[1] as unknown as W;
    h.telegramBusinessConnection.findMany.mockResolvedValue([{ ...ROW(), connectionId: "bc1" }]);
    h.auditLog.create.mockResolvedValue({});
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).startsWith("https://files.example/") ? new Response(new Uint8Array([1, 2]), { status: 200 }) : new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }),
    );
    vi.stubGlobal("fetch", f);
    const r = await story.execute(ctx(), { media: "a1", text: "Secret words", hours: 24 });
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(h.auditLog.create.mock.calls)).not.toContain("Secret words");
  });
  it("the story execute fails soft when off", async () => {
    const { telegramBusinessTools } = await tools();
    const story = telegramBusinessTools[1] as unknown as W;
    delete process.env.TELEGRAM_BUSINESS;
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await story.execute(ctx(), { media: "a1" });
    expect(r.ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});
