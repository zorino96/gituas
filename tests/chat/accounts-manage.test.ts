import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// B4: an account whose token has run out is shown with Reconnect, and every account has a Disconnect that asks first and then runs the
// app's own action behind the chat's gate; the chat's saved choice forgets an account that was disconnected.

const session = vi.hoisted(() => ({ actorFromSession: vi.fn() }));
const data = vi.hoisted(() => ({ loadAccountLists: vi.fn(), loadConnections: vi.fn() }));
const store = vi.hoisted(() => ({ readChatAccounts: vi.fn(), writeChatAccounts: vi.fn() }));
const dbMock = vi.hoisted(() => ({ auditLog: { create: vi.fn() }, store: { findFirst: vi.fn() }, oAuthCredential: { findFirst: vi.fn(), findMany: vi.fn() } }));
const acts = vi.hoisted(() => ({ disconnectAccountAction: vi.fn() }));
vi.mock("@/lib/chat/session", () => session);
vi.mock("@/app/app/data", () => data);
vi.mock("@/lib/chat/accounts", () => store);
vi.mock("@/lib/db", () => ({ db: dbMock }));
vi.mock("@/app/app/actions", () => acts);
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));

import { disconnectChatAccountAction, listChatAccountsAction, type ChatAccountsState } from "@/app/app/assistant/account-actions";
import { AccountsView } from "@/app/app/assistant/chat-accounts";
import { LangProvider } from "@/lib/i18n/client";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const LIVE = { META_FACEBOOK: [{ id: "fb1", name: "Live Page", avatarUrl: null }], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] };
const who = (role = "OWNER") => ({ ok: true, actor: { tenantId: "t1", userId: "u1", role, kind: "shop", lang: "en" }, workspaceName: "W" });

beforeEach(() => {
  vi.resetAllMocks();
  session.actorFromSession.mockResolvedValue(who());
  data.loadAccountLists.mockResolvedValue(LIVE);
  data.loadConnections.mockResolvedValue({ META_FACEBOOK: { accountId: "fb1" }, META_INSTAGRAM: {}, TIKTOK: {}, YOUTUBE: {} });
  store.readChatAccounts.mockResolvedValue({ META_FACEBOOK: "fb1" });
  store.writeChatAccounts.mockResolvedValue({ ok: true, choice: {} });
  dbMock.store.findFirst.mockResolvedValue(null);
  dbMock.oAuthCredential.findMany.mockResolvedValue([
    { provider: "META_FACEBOOK", providerAccountId: "fb-old", providerAccountName: "Old Page" },
    { provider: "META_FACEBOOK", providerAccountId: "fb1", providerAccountName: "Live Page" },
    { provider: "META_FACEBOOK", providerAccountId: "act_1", providerAccountName: "Ads" },
  ]);
  acts.disconnectAccountAction.mockResolvedValue({ ok: true });
});

describe("expired accounts on the server", () => {
  it("lists a Page with an expired token apart from the live ones, never an ad account", async () => {
    const r = await listChatAccountsAction();
    if (!r.ok) throw new Error("expected ok");
    expect(r.expired).toEqual({ FB: [{ id: "fb-old", name: "Old Page" }] });
    expect(r.lists.FB.map((a) => a.id)).toEqual(["fb1"]);
    expect(dbMock.oAuthCredential.findMany.mock.calls[0][0].where.tenantId).toBe("t1");
  });
});

describe("disconnectChatAccountAction", () => {
  it("runs the app's own action, forgets the account the chat was using, and returns the new state", async () => {
    const r = await disconnectChatAccountAction({ platform: "FB", id: "fb1" });
    expect(r.ok).toBe(true);
    expect(acts.disconnectAccountAction).toHaveBeenCalledWith("META_FACEBOOK", "fb1");
    expect(store.writeChatAccounts).toHaveBeenCalledWith("t1", { META_FACEBOOK: null });
  });

  it("leaves the saved choice alone when another account is disconnected", async () => {
    await disconnectChatAccountAction({ platform: "FB", id: "fb-old" });
    expect(store.writeChatAccounts).not.toHaveBeenCalled();
  });

  it("refuses a viewer, a desk, a foreign workspace and bad input, and reports a failed disconnect", async () => {
    session.actorFromSession.mockResolvedValue(who("VIEWER"));
    expect((await disconnectChatAccountAction({ platform: "FB", id: "fb1" })).ok).toBe(false);
    session.actorFromSession.mockResolvedValue({ ...who(), actor: { ...who().actor, kind: "news" } });
    expect((await disconnectChatAccountAction({ platform: "FB", id: "fb1" })).ok).toBe(false);
    session.actorFromSession.mockResolvedValue(who());
    expect((await disconnectChatAccountAction({ platform: "FB", id: "fb1", workspaceId: "other" })).ok).toBe(false);
    expect((await disconnectChatAccountAction({ platform: "XX" as never, id: "" })).ok).toBe(false);
    acts.disconnectAccountAction.mockResolvedValue({ ok: false, error: "x" });
    expect((await disconnectChatAccountAction({ platform: "FB", id: "fb1" })).ok).toBe(false);
    expect(acts.disconnectAccountAction).toHaveBeenCalledTimes(1);
  });
});

describe("the card", () => {
  const state = (over: Partial<ChatAccountsState> = {}): ChatAccountsState => ({
    ok: true,
    kind: "shop",
    lists: { FB: [{ id: "fb1", name: "Live Page", avatarUrl: null }], IG: [], TT: [], YT: [] },
    selected: { FB: "fb1", IG: null, TT: null, YT: null },
    canConfigure: true,
    expired: { FB: [{ id: "fb-old", name: "Old Page" }] },
    ...over,
  });
  const draw = (lang: "ckb" | "ar" | "en", s: ChatAccountsState, withDisconnect = true) => {
    return renderToStaticMarkup(
      createElement(LangProvider, { lang, children: createElement(AccountsView, { state: s, onDisconnectAccount: withDisconnect ? async () => true : undefined }) } as never),
    );
  };

  it("shows Reconnect only on the expired account and Disconnect on each, in three languages, without the confirm text yet", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const t = { ckb, ar, en }[lang].chat.accounts;
      const html = draw(lang, state());
      expect(html).toContain("Old Page");
      expect(html).toContain(t.expired);
      expect(html.split(`${t.reconnect}</a>`).length - 1).toBe(1);
      expect(html.split(`aria-label="${t.accDisconnect}: `).length - 1).toBe(2);
      expect(html).not.toContain(t.accConfirm);
    }
  });

  it("offers neither to a viewer nor when no disconnect is wired", () => {
    expect(draw("en", state({ canConfigure: false }))).not.toContain(en.chat.accounts.accDisconnect);
    expect(draw("en", state(), false)).not.toContain(en.chat.accounts.accDisconnect);
  });
});
