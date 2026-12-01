import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// WhatsApp in the chat's Accounts card (B3): the server says whether a number is connected (phone and verified name, never a token or an
// id), disconnects it only through the WhatsApp page's own action behind the chat's gate, and the card draws the status, the connect
// buttons for someone who may configure, a confirm step before disconnecting, and the link to the WhatsApp page for templates and inbox.

const session = vi.hoisted(() => ({ actorFromSession: vi.fn() }));
const data = vi.hoisted(() => ({ loadAccountLists: vi.fn(), loadConnections: vi.fn() }));
const store = vi.hoisted(() => ({ readChatAccounts: vi.fn(), writeChatAccounts: vi.fn() }));
const dbMock = vi.hoisted(() => ({ auditLog: { create: vi.fn() }, store: { findFirst: vi.fn() }, oAuthCredential: { findFirst: vi.fn() } }));
const wa = vi.hoisted(() => ({ disconnectWhatsAppAction: vi.fn() }));
vi.mock("@/lib/chat/session", () => session);
vi.mock("@/app/app/data", () => data);
vi.mock("@/lib/chat/accounts", () => store);
vi.mock("@/lib/db", () => ({ db: dbMock }));
vi.mock("@/app/app/whatsapp/actions", () => wa);
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never),
}));

import { disconnectChatWhatsAppAction, listChatAccountsAction, type ChatAccountsState } from "@/app/app/assistant/account-actions";
import { AccountsView } from "@/app/app/assistant/chat-accounts";
import { LangProvider } from "@/lib/i18n/client";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const EMPTY = () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] });
const who = (over: Record<string, unknown> = {}) => ({ ok: true, actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", ...over }, workspaceName: "W" });

beforeEach(() => {
  vi.resetAllMocks();
  session.actorFromSession.mockResolvedValue(who());
  data.loadAccountLists.mockImplementation(async () => EMPTY());
  data.loadConnections.mockResolvedValue({ META_FACEBOOK: { connected: false }, META_INSTAGRAM: { connected: false }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } });
  store.readChatAccounts.mockResolvedValue({});
  dbMock.store.findFirst.mockResolvedValue({ waPhoneNumberId: "pn-secret-1", waDisplayPhone: "+964 750 123 4567" });
  dbMock.oAuthCredential.findFirst.mockResolvedValue({ providerAccountName: "Sunrise Bakery" });
  wa.disconnectWhatsAppAction.mockResolvedValue({ ok: true });
});

describe("the WhatsApp status on the server", () => {
  it("gives the phone and the verified name of the shop's number, never its id or token", async () => {
    const r = await listChatAccountsAction();
    if (!r.ok) throw new Error("expected ok");
    expect(r.whatsapp).toEqual({ phone: "+964 750 123 4567", name: "Sunrise Bakery" });
    expect(JSON.stringify(r)).not.toContain("pn-secret-1");
    expect(dbMock.store.findFirst.mock.calls[0][0].where).toMatchObject({ tenantId: "t1" });
  });

  it("says not connected when the shop has no number", async () => {
    dbMock.store.findFirst.mockResolvedValue(null);
    const r = await listChatAccountsAction();
    expect(r.ok && r.whatsapp).toBeNull();
  });

  it("leaves WhatsApp out for a desk, and when it cannot be read, without failing the list", async () => {
    session.actorFromSession.mockResolvedValue(who({ kind: "news" }));
    const desk = await listChatAccountsAction();
    expect(desk.ok && "whatsapp" in desk).toBe(false);
    session.actorFromSession.mockResolvedValue(who());
    dbMock.store.findFirst.mockRejectedValue(new Error("db down"));
    const r = await listChatAccountsAction();
    expect(r.ok).toBe(true);
    expect(r.ok && r.whatsapp).toBeUndefined();
  });
});

describe("disconnectChatWhatsAppAction", () => {
  it("calls the WhatsApp page's own disconnect and answers with the new state", async () => {
    dbMock.store.findFirst.mockResolvedValue(null);
    const r = await disconnectChatWhatsAppAction({ workspaceId: "t1" });
    expect(wa.disconnectWhatsAppAction).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ok: true, whatsapp: null });
  });

  it("refuses a tab on another workspace, a role that may not configure, and a desk, without disconnecting", async () => {
    expect(await disconnectChatWhatsAppAction({ workspaceId: "t2" })).toEqual({ ok: false, code: "workspace" });
    session.actorFromSession.mockResolvedValue(who({ role: "MEMBER" }));
    expect(await disconnectChatWhatsAppAction()).toEqual({ ok: false, code: "forbidden" });
    session.actorFromSession.mockResolvedValue(who({ kind: "news" }));
    expect(await disconnectChatWhatsAppAction()).toEqual({ ok: false, code: "forbidden" });
    session.actorFromSession.mockResolvedValue({ ok: false, code: "signin", lang: "en" });
    expect(await disconnectChatWhatsAppAction()).toEqual({ ok: false, code: "signin" });
    expect(wa.disconnectWhatsAppAction).not.toHaveBeenCalled();
  });

  it("answers internal, never the action's own text, when the disconnect fails", async () => {
    wa.disconnectWhatsAppAction.mockResolvedValue({ ok: false, error: "raw provider text" });
    expect(await disconnectChatWhatsAppAction()).toEqual({ ok: false, code: "internal" });
    wa.disconnectWhatsAppAction.mockRejectedValue(new Error("boom"));
    expect(await disconnectChatWhatsAppAction()).toEqual({ ok: false, code: "internal" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------

type L = "en" | "ckb" | "ar";
const DICT = { en, ckb, ar } as const;
const state = (over: Partial<ChatAccountsState> = {}): ChatAccountsState => ({
  ok: true,
  kind: "shop",
  canConfigure: true,
  lists: { FB: [], IG: [], TT: [], YT: [] },
  selected: { FB: null, IG: null, TT: null, YT: null },
  whatsapp: null,
  waSdk: { appId: "app", configId: "cfg", version: "v25.0" },
  ...over,
});
const view = (s: ChatAccountsState, lang: L = "en", props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(LangProvider, { lang, children: createElement(AccountsView, { state: s, ...props }) }));

describe("the WhatsApp part of the Accounts card", () => {
  it("shows the connected number and name, a Disconnect button (no confirm yet), and the WhatsApp page link", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const t = DICT[lang];
      const html = view(state({ whatsapp: { phone: "+964 750 123 4567", name: "Sunrise Bakery" } }), lang, { onWhatsAppDisconnect: async () => true });
      expect(html).toContain("+964 750 123 4567");
      expect(html).toContain("Sunrise Bakery");
      expect(html).toContain(`>${t.wa.connected}<`);
      expect(html).toContain(`>${t.wa.disconnect}<`);
      expect(html).not.toContain(t.chat.accounts.waConfirm);
      expect(html).toContain('href="/app/whatsapp"');
      expect(html).toContain(t.chat.accounts.whatsappHelp);
    }
  });

  it("offers connecting when no number is connected, and says so", () => {
    const html = view(state());
    expect(html).toContain(en.chat.accounts.waNone);
    expect(html).not.toContain(`>${en.wa.disconnect}<`);
    // the connect buttons load on demand: the placeholder is drawn first
    expect(html).toContain(en.chat.accounts.loading);
  });

  it("gives a role that may only look the status and no buttons", () => {
    const html = view(state({ canConfigure: false, whatsapp: { phone: "+964 750 123 4567", name: "" } }), "en", { onWhatsAppDisconnect: async () => true });
    expect(html).toContain("+964 750 123 4567");
    expect(html).toContain(en.chat.accounts.waViewOnly);
    expect(html).not.toContain(`>${en.wa.disconnect}<`);
    const none = view(state({ canConfigure: false }));
    expect(none).toContain(en.chat.accounts.waNone);
    expect(none).not.toContain(en.chat.accounts.loading);
  });

  it("only links to the WhatsApp page when the number could not be read, and draws nothing of WhatsApp for a desk", () => {
    const html = view(state({ whatsapp: undefined }));
    expect(html).not.toContain(en.chat.accounts.waNone);
    expect(html).toContain('href="/app/whatsapp"');
    expect(view(state({ kind: "news" }))).not.toContain("/app/whatsapp");
  });

  it("has every WhatsApp sentence in the three languages, Kurdish and Arabic in their own script", () => {
    const keys = ["whatsappHelp", "waNone", "waConfirm", "waConfirmYes", "waCancel", "waDisconnected", "waFailed", "waViewOnly"] as const;
    for (const k of keys) {
      expect(ckb.chat.accounts[k], k).toBeTruthy();
      expect(ar.chat.accounts[k], k).toBeTruthy();
      expect(en.chat.accounts[k], k).toBeTruthy();
      expect(ckb.chat.accounts[k]).not.toBe(en.chat.accounts[k]);
      expect(ar.chat.accounts[k]).not.toBe(en.chat.accounts[k]);
    }
  });
});
