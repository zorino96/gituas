import type React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Telegram page assembly: health strip states, Settings row, Today tile, and flag-off proofs.
const h = vi.hoisted(() => ({
  db: {
    store: { findFirst: vi.fn() },
    conversationMessage: { findMany: vi.fn() },
  },
  ws: { id: "t1", kind: "MERCHANT", role: "OWNER" } as { id: string; kind: string; role: string },
  checkBot: vi.fn(),
  noticeState: vi.fn(),
  threads: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children?: unknown; className?: string }) => createElement("a", { href, className }, children as never) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("@/app/app/data", () => ({ requireWorkspace: async () => h.ws, currentWorkspace: async () => h.ws }));
vi.mock("@/lib/i18n", async () => {
  const actual = await vi.importActual<typeof import("@/lib/i18n")>("@/lib/i18n");
  return { ...actual, getLang: async () => "en" };
});
vi.mock("@/lib/telegram/health", () => ({ checkBot: h.checkBot }));
vi.mock("@/lib/telegram/order-notice", () => ({ telegramOrderNoticeState: h.noticeState }));
vi.mock("@/app/app/telegram/actions", () => ({ connectTelegramAction: vi.fn(), disconnectTelegramAction: vi.fn() }));
vi.mock("@/app/app/telegram/inbox-actions", () => ({ loadTelegramThreads: h.threads }));
// Client cards load their own data: stand-ins keep this test about the assembly.
vi.mock("@/app/app/telegram/share-card", () => ({ ShareCard: () => createElement("div", null, "SHARE") }));
vi.mock("@/app/app/telegram/profile-card", () => ({ ProfileCard: () => createElement("div", null, "PROFILE") }));
vi.mock("@/app/app/telegram/channels", () => ({ ChannelsCard: () => createElement("div", null, "CHANNELS") }));
vi.mock("@/app/app/telegram/notice-card", () => ({ NoticeCard: ({ initialOn }: { initialOn: boolean }) => createElement("div", null, `NOTICE:${initialOn}`) }));
vi.mock("@/app/app/telegram/inbox", () => ({ Inbox: () => createElement("div", null, "INBOX") }));
vi.mock("@/app/app/telegram/connect-card", () => ({ ConnectCard: ({ connected }: { connected: unknown }) => createElement("div", null, connected ? "CONNECTED-CARD" : "CONNECT-FORM") }));
vi.mock("@/app/app/telegram/guide", () => ({ Guide: () => createElement("div", null, "GUIDE") }));

import TelegramPage from "@/app/app/telegram/page";
import { HealthStrip } from "@/app/app/telegram/health-strip";
import { TelegramSettingsRow } from "@/app/app/telegram/settings-row";
import { TodayTelegram } from "@/app/app/telegram/today-tile";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { telegramPageWords, type PageStateKey } from "@/lib/i18n/telegram-page";

const LANGS: Lang[] = ["en", "ckb", "ar"];
const STATES: PageStateKey[] = ["ok", "token_revoked", "webhook_missing", "webhook_other", "errors", "off"];
const render = (lang: Lang, node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(LangProvider as unknown as (p: { lang: Lang }) => React.ReactElement, { lang }, node));
const html = async (node: unknown) => render("en", (await node) as ReturnType<typeof createElement>);

const saved = { en: process.env.TELEGRAM_ENABLED, list: process.env.TELEGRAM_TENANTS };
beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
  h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
  h.db.store.findFirst.mockResolvedValue({ id: "s1", tgBotId: "999", tgBotUsername: "shop_bot" });
  h.checkBot.mockResolvedValue({ state: "ok", username: "shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: true });
  h.noticeState.mockResolvedValue({ ok: true, on: true });
  h.threads.mockResolvedValue([]);
});
afterEach(() => {
  if (saved.en === undefined) delete process.env.TELEGRAM_ENABLED;
  else process.env.TELEGRAM_ENABLED = saved.en;
  if (saved.list === undefined) delete process.env.TELEGRAM_TENANTS;
  else process.env.TELEGRAM_TENANTS = saved.list;
});

describe("health strip", () => {
  for (const lang of LANGS) {
    for (const state of STATES) {
      it(`renders ${state} in ${lang}`, () => {
        const out = render(lang, createElement(HealthStrip, { state, username: "shop_bot", canConfigure: true }));
        expect(out).toContain(telegramPageWords(lang).state[state]);
        expect(out).toContain("https://t.me/shop_bot");
        // The paste-a-new-token form shows only when the token is revoked.
        expect(out.includes('id="tg-new-token"')).toBe(state === "token_revoked");
      });
    }
  }
  it("token revoked without the configure right has no form", () => {
    expect(render("en", createElement(HealthStrip, { state: "token_revoked", username: "b", canConfigure: false }))).not.toContain("tg-new-token");
  });
});

describe("Telegram page", () => {
  it("flag off: 404 and no database read", async () => {
    delete process.env.TELEGRAM_ENABLED;
    await expect(TelegramPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(h.db.store.findFirst).not.toHaveBeenCalled();
    expect(h.checkBot).not.toHaveBeenCalled();
  });

  it("not connected: connect form for the owner, a plain note for a member", async () => {
    h.db.store.findFirst.mockResolvedValue({ id: "s1", tgBotId: null, tgBotUsername: null });
    expect(await html(await TelegramPage())).toContain("CONNECT-FORM");
    h.ws = { id: "t1", kind: "MERCHANT", role: "MEMBER" };
    const m = await html(await TelegramPage());
    expect(m).not.toContain("CONNECT-FORM");
    expect(m).toContain(telegramPageWords("en").askOwner);
    expect(h.checkBot).not.toHaveBeenCalled();
  });

  it("connected, ok: sections in the planned order", async () => {
    const out = await html(await TelegramPage());
    const order = ["Connection", "SHARE", "PROFILE", "CHANNELS", "NOTICE:true", "INBOX", "CONNECTED-CARD"].map((s) => out.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("token revoked shows the new-token form", async () => {
    h.checkBot.mockResolvedValue({ state: "token_revoked", username: "shop_bot", pendingUpdates: 0, channels: [], allowedUpdatesOk: false });
    expect(await html(await TelegramPage())).toContain("tg-new-token");
  });

  it("a member sees share, channels and inbox but not profile, notice or the connect card", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "MEMBER" };
    const out = await html(await TelegramPage());
    expect(out).toContain("SHARE");
    expect(out).toContain("CHANNELS");
    expect(out).toContain("INBOX");
    expect(out).not.toContain("PROFILE");
    expect(out).not.toContain("NOTICE:");
    expect(out).not.toContain("CONNECTED-CARD");
    expect(h.noticeState).not.toHaveBeenCalled();
  });

  it("one failing loader shows an error line for that section only", async () => {
    h.checkBot.mockRejectedValue(new Error("boom"));
    h.noticeState.mockResolvedValue({ ok: false, reason: "failed" });
    const out = await html(await TelegramPage());
    expect(out.split(telegramPageWords("en").sectionFailed).length - 1).toBe(2);
    expect(out).toContain("INBOX");
    expect(out).toContain("SHARE");
    h.threads.mockRejectedValue(new Error("boom"));
    expect(await html(await TelegramPage())).toContain("SHARE");
  });
});

describe("Settings row", () => {
  it("connected with a state chip, link and disconnect", () => {
    const out = render("en", createElement(TelegramSettingsRow, { connected: true, username: "shop_bot", state: "token_revoked" }));
    expect(out).toContain("@shop_bot");
    expect(out).toContain("Token no longer valid");
    expect(out).toContain('href="/app/telegram"');
    expect(out).toContain("Disconnect");
  });
  it("not connected links to the Telegram page without a disconnect button", () => {
    const out = render("en", createElement(TelegramSettingsRow, { connected: false, username: "", state: "off" }));
    expect(out).toContain("Not connected");
    expect(out).not.toContain("Disconnect");
  });
});

describe("Today tile", () => {
  it("flag off: nothing and no database read", async () => {
    delete process.env.TELEGRAM_ENABLED;
    expect(await TodayTelegram({ tenantId: "t1", lang: "en" })).toBeNull();
    expect(h.db.store.findFirst).not.toHaveBeenCalled();
  });
  it("no bot connected: nothing", async () => {
    h.db.store.findFirst.mockResolvedValue(null);
    expect(await TodayTelegram({ tenantId: "t1", lang: "en" })).toBeNull();
  });
  it("counts chats whose last message is a buyer message on the needs-you pile", async () => {
    h.db.conversationMessage.findMany.mockResolvedValue([
      { direction: "INBOUND", outcomeReason: "needs_you" },
      { direction: "INBOUND", outcomeReason: "unclear" },
      { direction: "OUTBOUND", outcomeReason: null },
      { direction: "INBOUND", outcomeReason: "answered" },
    ]);
    const out = renderToStaticMarkup((await TodayTelegram({ tenantId: "t1", lang: "en" })) as React.ReactElement);
    expect(out).toContain("<b>2</b>");
    expect(out).toContain('href="/app/telegram"');
  });
  it("a failed read shows no tile", async () => {
    h.db.conversationMessage.findMany.mockRejectedValue(new Error("db"));
    expect(await TodayTelegram({ tenantId: "t1", lang: "en" })).toBeNull();
  });
});

describe("Settings flag-off markup", () => {
  it("telegram null (flag off) renders exactly what an omitted prop renders, with no Telegram row", async () => {
    const { SettingsClient } = await import("@/app/app/settings/settings-client");
    const base = { slug: "s", whatsappNumber: null, waNumber: null, connections: [], account: { email: null, hasPassword: false } };
    const off = render("en", createElement(SettingsClient as never, { ...base, telegram: null }));
    const omitted = render("en", createElement(SettingsClient as never, base));
    expect(off).toBe(omitted);
    expect(off).not.toContain("/app/telegram");
    const on = render("en", createElement(SettingsClient as never, { ...base, telegram: { connected: false, username: "", state: "off" } }));
    expect(on).toContain('href="/app/telegram"');
  }, 120_000);
});
