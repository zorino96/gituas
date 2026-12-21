"use server";

// The chat's Accounts sheet: which Facebook Pages, Instagram accounts, TikTok accounts and YouTube channels are connected, which one the
// chat works with, and the choice of another. The choice itself is kept by src/lib/chat/accounts.ts (a cookie of the person's browser,
// checked against what is connected); these actions only put the session in front of it. The person, the role and the workspace come
// from the session, never from the request.

import { z } from "zod";

import { loadAccountLists, loadConnections, type Provider } from "@/app/app/data";
import { readChatAccounts, writeChatAccounts } from "@/lib/chat/accounts";
import type { Actor } from "@/lib/chat/confirm";
import { actorFromSession } from "@/lib/chat/session";
import type { ChatErrorCode, ChatKind } from "@/lib/chat/types";
import { db } from "@/lib/db";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { can } from "@/lib/workspace/roles";
import { withAccounts, type AccountChoice } from "@/lib/oauth/account-scope";
import { WA_APP_ID, WA_CONFIG_ID, WA_GRAPH } from "@/lib/whatsapp/cloud";

export type AccountPlatform = "FB" | "IG" | "TT" | "YT";

export interface AccountItem {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface ChatAccountsState {
  ok: true;
  kind: ChatKind;
  /** Every connected account, per platform, oldest first. */
  lists: Record<AccountPlatform, AccountItem[]>;
  /** The account the chat works with, per platform (null: none connected). */
  selected: Record<AccountPlatform, string | null>;
  canConfigure: boolean;
  /** Facebook Pages and Instagram accounts whose token has run out: still connected, but they must be connected again (never in `lists`). */
  expired?: Partial<Record<AccountPlatform, AccountItem[]>>;
  /**
   * A shop's WhatsApp number: its display phone and verified name, or null when none is connected.
   * and when it could not be read (the card then only links to the WhatsApp page).
   */
  whatsapp?: { phone: string; name: string } | null;
  /** The Embedded Signup settings (public app and configuration ids), or null while signup is not open. Only with `whatsapp`. */
  waSdk?: { appId: string; configId: string; version: string } | null;
  /**
   * The shop's Telegram bot: its username (no token) and channel count, or null when none is connected. The key exists only while
   * Telegram is on for the workspace (and the read worked), so the card is drawn only then.
   */
  telegram?: { username: string | null; channels: number } | null;
}

export type ChatAccountsResult = ChatAccountsState | { ok: false; code: ChatErrorCode };

const PLATFORMS = ["FB", "IG", "TT", "YT"] as const;
const PROVIDER: Record<AccountPlatform, Provider> = { FB: "META_FACEBOOK", IG: "META_INSTAGRAM", TT: "TIKTOK", YT: "YOUTUBE" };

// Only a Facebook Page and an Instagram account can be chosen: the chat has no TikTok or YouTube tool to act as them with, so a choice there
// would promise something it cannot do (the screen offers none; the same list is CHOOSABLE in chat-accounts.tsx).
const CHOOSABLE = ["FB", "IG"] as const;

const ChooseInput = z.object({
  platform: z.enum(CHOOSABLE),
  id: z.string().min(1).max(120),
  workspaceId: z.string().max(80).optional(),
});

/** A picture address from the platform is only drawn when it is https; a name is cut to a length a row can hold. */
const avatarOf = (url: string | null): string | null => (typeof url === "string" && url.length <= 2000 && /^https:\/\//i.test(url) ? url : null);
const nameOf = (name: string): string => (Array.from(name).length > 80 ? `${Array.from(name).slice(0, 79).join("")}…` : name);

type Gate = { ok: true; actor: Actor } | { ok: false; code: ChatErrorCode };

/** The session's person and workspace, when they may configure (connect and switch accounts). A tab left on another workspace is told so. */
async function gate(workspaceId: unknown): Promise<Gate> {
  const who = await actorFromSession();
  if (!who.ok) return { ok: false, code: who.code };
  if (typeof workspaceId === "string" && workspaceId !== who.actor.tenantId) return { ok: false, code: "workspace" };
  if (!can(who.actor.role, "configure")) return { ok: false, code: "forbidden" };
  return { ok: true, actor: who.actor };
}

/**
 * The lists and the chosen accounts of this workspace. `choice` is the choice just saved (the cookie written in this very request is not
 * read back); without it the saved choice is read.
 */
async function stateOf(actor: Actor, choice?: AccountChoice): Promise<ChatAccountsState> {
  const lists = await loadAccountLists(actor.tenantId);
  const view = {} as Record<AccountPlatform, AccountItem[]>;
  const selected = { FB: null, IG: null, TT: null, YT: null } as Record<AccountPlatform, string | null>;
  for (const p of PLATFORMS) view[p] = lists[PROVIDER[p]].map((a) => ({ id: a.id, name: nameOf(a.name), avatarUrl: avatarOf(a.avatarUrl) }));
  if (actor.kind === "shop") {
    // What every tool of the chat acts as right now: the saved choice, else the newest connection (what loadConnections picks).
    const saved = choice ?? (await readChatAccounts(actor.tenantId, lists).catch(() => ({}) as AccountChoice));
    const conns = await withAccounts(saved, () => loadConnections(actor.tenantId));
    for (const p of PLATFORMS) {
      const id = conns[PROVIDER[p]].accountId;
      selected[p] = id && lists[PROVIDER[p]].some((a) => a.id === id) ? id : null;
    }
  }
  const state: ChatAccountsState = { ok: true, kind: actor.kind, lists: view, selected, canConfigure: can(actor.role, "configure") };
  if (actor.kind === "shop") {
    const expired = await expiredOf(actor.tenantId, view).catch(() => ({}));
    if (Object.keys(expired).length) state.expired = expired;
    const wa = await whatsappOf(actor.tenantId).catch(() => undefined);
    if (wa !== undefined) {
      state.whatsapp = wa;
      state.waSdk = WA_CONFIG_ID ? { appId: WA_APP_ID, configId: WA_CONFIG_ID, version: WA_GRAPH } : null;
    }
    if (telegramEnabledFor(actor.tenantId)) {
      const tg = await telegramOf(actor.tenantId).catch(() => undefined);
      if (tg !== undefined) state.telegram = tg;
    }
  }
  return state;
}

/** Meta tokens cannot refresh: a Page or Instagram account past its expiry is hidden from the lists and has to be connected again. */
async function expiredOf(tenantId: string, live: Record<AccountPlatform, AccountItem[]>): Promise<Partial<Record<AccountPlatform, AccountItem[]>>> {
  const rows = await db.oAuthCredential.findMany({
    where: { tenantId, provider: { in: ["META_FACEBOOK", "META_INSTAGRAM"] }, expiresAt: { lt: new Date() } },
    orderBy: { createdAt: "asc" },
    select: { provider: true, providerAccountId: true, providerAccountName: true },
    take: 40,
  });
  const out: Partial<Record<AccountPlatform, AccountItem[]>> = {};
  for (const r of rows) {
    if (r.providerAccountId.startsWith("act_")) continue;
    const p: AccountPlatform = r.provider === "META_FACEBOOK" ? "FB" : "IG";
    if (live[p].some((a) => a.id === r.providerAccountId)) continue;
    (out[p] ??= []).push({ id: r.providerAccountId, name: nameOf(r.providerAccountName ?? r.providerAccountId) });
  }
  return out;
}

/** The shop's Telegram bot as the Telegram page shows it: the username and how many channels it posts to. No token, no ids. */
async function telegramOf(tenantId: string): Promise<{ username: string | null; channels: number } | null> {
  const store = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true, tgBotUsername: true } });
  if (!store) return null;
  const channels = await db.telegramChat.count({ where: { storeId: store.id } }).catch(() => 0);
  return { username: store.tgBotUsername ?? null, channels };
}

