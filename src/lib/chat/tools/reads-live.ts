// The read tools that talk to Meta and Google: comments, messages and the account's insights. They use the same loaders as the
// shop screens (src/app/app/data.ts), each held to the request's deadline: a call that cannot finish in time is not started, and
// a slow or failed one becomes a reason the tool turns into a note, never a throw.

import {
  findChat,
  loadAccountLists,
  loadConnections,
  loadConversations,
  loadOlderChats,
  loadInsights,
  loadPosts,
  loadYouTube,
  type Connections,
  type InsightsResult,
  type PostsResult,
} from "@/app/app/data";
import { ownerFlag } from "@/lib/chat/needs-you";
import { db } from "@/lib/db";
import type { YouTubeBlock } from "@/lib/merchant/youtube-insights";
import type { ChatPos } from "@/lib/merchant/chat-pages";
import type { ChatMiss, MConversation, MPost } from "@/lib/merchant/types";
import { scopedAccount } from "@/lib/oauth/account-scope";
import { marketSignals } from "@/lib/orders/market";
import { loadCommentOutcomes } from "@/lib/shop/state";
import { readFacebookPost, readInstagramPost, type PostRef } from "@/lib/publishers/post-comments";
import { commentItems, type AccountsRead, type CommentItem } from "./reads-shape";
import { withinDeadline, type Live } from "./reads-shared";

const DAY = 86_400_000;

export type Unreadable = "not_connected" | "no_time" | "timeout" | "failed";

const metaConnected = (c: Connections): boolean => c.META_FACEBOOK.connected || c.META_INSTAGRAM.connected;

/**
 * The account each platform's live read covered, for a platform that has several connected (see AccountsRead). `chosen` is set when
 * the person chose that account in the chat (the whole turn runs inside their choice, see lib/chat/accounts.ts); without a choice the
 * read covered the newest account.
 */
async function accountsRead(tenantId: string, conns: Connections): Promise<AccountsRead> {
  const lists = await loadAccountLists(tenantId).catch(() => null);
  if (!lists) return {};
  const out: AccountsRead = {};
  const one = (platform: "FB" | "IG", provider: "META_FACEBOOK" | "META_INSTAGRAM", list: { id: string; name: string }[]) => {
    const conn = conns[provider];
    if (!conn.connected || list.length < 2) return;
    const name = conn.name ?? list.find((a) => a.id === conn.accountId)?.name ?? conn.accountId ?? "";
    out[platform] = { name, others: list.length - 1, ...(scopedAccount(provider) ? { chosen: true } : {}) };
  };
  one("FB", "META_FACEBOOK", lists.META_FACEBOOK);
  one("IG", "META_INSTAGRAM", lists.META_INSTAGRAM);
  return out;
}

/** The customers' comments on the latest posts of the connected Page and Instagram account, with what the automation did with each. */
export async function readComments(
  tenantId: string,
  deadline: number,
): Promise<{ ok: true; items: CommentItem[]; errors: PostsResult["errors"]; posts: MPost[]; accounts: AccountsRead } | { ok: false; reason: Unreadable }> {
  const conns = await loadConnections(tenantId);
  if (!metaConnected(conns)) return { ok: false, reason: "not_connected" };
  const [accounts, live] = await Promise.all([accountsRead(tenantId, conns), withinDeadline(deadline, () => loadPosts(tenantId, conns))]);
  if (!live.ok) return { ok: false, reason: live.reason };
  const { posts, errors } = live.value;
  const outcomes = await loadCommentOutcomes(
    tenantId,
    posts.flatMap((p) => p.comments.flatMap((c) => [c.id, ...c.replies.map((r) => r.id)])),
  );
  return { ok: true, items: commentItems(posts, outcomes), errors, posts, accounts };
}

/**
 * ALL the comments of one post (read page by page up to `max`), shaped like the latest-posts read. The post is the connected account's own
 * (a link or an id); one that is not found there says so, it is never guessed. `more` is true when the post has more comments than were read.
 */
export async function readPostComments(
  tenantId: string,
  deadline: number,
  platform: "FB" | "IG",
  ref: PostRef,
  max: number,
): Promise<{ ok: true; items: CommentItem[]; post: MPost; read: number; more: boolean; accounts: AccountsRead } | { ok: false; reason: Unreadable | "not_found" }> {
  const conns = await loadConnections(tenantId);
  const account = platform === "IG" ? conns.META_INSTAGRAM : conns.META_FACEBOOK;
  if (!account.connected) return { ok: false, reason: "not_connected" };
  const [accounts, live] = await Promise.all([
    accountsRead(tenantId, conns),
    withinDeadline(
      deadline,
      () =>
        (platform === "IG" ? readInstagramPost(tenantId, ref, { self: { id: conns.META_INSTAGRAM.accountId, username: conns.META_INSTAGRAM.name }, max, deadline }) : readFacebookPost(tenantId, ref, { max, deadline })).catch((e: unknown) => {
          // Meta's own refusals are logged where they are met; this is our side breaking, which withinDeadline would hide. Only the kind of error.
          console.error("[post-comments]", platform, "read threw:", e instanceof Error ? e.name : "unknown");
          throw e;
        }),
      { minMs: 3_000 },
    ),
  ]);
  if (!live.ok) return { ok: false, reason: live.reason };
  if (!live.value.ok) return { ok: false, reason: live.value.reason === "not_found" ? "not_found" : live.value.reason };
  const { post, read, more } = live.value;
  const outcomes = await loadCommentOutcomes(
    tenantId,
    post.comments.flatMap((c) => [c.id, ...c.replies.map((r) => r.id)]),
  );
  return { ok: true, items: commentItems([post], outcomes), post, read, more, accounts };
}

