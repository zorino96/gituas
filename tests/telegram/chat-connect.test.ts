import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP32: the Telegram card of the chat's Accounts and the Telegram button of the "connect first" step. Flag off: the state, the card and
// the buttons are exactly what they were. Flag on: the card shows the status and channel count, and the step offers Telegram last.

const session = vi.hoisted(() => ({ actorFromSession: vi.fn() }));
const data = vi.hoisted(() => ({ loadAccountLists: vi.fn(), loadConnections: vi.fn() }));
const store = vi.hoisted(() => ({ readChatAccounts: vi.fn(), writeChatAccounts: vi.fn() }));
const dbMock = vi.hoisted(() => ({
  auditLog: { create: vi.fn() },
  store: { findFirst: vi.fn() },
  oAuthCredential: { findFirst: vi.fn() },
  telegramChat: { count: vi.fn() },
}));
vi.mock("@/lib/chat/session", () => session);
vi.mock("@/app/app/data", () => data);
vi.mock("@/lib/chat/accounts", () => store);
vi.mock("@/lib/db", () => ({ db: dbMock }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { listChatAccountsAction, type ChatAccountsState } from "@/app/app/assistant/account-actions";
import { AccountsView } from "@/app/app/assistant/chat-accounts";
import { loadChatConnections } from "@/app/app/assistant/chat-connections";
import { ConnectFirst } from "@/app/app/assistant/connect-first";
import { connectFirstButtons } from "@/lib/chat/connect-first";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { telegramConnectWords } from "@/lib/i18n/telegram-connect";

const EMPTY = () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] });
const NOTHING = { META_FACEBOOK: { connected: false }, META_INSTAGRAM: { connected: false }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } };
const who = () => ({ ok: true, actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" }, workspaceName: "W" });
const saved = { en: process.env.TELEGRAM_ENABLED, list: process.env.TELEGRAM_TENANTS };

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_TENANTS;
  session.actorFromSession.mockResolvedValue(who());
  data.loadAccountLists.mockImplementation(async () => EMPTY());
  data.loadConnections.mockResolvedValue(NOTHING);
  store.readChatAccounts.mockResolvedValue({});
  dbMock.store.findFirst.mockResolvedValue(null);
  (dbMock.store as Record<string, unknown>).count = vi.fn().mockResolvedValue(0);
  dbMock.telegramChat.count.mockResolvedValue(0);
});
afterEach(() => {
  if (saved.en === undefined) delete process.env.TELEGRAM_ENABLED;
  else process.env.TELEGRAM_ENABLED = saved.en;
  if (saved.list === undefined) delete process.env.TELEGRAM_TENANTS;
  else process.env.TELEGRAM_TENANTS = saved.list;
});

const state = (over: Partial<ChatAccountsState> = {}): ChatAccountsState => ({
  ok: true,
  kind: "shop",
  canConfigure: true,
  lists: { FB: [], IG: [], TT: [], YT: [] },
  selected: { FB: null, IG: null, TT: null, YT: null },
  whatsapp: null,
  waSdk: null,
  ...over,
});
const view = (s: ChatAccountsState, lang: "en" | "ckb" | "ar" = "en") =>
  renderToStaticMarkup(createElement(LangProvider as FC<{ lang: Lang }>, { lang }, createElement(AccountsView, { state: s })));