/** The shop's WhatsApp number as the WhatsApp page shows it: display phone and verified name. No token, no ids. */
async function whatsappOf(tenantId: string): Promise<{ phone: string; name: string } | null> {
  const store = await db.store.findFirst({ where: { tenantId, waPhoneNumberId: { not: null } }, select: { waPhoneNumberId: true, waDisplayPhone: true } });
  if (!store?.waPhoneNumberId) return null;
  const cred = await db.oAuthCredential.findFirst({
    where: { tenantId, provider: "META_WHATSAPP", providerAccountId: store.waPhoneNumberId },
    select: { providerAccountName: true },
  });
  return { phone: store.waDisplayPhone ?? "", name: nameOf(cred?.providerAccountName ?? "") };
}

export async function listChatAccountsAction(input?: { /** The workspace the screen was opened for. */ workspaceId?: string }): Promise<ChatAccountsResult> {
  const g = await gate(input?.workspaceId);
  if (!g.ok) return g;
  try {
    return await stateOf(g.actor);
  } catch {
    return { ok: false, code: "internal" };
  }
}

/** The chat works with this Facebook Page or Instagram account from now on (a shop only). An id that is not connected to the workspace is refused. */
export async function chooseChatAccountAction(input: { platform: AccountPlatform; id: string; workspaceId?: string }): Promise<ChatAccountsResult> {
  const g = await gate((input as { workspaceId?: unknown } | null)?.workspaceId);
  if (!g.ok) return g;
  const parsed = ChooseInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "badrequest" };
  // Nothing to switch.
  if (g.actor.kind !== "shop") return { ok: false, code: "forbidden" };
  const { platform, id } = parsed.data;
  try {
    const patch: Partial<Record<Provider, string | null>> = {};
    patch[PROVIDER[platform]] = id;
    const saved = await writeChatAccounts(g.actor.tenantId, patch);
    if (!saved.ok) return { ok: false, code: "not_found" };
    const state = await stateOf(g.actor, saved.choice);
    // Written down: which account the chat acts as decides where its posts and replies go.
    await db.auditLog
      .create({
        data: {
          tenantId: g.actor.tenantId,
          actor: "USER",
          action: "chat.account",
          metadata: { platform, accountId: id, name: state.lists[platform].find((a) => a.id === id)?.name ?? "", userId: g.actor.userId },
        },
      })
      .catch(() => undefined);
    return state;
  } catch {
    return { ok: false, code: "internal" };
  }
}