export interface ConversationsRead {
  conversations: MConversation[];
  unreadable: number;
  errors: { platform: "FB" | "IG"; message: string }[];
  /** Per buyer id: why the assistant left their last message for the person ("needs_you" or "unclear"). */
  flags: Record<string, string>;
  /** Buyers with an open order. */
  orderBuyers: Set<string>;
  /** The account each platform's conversations were read from, where the shop has more than one. */
  accounts: AccountsRead;
  /** Platforms that have older chats than the ones read. */
  older: ("FB" | "IG")[];
  /** Platforms that asked to slow down, so not everything asked for was read. */
  rateLimited: ("FB" | "IG")[];
  /** Per such platform: the newest chat the slow-down left unread (unix seconds). */
  unreadFrom?: Partial<Record<"FB" | "IG", number>>;
  /** A read further back: where it stopped. */
  pageEnd?: Partial<Record<"FB" | "IG", ChatPos>>;
  /** A read further back that ran out of time. */
  late?: boolean;
}

/** Read past the first page until `until` is satisfied (see loadConversations for where it stops anyway). */
export interface ReadFurther {
  until: (conversations: MConversation[]) => boolean;
  only?: "FB" | "IG";
}

/** The latest direct-message threads of the connected accounts, with the assistant's flags and which buyers have an open order. */
export async function readConversations(tenantId: string, deadline: number, further?: ReadFurther): Promise<({ ok: true } & ConversationsRead) | { ok: false; reason: Unreadable }> {
  const conns = await loadConnections(tenantId);
  if (!metaConnected(conns)) return { ok: false, reason: "not_connected" };
  const [accounts, live] = await Promise.all([accountsRead(tenantId, conns), withinDeadline(deadline, () => loadConversations(tenantId, conns, further && { ...further, deadline: deadline - 1_500 }))]);
  if (!live.ok) return { ok: false, reason: live.reason };
  const { conversations, unreadable, errors } = live.value;
  const older = Object.keys(live.value.next ?? {}) as ("FB" | "IG")[];
  return { ok: true, conversations, unreadable, errors, ...(await marksFor(tenantId, conversations)), accounts, older, rateLimited: live.value.rateLimited ?? [], unreadFrom: live.value.unreadFrom };
}

/** The assistant's flags and the buyers with an open order, for the people of these chats. */
async function marksFor(tenantId: string, conversations: MConversation[]): Promise<Pick<ConversationsRead, "flags" | "orderBuyers">> {
  const ids = conversations.map((c) => c.participantId).filter((id): id is string => !!id);
  const orderBuyers = new Set<string>();
  const flags: Record<string, string> = {};
  if (ids.length) {
    const [orders, rows] = await Promise.all([
      db.order.findMany({ where: { tenantId, buyerKey: { in: ids }, status: { in: ["NEW", "CONFIRMED"] } }, select: { buyerKey: true } }),
      db.conversationMessage.findMany({
        where: { store: { tenantId }, channelType: "DM", direction: "INBOUND", authorId: { in: ids }, createdAt: { gt: new Date(Date.now() - 3 * DAY) } },
        orderBy: { createdAt: "desc" },
        select: { authorId: true, outcomeReason: true },
        take: Math.max(400, ids.length * 10),
      }),
    ]);
    for (const o of orders) if (o.buyerKey) orderBuyers.add(o.buyerKey);
    const seen = new Set<string>();
    for (const r of rows) {
      if (!r.authorId || seen.has(r.authorId)) continue;
      seen.add(r.authorId);
      // Only the buyer's latest message counts: once a later one was answered, the chat is out of the pile.
      const flag = ownerFlag(r.outcomeReason);
      if (flag) flags[r.authorId] = flag;
    }
  }
  return { flags, orderBuyers };
}