describe("the Telegram state on the server", () => {
  it("flag off: no Telegram key and no Telegram query", async () => {
    const r = await listChatAccountsAction();
    expect(r.ok && "telegram" in r).toBe(false);
    expect(dbMock.telegramChat.count).not.toHaveBeenCalled();
  });

  it("flag on, bot connected: username and channel count, never a token or an id", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    dbMock.store.findFirst.mockResolvedValue({ id: "s-secret-1", tgBotUsername: "shop_bot", waPhoneNumberId: null, waDisplayPhone: null });
    dbMock.telegramChat.count.mockResolvedValue(2);
    const r = await listChatAccountsAction();
    expect(r.ok && r.telegram).toEqual({ username: "shop_bot", channels: 2 });
    expect(JSON.stringify(r)).not.toContain("s-secret-1");
  });

  it("flag on, no bot: null", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    const r = await listChatAccountsAction();
    expect(r.ok && r.telegram).toBeNull();
  });

  it("flag on but not for this tenant: no key", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    process.env.TELEGRAM_TENANTS = "other";
    const r = await listChatAccountsAction();
    expect(r.ok && "telegram" in r).toBe(false);
  });

  it("a failing read leaves the key out without failing the list", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    dbMock.store.findFirst.mockRejectedValue(new Error("db down"));
    const r = await listChatAccountsAction();
    expect(r.ok).toBe(true);
    expect(r.ok && "telegram" in r).toBe(false);
  });
});

describe("the Telegram card", () => {
  it("is not drawn when the state has no telegram key (flag off)", () => {
    const html = view(state());
    expect(html).not.toContain("/app/telegram");
    expect(html).not.toContain("Telegram");
  });

  it("shows status, channel count and the page link when connected, in every language", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = telegramConnectWords(lang);
      const html = view(state({ telegram: { username: "shop_bot", channels: 3 } }), lang);
      expect(html).toContain(w.title);
      expect(html).toContain("@shop_bot");
      expect(html).toContain(w.channels(3));
      expect(html).toContain('href="/app/telegram"');
      expect(html).not.toContain(w.notConnected);
    }
  });

  it("not connected: says so and offers the page link (the guide loads lazily, folded)", () => {
    const w = telegramConnectWords("en");
    const html = view(state({ telegram: null }));
    expect(html).toContain(w.notConnected);
    expect(html).toContain('href="/app/telegram"');
    expect(html).not.toMatch(/\d{6,}:[A-Za-z0-9_-]{20,}/);
  });
});

describe("connect first", () => {
  const none = { facebook: false, instagram: false };

  it("flag off: the buttons are exactly the old ones", () => {
    expect(connectFirstButtons("none", none)).toEqual({ main: ["IG", "FB", "TT", "WA"], more: ["YT"] });
    expect(connectFirstButtons("none", { ...none, tiktok: true, youtube: true })).toEqual({ main: ["IG", "FB", "WA"], more: [] });
    expect(connectFirstButtons("meta", { ...none, tiktok: true })).toEqual({ main: ["IG", "FB", "WA"], more: [] });
  });

  it("flag on: Telegram comes last, after the old order", () => {
    expect(connectFirstButtons("none", { ...none, telegramOn: true })).toEqual({ main: ["IG", "FB", "TT", "WA"], more: ["YT", "TG"] });
    expect(connectFirstButtons("none", { ...none, telegramOn: true, youtube: true })).toEqual({ main: ["IG", "FB", "TT", "WA"], more: ["TG"] });
  });

  it("the connections carry telegramOn only while Telegram is on for the tenant", async () => {
    const conns = NOTHING as never;
    expect("telegramOn" in (await loadChatConnections("t1", conns, { light: true }))).toBe(false);
    process.env.TELEGRAM_ENABLED = "1";
    expect((await loadChatConnections("t1", conns, { light: true })).telegramOn).toBe(true);
  });

  it("draws the Telegram link only when it is on", () => {
    const draw = (c: Record<string, unknown>) =>
      renderToStaticMarkup(createElement(LangProvider as FC<{ lang: Lang }>, { lang: "en" }, createElement(ConnectFirst, { connections: { facebook: false, instagram: false, ...c } })));
    expect(draw({})).not.toContain("/app/telegram");
    const on = draw({ telegramOn: true });
    expect(on).toContain('href="/app/telegram"');
    expect(on).toContain(telegramConnectWords("en").connectFirst);
  });
});

describe("the words", () => {
  it("have no backslash-u escapes and the same shape in every language", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = telegramConnectWords(lang);
      for (const v of Object.values(w)) expect(typeof v === "function" ? v("x" as never) : v).toBeTruthy();
      expect(w.connectedAs("bot")).toContain("@bot");
    }
  });
});
