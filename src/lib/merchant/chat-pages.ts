// The place a reader of the direct messages has got to, as a value short enough to travel as list_conversations' `id`.
// "older:IG:<unix seconds>" = the chats whose updated_time is older; "older:IG:<seconds>.<mark>" = after one chat among those of that second.
// A place in time (not a Graph cursor) stays right while the owner answers: an answered chat moves to the top, above the place.
import { createHash } from "node:crypto";

import type { Platform } from "./types";

/** A platform a next_page value can name: WhatsApp's stored chats are paged the same way. */
export type PagedPlatform = Platform | "WA";

export interface ChatPos {
  sec: number;
  tie?: string;
}

/** A chat as far as its place in the list goes. */
export interface Placed {
  id: string;
  updatedAt?: string;
}

export const secOf = (time?: string): number => Math.floor((Date.parse(time ?? "") || 0) / 1000);
const tieOf = (id: string): string => createHash("sha1").update(id).digest("hex").slice(0, 12);
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Newest first; the chats of one second in a fixed order of their own, whatever order Meta lists them in. */
export const byNewest = (a: Placed, b: Placed): number => secOf(b.updatedAt) - secOf(a.updatedAt) || order(tieOf(a.id), tieOf(b.id));

export const isAfter = (from: ChatPos, chat: Placed): boolean => {
  const sec = secOf(chat.updatedAt);
  return sec < from.sec || (sec === from.sec && from.tie !== undefined && tieOf(chat.id) > from.tie);
};

export const posAfter = (chat: Placed): ChatPos => ({ sec: secOf(chat.updatedAt), tie: tieOf(chat.id) });

const formatPage = (platform: PagedPlatform, pos: ChatPos): string => `older:${platform}:${pos.sec}${pos.tie ? `.${pos.tie}` : ""}`;

export function parsePage(value: string): { platform: PagedPlatform; from: ChatPos; account?: string } | null {
  const m = /^older:(IG|FB|WA):(\d{1,11})(?:\.([0-9a-f]{12}))?(?:@([A-Za-z0-9_-]{1,64}))?$/.exec(value);
  return m ? { platform: m[1] as PagedPlatform, from: { sec: Number(m[2]), ...(m[3] ? { tie: m[3] } : {}) }, ...(m[4] ? { account: m[4] } : {}) } : null;
}

/** On a first read, the chats of the oldest second reached on a platform with older ones: they are handed out with the next page. */
export function heldBack<C extends Placed & { platform: Platform }>(chats: readonly C[], older: readonly Platform[]): Set<C> {
  const low = (p: Platform) => Math.min(...chats.filter((c) => c.platform === p && secOf(c.updatedAt)).map((c) => secOf(c.updatedAt)));
  return new Set(older.flatMap((p) => chats.filter((c) => c.platform === p && secOf(c.updatedAt) === low(p))));
}

/**
 * For each platform that has more to read: the value to go on with. Nothing between the chats handed out and that place is left out.
 * On the first read more of the oldest second reached may not be listed yet, so the next one begins with that whole second (see heldBack).
 * `chats`: everything read; `unshown`: one that belongs in the answer and was cut off; `older`: platforms with chats beyond the ones read;
 * `end`: where the reading stopped, when that is further than the last chat (chats Meta would not give); `unreadFrom`: the newest chat a
 * rate limit left unread.
 */
export function nextPages<C extends Placed & { platform: PagedPlatform }>(o: {
  platforms: readonly PagedPlatform[];
  chats: readonly C[];
  unshown: (chat: C) => boolean;
  older: readonly PagedPlatform[];
  end?: Partial<Record<PagedPlatform, ChatPos>>;
  unreadFrom?: Partial<Record<PagedPlatform, number>>;
}): Partial<Record<PagedPlatform, string>> {
  const out: Partial<Record<PagedPlatform, string>> = {};
  for (const p of o.platforms) {
    const list = o.chats.filter((c) => c.platform === p && secOf(c.updatedAt)).sort(byNewest);
    const cut = list.findIndex(o.unshown);
    let pos: ChatPos | undefined;
    if (cut > 0) pos = posAfter(list[cut - 1]);
    else if (cut === 0) pos = { sec: secOf(list[0].updatedAt) + 1 };
    else if (o.older.includes(p)) pos = o.end?.[p] ?? (list.length ? posAfter(list[list.length - 1]) : undefined);
    const unsettled = o.older.includes(p) && !o.end?.[p] && list.length ? secOf(list[list.length - 1].updatedAt) : 0;
    const floor = Math.max(o.unreadFrom?.[p] ?? 0, unsettled);
    if (floor && (!pos || pos.sec <= floor)) pos = { sec: floor + 1 };
    if (pos) out[p] = formatPage(p, pos);
  }
  return out;
}