/** The chats after a place far down one platform's list (see loadOlderChats): what list_conversations reads for a next_page value. */
export async function readOlderConversations(
  tenantId: string,
  platform: "FB" | "IG",
  from: ChatPos,
  batch: (found: MConversation[]) => number,
  deadline: number,
): Promise<({ ok: true } & ConversationsRead) | { ok: false; reason: Unreadable }> {
  const conns = await loadConnections(tenantId);
  if (!conns[platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK"].connected) return { ok: false, reason: "not_connected" };
  const [accounts, r] = await Promise.all([accountsRead(tenantId, conns), loadOlderChats(tenantId, platform, from, { batch, deadline: deadline - 1_500 })]);
  const errors =
    r.stopped === "failed" || r.stopped === "expired" ? [{ platform, message: r.stopped === "expired" ? "token expired, reconnect" : "request failed" }] : [];
  return {
    ok: true,
    conversations: r.conversations,
    unreadable: r.unreadable,
    errors,
    ...(await marksFor(tenantId, r.conversations)),
    accounts,
    older: r.more ? [platform] : [],
    rateLimited: r.stopped === "slow" ? [platform] : [],
    pageEnd: { [platform]: r.end },
    late: r.stopped === "time" || undefined,
  };
}

/** One chat by its id (see findChat), with the same marks. Without a platform both are asked, the likelier one first. */
export async function readOneConversation(
  tenantId: string,
  id: string,
  platform: "FB" | "IG" | undefined,
  deadline: number,
): Promise<({ ok: true; conversation: MConversation } & Pick<ConversationsRead, "flags" | "orderBuyers">) | { ok: false; reason: Unreadable | ChatMiss }> {
  const conns = await loadConnections(tenantId);
  if (!metaConnected(conns)) return { ok: false, reason: "not_connected" };
  // Messenger's ids start with "t_".
  const order = platform ? [platform] : id.startsWith("t_") ? (["FB", "IG"] as const) : (["IG", "FB"] as const);
  const live = await withinDeadline(deadline, async () => {
    let why: ChatMiss = "gone";
    for (const p of order) {
      if (!conns[p === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK"].connected) continue;
      const r = await findChat(tenantId, p, id);
      if (r.ok) return r.chat;
      if (r.miss !== "gone") why = r.miss;
    }
    return why;
  });
  if (!live.ok) return { ok: false, reason: live.reason };
  if (typeof live.value === "string") return { ok: false, reason: live.value };
  return { ok: true, conversation: live.value, ...(await marksFor(tenantId, [live.value])) };
}

export interface InsightsRead {
  /** The shop's own numbers over `days`, from what Gituas already receives. */
  own: { dms: number; comments: number; orders: number };
  waTaps7d: number;
  market: ReturnType<typeof marketSignals>;
  connections: { FB: boolean; IG: boolean; YT: boolean };
  /** Each live part is its own result: the others still arrive when one fails. */
  account: Live<InsightsResult>;
  youtube: Live<YouTubeBlock | null>;
  posts: Live<MPost[]>;
}

/** The numbers behind the Insights screen. The database parts are always there; the Meta and Google parts each may be missing. */
export async function readInsights(tenantId: string, deadline: number, days: number): Promise<InsightsRead> {
  const since = new Date(Date.now() - days * DAY);
  const conns = await loadConnections(tenantId);
  const inbound = { store: { tenantId }, direction: "INBOUND" as const, createdAt: { gt: since } };
  const [dms, comments, orders, waTaps7d, products, messages, recentOrders, account, youtube, posts] = await Promise.all([
    db.conversationMessage.count({ where: { ...inbound, channelType: "DM" } }),
    db.conversationMessage.count({ where: { ...inbound, channelType: "COMMENT" } }),
    db.order.count({ where: { tenantId, createdAt: { gt: since }, status: { notIn: ["CANCELLED", "RETURNED"] } } }),
    db.auditLog.count({ where: { tenantId, action: "wa.tap", createdAt: { gte: new Date(Date.now() - 7 * DAY) } } }),
    db.product.findMany({ where: { active: true, store: { tenantId } }, select: { id: true, name: true }, orderBy: { updatedAt: "desc" }, take: 200 }),
    db.conversationMessage.findMany({
      where: { ...inbound, commentType: { in: ["QUESTION", "ORDER", "NEGOTIATION"] } },
      select: { boundProductId: true, commentType: true, intent: true },
      take: 5000,
    }),
    db.order.findMany({ where: { tenantId, createdAt: { gt: since } }, select: { productId: true, status: true } }),
    // Meta and Google answer in their own time: each part is held to the deadline on its own.
    metaConnected(conns) ? withinDeadline(deadline, () => loadInsights(tenantId, conns, Math.min(days, 90))) : Promise.resolve<Live<InsightsResult>>({ ok: false, reason: "failed" }),
    conns.YOUTUBE.connected ? withinDeadline(deadline, () => loadYouTube(tenantId, conns)) : Promise.resolve<Live<YouTubeBlock | null>>({ ok: true, value: null }),
    metaConnected(conns) ? withinDeadline(deadline, async () => (await loadPosts(tenantId, conns)).posts) : Promise.resolve<Live<MPost[]>>({ ok: true, value: [] }),
  ]);
  const names = Object.fromEntries(products.map((p) => [p.id, p.name]));
  return {
    own: { dms, comments, orders },
    waTaps7d,
    market: marketSignals(messages, recentOrders, names),
    connections: { FB: conns.META_FACEBOOK.connected, IG: conns.META_INSTAGRAM.connected, YT: conns.YOUTUBE.connected },
    account,
    youtube,
    posts,
  };
}
