"use server";

import { dict, getLang, type Dict } from "@/lib/i18n";
import type { MConversation, MMessage, Platform } from "@/lib/merchant/types";
import { withAccounts } from "@/lib/oauth/account-scope";
import { accountChoiceFrom, currentWorkspace, loadConnections, loadConversations, loadOlderMessages, type Connections } from "../data";
import { friendlyError } from "../format";
import { chatMarks } from "./marks";

// Reading further back than the Messages screen's first page. The browser sends a platform, a cursor, a conversation id and the
// account it is showing; the workspace and the account are checked here as the page checks them, and no token ever goes back.

/** The accounts the screen shows (their platform ids). */
export type ShownAccounts = Partial<Record<Platform, string | undefined>>;

export type MoreConversations =
  | {
      ok: true;
      conversations: MConversation[];
      orderBuyers: string[];
      flags: Record<string, string>;
      silent?: Record<string, string>;
      smartOff?: string;
      unreadable: number;
      next: Partial<Record<Platform, string>>;
      rateLimited: Platform[];
      errors: { platform: Platform; message: string }[];
    }
  | { ok: false; error: string };

export type OlderChatMessages = { ok: true; messages: MMessage[]; next?: string } | { ok: false; error: string; rateLimited?: boolean };

const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
const isPlatform = (v: unknown): v is Platform => v === "FB" || v === "IG";

/** Runs `fn` in the signed-in workspace, acting as the accounts the screen shows. */
async function asShown<T>(accounts: ShownAccounts, fn: (tenantId: string, conns: Connections, t: Dict) => Promise<T>): Promise<T | { ok: false; error: string }> {
  const t = dict(await getLang());
  const ws = await currentWorkspace();
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  const fb = text(accounts?.FB, 100);
  const ig = text(accounts?.IG, 100);
  const { choice } = await accountChoiceFrom(ws.id, { fb, ig });
  // An account that was shown and is no longer connected here is refused: another account's chats must not join this list.
  if ((fb && choice.META_FACEBOOK !== fb) || (ig && choice.META_INSTAGRAM !== ig)) return { ok: false, error: t.errors.expired };
  return withAccounts(choice, async () => fn(ws.id, await loadConnections(ws.id), t));
}

/** The next page of each platform that has one. */
export async function moreConversationsAction(cursors: Partial<Record<Platform, string>>, accounts: ShownAccounts): Promise<MoreConversations> {
  const after: Partial<Record<Platform, string>> = {};
  for (const p of ["FB", "IG"] as const) {
    const cursor = text(cursors?.[p], 2000);
    if (cursor !== undefined) after[p] = cursor;
  }
  return asShown<MoreConversations>(accounts, async (tenantId, conns, t) => {
    const r = await loadConversations(tenantId, conns, { after });
    return {
      ok: true,
      conversations: r.conversations,
      ...(await chatMarks(tenantId, r.conversations)),
      unreadable: r.unreadable,
      next: r.next ?? {},
      rateLimited: r.rateLimited ?? [],
      errors: r.errors.map((e) => ({ platform: e.platform, message: friendlyError(e.message, t) })),
    };
  });
}

/** The older messages of one chat. `after` is the cursor the call before gave (Messenger only). */
export async function olderMessagesAction(platform: Platform, conversationId: string, after: string | undefined, accounts: ShownAccounts): Promise<OlderChatMessages> {
  return asShown<OlderChatMessages>(accounts, async (tenantId, _conns, t) => {
    // The id goes into a Graph address: only the characters Meta's own ids are made of.
    if (!isPlatform(platform) || !/^[A-Za-z0-9_=-]{1,500}$/.test(text(conversationId, 500) ?? "")) return { ok: false, error: t.errors.generic };
    const r = await loadOlderMessages(tenantId, platform, conversationId, text(after, 2000));
    if (!r.ok) return { ok: false, error: friendlyError(r.error, t), rateLimited: r.rateLimited };
    return r;
  });
}