/**
 * Stops the shop's WhatsApp number answering, from the chat's Accounts card after the person confirmed it there. The work is the WhatsApp
 * page's own disconnectWhatsAppAction (same checks, same audit line); this only adds the chat's gate, so a tab left on another workspace
 * cannot disconnect the number of the workspace the session is on now.
 */
export async function disconnectChatWhatsAppAction(input?: { workspaceId?: string }): Promise<ChatAccountsResult> {
  const g = await gate(input?.workspaceId);
  if (!g.ok) return g;
  if (g.actor.kind !== "shop") return { ok: false, code: "forbidden" };
  try {
    const { disconnectWhatsAppAction } = await import("@/app/app/whatsapp/actions");
    const r = await disconnectWhatsAppAction();
    if (!r.ok) return { ok: false, code: "internal" };
    return await stateOf(g.actor);
  } catch {
    return { ok: false, code: "internal" };
  }
}

const DisconnectInput = z.object({ platform: z.enum(["FB", "IG", "TT", "YT"]), id: z.string().min(1).max(120), workspaceId: z.string().max(80).optional() }).strict();

/**
 * Disconnects one Page, Instagram account, TikTok or YouTube account, from the chat's Accounts card after the person confirmed it there.
 * The work is the app's own disconnectAccountAction (same checks, same audit line, same clean-up); this adds the chat's gate and drops the
 * account from the person's saved choice, so the chat never keeps acting as an account that is gone.
 */
export async function disconnectChatAccountAction(input: { platform: AccountPlatform; id: string; workspaceId?: string }): Promise<ChatAccountsResult> {
  const g = await gate((input as { workspaceId?: unknown } | null)?.workspaceId);
  if (!g.ok) return g;
  const parsed = DisconnectInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "badrequest" };
  if (g.actor.kind !== "shop") return { ok: false, code: "forbidden" };
  const { platform, id } = parsed.data;
  try {
    const wasChosen = (await readChatAccounts(g.actor.tenantId).catch(() => ({}) as AccountChoice))[PROVIDER[platform]] === id;
    const { disconnectAccountAction } = await import("@/app/app/actions");
    const r = await disconnectAccountAction(PROVIDER[platform] as Parameters<typeof disconnectAccountAction>[0], id);
    if (!r.ok) return { ok: false, code: "internal" };
    // The chat's saved choice forgets it when it was the one in use.
    const saved = wasChosen ? await writeChatAccounts(g.actor.tenantId, { [PROVIDER[platform]]: null }).catch(() => null) : null;
    return await stateOf(g.actor, saved?.ok ? saved.choice : undefined);
  } catch {
    return { ok: false, code: "internal" };
  }
}
