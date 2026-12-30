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
import { scopedAccount, withAccounts } from "@/lib/oauth/account-scope";
import { marketSignals } from "@/lib/orders/market";
import { loadCommentOutcomes } from "@/lib/shop/state";
import { readFacebookPost, readInstagramPost, type PostRef } from "@/lib/publishers/post-comments";
import { eachAccount, severalAccounts, type Account } from "./each-account";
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

/** The newest posts per platform one list of comments goes through, and the most comments read from each of them. */
export const COMMENT_POSTS = 25;
const COMMENTS_PER_POST = 200;

type MetaPlatform = "FB" | "IG";
const PROVIDER = { FB: "META_FACEBOOK", IG: "META_INSTAGRAM" } as const;

/** The accounts of each platform that a read covers one by one, because several are connected and none was chosen. */
export type Covered = Partial<Record<MetaPlatform, Account[]>>;

async function coveredAccounts(tenantId: string, conns: Connections): Promise<Covered> {
  const out: Covered = {};
  for (const p of ["FB", "IG"] as const) {
    if (!conns[PROVIDER[p]].connected) continue;
    const list = await severalAccounts(tenantId, PROVIDER[p]);
    if (list) out[p] = list;
  }
  return out;
}

/** The connections with the other platform (or the platforms named) switched off, so a loader reads only what is meant. */
function without(conns: Connections, off: readonly MetaPlatform[]): Connections {
  const gone = { connected: false };
  return { ...conns, META_FACEBOOK: off.includes("FB") ? gone : conns.META_FACEBOOK, META_INSTAGRAM: off.includes("IG") ? gone : conns.META_INSTAGRAM };
}
const only = (conns: Connections, p: MetaPlatform): Connections => without(conns, [p === "FB" ? "IG" : "FB"]);

/** The accounts note of the platforms read one account at a time is left out: all of theirs were read. */
const notCovered = (accounts: AccountsRead, covered: Covered): AccountsRead =>
  Object.fromEntries(Object.entries(accounts).filter(([p]) => !covered[p as MetaPlatform]));

/** How far one platform's (or one account's) posts were read. */
export interface CommentSource {
  platform: MetaPlatform;
  account?: string;
  coverage: NonNullable<NonNullable<PostsResult["coverage"]>[MetaPlatform]>;
}

export interface CommentsRead {
  items: CommentItem[];
  errors: { platform: MetaPlatform; account?: string; message: string }[];
  sources: CommentSource[];
  accounts: AccountsRead;
  covered: Covered;
  /** Accounts there was no time to read, or whose read broke. */
  notRead: { platform: MetaPlatform; account: string }[];
}

/**
 * The customers' comments on the latest posts of the connected Page and Instagram account, with what the automation did with each.
 * `allAccounts`: with several accounts and none chosen, every one of them is read.
 */
export async function readComments(tenantId: string, deadline: number, allAccounts = false): Promise<({ ok: true } & CommentsRead) | { ok: false; reason: Unreadable }> {
  const conns = await loadConnections(tenantId);
  if (!metaConnected(conns)) return { ok: false, reason: "not_connected" };
  const covered = allAccounts ? await coveredAccounts(tenantId, conns) : {};
  const several = Object.keys(covered) as MetaPlatform[];
  const rest = without(conns, several);
  // Comments are read until a little before the deadline: what was read by then is handed back and the rest is counted.
  const load = (c: Connections) => loadPosts(tenantId, c, COMMENT_POSTS, { deadline: deadline - 1_500, maxPerPost: COMMENTS_PER_POST });
  const [accounts, live, ...each] = await Promise.all([
    accountsRead(tenantId, conns),
    metaConnected(rest) ? withinDeadline(deadline, () => load(rest)) : null,
    ...several.map((p) => eachAccount(covered[p]!, PROVIDER[p], deadline, async () => load(only(await loadConnections(tenantId), p)))),
  ]);
  const parts = [...(live ? [{ live, account: undefined, platform: undefined }] : []), ...each.flatMap((list, i) => list.map((x) => ({ live: x.live, account: x.account, platform: several[i] })))];
  const failed = parts.filter((x) => !x.live.ok);
  if (failed.length === parts.length) return { ok: false, reason: (failed[0].live as { reason: Unreadable }).reason };

  const posts: MPost[] = [];
  const errors: CommentsRead["errors"] = [];
  const sources: CommentSource[] = [];
  const notRead: CommentsRead["notRead"] = [];
  for (const part of parts) {
    const name = part.account?.name;
    if (!part.live.ok) {
      for (const p of part.platform ? [part.platform] : (["FB", "IG"] as const).filter((x) => rest[PROVIDER[x]].connected)) notRead.push({ platform: p, account: name ?? rest[PROVIDER[p]].name ?? p });
      continue;
    }
    const { value } = part.live;
    posts.push(...(name ? value.posts.map((x) => ({ ...x, account: name })) : value.posts));
    errors.push(...value.errors.map((e) => ({ ...e, ...(name ? { account: name } : {}) })));
    for (const p of ["FB", "IG"] as const) {
      const coverage = value.coverage?.[p];
      if (coverage) sources.push({ platform: p, ...(name ? { account: name } : {}), coverage });
    }
  }
  const outcomes = await loadCommentOutcomes(
    tenantId,
    posts.flatMap((p) => p.comments.flatMap((c) => [c.id, ...c.replies.map((r) => r.id)])),
  );
  return { ok: true, items: commentItems(posts, outcomes), errors, sources, accounts: notCovered(accounts, covered), covered, notRead };
}

/**
 * ALL the comments of one post (read page by page up to `max`), shaped like the latest-posts read. The post is the connected account's own
 * (a link or an id); one that is not found there says so, it is never guessed. `more` is true when the post has more comments than were read.
 * `anyAccount`: with several accounts and none chosen, a post the account in use does not have is looked for on the others.
 */
export async function readPostComments(
  tenantId: string,
  deadline: number,
  platform: "FB" | "IG",
  ref: PostRef,
  max: number,
  anyAccount = false,
): Promise<{ ok: true; items: CommentItem[]; post: MPost; read: number; more: boolean; accounts: AccountsRead } | { ok: false; reason: Unreadable | "not_found" }> {
  const conns = await loadConnections(tenantId);
  const provider = PROVIDER[platform];
  if (!conns[provider].connected) return { ok: false, reason: "not_connected" };
  const read = async () => {
    const mine = await loadConnections(tenantId);
    return (platform === "IG" ? readInstagramPost(tenantId, ref, { self: { id: mine.META_INSTAGRAM.accountId, username: mine.META_INSTAGRAM.name }, max, deadline }) : readFacebookPost(tenantId, ref, { max, deadline })).catch((e: unknown) => {
      // Meta's own refusals are logged where they are met; this is our side breaking, which withinDeadline would hide. Only the kind of error.
      console.error("[post-comments]", platform, "read threw:", e instanceof Error ? e.name : "unknown");
      throw e;
    });
  };
  let [accounts, live] = await Promise.all([accountsRead(tenantId, conns), withinDeadline(deadline, read, { minMs: 3_000 })]);
  if (anyAccount && live.ok && !live.value.ok && live.value.reason === "not_found") {
    const all = (await severalAccounts(tenantId, provider)) ?? [];
    for (const account of all) {
      if (account.id === conns[provider].accountId) continue;
      const other = await withinDeadline(deadline, () => withAccounts({ [provider]: account.id }, read), { minMs: 3_000 });
      // An account that could not be asked may be the owner: then it is not "not found".
      if (!other.ok || other.value.ok || other.value.reason !== "not_found") live = other;
      if (other.ok && other.value.ok) accounts = { ...accounts, [platform]: { name: account.name, others: all.length - 1 } };
      if (!other.ok || other.value.ok) break;
    }
  }
  if (!live.ok) return { ok: false, reason: live.reason };
  if (!live.value.ok) return { ok: false, reason: live.value.reason === "not_found" ? "not_found" : live.value.reason };
  const { post, read: count, more } = live.value;
  const outcomes = await loadCommentOutcomes(
    tenantId,
    post.comments.flatMap((c) => [c.id, ...c.replies.map((r) => r.id)]),
  );
  return { ok: true, items: commentItems([post], outcomes), post, read: count, more, accounts };
}

/** One account's list of one platform (`account` only where several of the platform's accounts were read or named). */
export interface ChatSource {
  platform: "FB" | "IG";
  account?: Account;
  /** It has older chats than the ones read. */
  older: boolean;
  /** The newest chat a slow-down left unread (unix seconds). */
  unreadFrom?: number;
  /** A read further back: where it stopped. */
  end?: ChatPos;
}

export interface ConversationsRead {
  conversations: MConversation[];
  unreadable: number;
  errors: { platform: "FB" | "IG"; account?: string; message: string }[];
  /** Per buyer id: why the assistant left their last message for the person ("needs_you" or "unclear"). */
  flags: Record<string, string>;
  /** Buyers with an open order. */
  orderBuyers: Set<string>;
  /** The account each platform's conversations were read from, where the shop has more than one and not all were read. */
  accounts: AccountsRead;
  covered: Covered;
  sources: ChatSource[];
  /** Platforms that asked to slow down, so not everything asked for was read. */
  rateLimited: { platform: "FB" | "IG"; account?: string }[];
  /** Accounts there was no time to read, or whose read broke. */
  notRead: { platform: "FB" | "IG"; account: string }[];
  /** A read further back that ran out of time. */
  late?: boolean;
}

/** Read past the first page until `until` is satisfied (see loadConversations for where it stops anyway). */
export interface ReadFurther {
  until: (conversations: MConversation[]) => boolean;
  only?: "FB" | "IG";
}

/**
 * The latest direct-message threads of the connected accounts, with the assistant's flags and which buyers have an open order.
 * `allAccounts`: with several accounts and none chosen, every one of them is read.
 */
export async function readConversations(tenantId: string, deadline: number, further?: ReadFurther, allAccounts = false): Promise<({ ok: true } & ConversationsRead) | { ok: false; reason: Unreadable }> {
  const conns = await loadConnections(tenantId);
  if (!metaConnected(conns)) return { ok: false, reason: "not_connected" };
  const covered = allAccounts ? await coveredAccounts(tenantId, conns) : {};
  const several = (Object.keys(covered) as MetaPlatform[]).filter((p) => !further?.only || further.only === p);
  const rest = without(conns, Object.keys(covered) as MetaPlatform[]);
  const load = (c: Connections, p?: MetaPlatform) => loadConversations(tenantId, c, further && { ...further, ...(p ? { only: p } : {}), deadline: deadline - 1_500 });
  const [accounts, live, ...each] = await Promise.all([
    accountsRead(tenantId, conns),
    metaConnected(rest) ? withinDeadline(deadline, () => load(rest)) : null,
    ...several.map((p) => eachAccount(covered[p]!, PROVIDER[p], deadline, async () => load(only(await loadConnections(tenantId), p), p))),
  ]);
  const parts = [...(live ? [{ live, account: undefined as Account | undefined, platform: undefined as MetaPlatform | undefined }] : []), ...each.flatMap((list, i) => list.map((x) => ({ live: x.live, account: x.account as Account | undefined, platform: several[i] as MetaPlatform | undefined })))];
  const failed = parts.filter((x) => !x.live.ok);
  if (failed.length === parts.length && failed.length) return { ok: false, reason: (failed[0].live as { reason: Unreadable }).reason };

  const out: Omit<ConversationsRead, "flags" | "orderBuyers" | "accounts" | "covered"> = { conversations: [], unreadable: 0, errors: [], sources: [], rateLimited: [], notRead: [] };
  for (const part of parts) {
    const account = part.account;
    const name = account ? { account: account.name } : {};
    const platforms = part.platform ? [part.platform] : (["FB", "IG"] as const).filter((p) => rest[PROVIDER[p]].connected);
    if (!part.live.ok) {
      for (const p of platforms) out.notRead.push({ platform: p, account: account?.name ?? rest[PROVIDER[p]].name ?? p });
      continue;
    }
    const r = part.live.value;
    out.conversations.push(...(account ? r.conversations.map((c) => ({ ...c, account })) : r.conversations));
    out.unreadable += r.unreadable;
    out.errors.push(...r.errors.map((e) => ({ ...e, ...name })));
    out.rateLimited.push(...(r.rateLimited ?? []).map((platform) => ({ platform, ...name })));
    for (const p of platforms) out.sources.push({ platform: p, ...(account ? { account } : {}), older: r.next?.[p] !== undefined, unreadFrom: r.unreadFrom?.[p] });
  }
  if (several.length) out.conversations.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  return { ok: true, ...out, ...(await marksFor(tenantId, out.conversations)), accounts: notCovered(accounts, covered), covered };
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

/**
 * The chats after a place far down one platform's list (see loadOlderChats): what list_conversations reads for a next_page value.
 * `accountId`: the account that value belongs to, where several of the platform's accounts were read.
 */
export async function readOlderConversations(
  tenantId: string,
  platform: "FB" | "IG",
  from: ChatPos,
  batch: (found: MConversation[]) => number,
  deadline: number,
  accountId?: string,
): Promise<({ ok: true } & ConversationsRead) | { ok: false; reason: Unreadable | "no_account" }> {
  const provider = PROVIDER[platform];
  const list = accountId || !scopedAccount(provider) ? await loadAccountLists(tenantId).then((l) => l[provider], () => []) : [];
  if (accountId && !list.some((a) => a.id === accountId)) return { ok: false, reason: "no_account" };
  return withAccounts({ [provider]: accountId }, async () => {
    const conns = await loadConnections(tenantId);
    if (!conns[provider].connected) return { ok: false as const, reason: "not_connected" as const };
    const account = list.length > 1 ? list.find((a) => a.id === (accountId ?? conns[provider].accountId)) : undefined;
    const [accounts, r] = await Promise.all([accountId ? Promise.resolve<AccountsRead>({}) : accountsRead(tenantId, conns), loadOlderChats(tenantId, platform, from, { batch, deadline: deadline - 1_500 })]);
    const name = account ? { account: account.name } : {};
    const errors =
      r.stopped === "failed" || r.stopped === "expired" ? [{ platform, ...name, message: r.stopped === "expired" ? "token expired, reconnect" : "request failed" }] : [];
    const conversations = account ? r.conversations.map((c) => ({ ...c, account: { id: account.id, name: account.name } })) : r.conversations;
    return {
      ok: true as const,
      conversations,
      unreadable: r.unreadable,
      errors,
      ...(await marksFor(tenantId, r.conversations)),
      accounts,
      covered: {},
      sources: [{ platform, ...(account ? { account: { id: account.id, name: account.name } } : {}), older: r.more, end: r.end }],
      rateLimited: r.stopped === "slow" ? [{ platform, ...name }] : [],
      notRead: [],
      late: r.stopped === "time" || undefined,
    };
  });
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
  let owner: { platform: "FB" | "IG"; account?: { id: string; name: string } } | undefined;
  const live = await withinDeadline(deadline, async () => {
    let why: ChatMiss = "gone";
    for (const p of order) {
      if (!conns[PROVIDER[p]].connected) continue;
      const r = await findChat(tenantId, p, id);
      if (r.ok) {
        owner = { platform: p, account: r.account };
        return r.chat;
      }
      if (r.miss !== "gone") why = r.miss;
    }
    return why;
  });
  if (!live.ok) return { ok: false, reason: live.reason };
  if (typeof live.value === "string") return { ok: false, reason: live.value };
  let conversation = live.value;
  if (owner) {
    const provider = PROVIDER[owner.platform];
    const list = await loadAccountLists(tenantId).then((l) => l[provider], () => []);
    const account = owner.account ?? (list.length > 1 ? list.find((a) => a.id === conns[provider].accountId) : undefined);
    if (account) conversation = { ...conversation, account: { id: account.id, name: account.name } };
  }
  return { ok: true, conversation, ...(await marksFor(tenantId, [conversation])) };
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
  posts: Live<PostsResult>;
  /** Whose the numbers above are, where the platform has several accounts. */
  names: { instagram?: string; facebookPage?: string; youtubeChannel?: string };
  /** The other accounts, each read by itself (`allAccounts`, none chosen). */
  others: OtherAccount[];
}

export interface OtherAccount {
  platform: "FB" | "IG" | "YT";
  account: Account;
  numbers: Live<InsightsResult> | null;
  posts: Live<PostsResult> | null;
  youtube: Live<YouTubeBlock | null> | null;
}

/** The newest posts per platform that "most commented" is chosen from (their comment counts only, one call a platform). */
const INSIGHT_POSTS = 50;

const INSIGHT_PROVIDERS = [
  ["FB", "META_FACEBOOK", "facebookPage"],
  ["IG", "META_INSTAGRAM", "instagram"],
  ["YT", "YOUTUBE", "youtubeChannel"],
] as const;

async function otherAccounts(tenantId: string, conns: Connections, deadline: number, days: number, allAccounts: boolean): Promise<Pick<InsightsRead, "names" | "others">> {
  const names: InsightsRead["names"] = {};
  const others: OtherAccount[] = [];
  const lists = await loadAccountLists(tenantId).catch(() => null);
  await Promise.all(
    INSIGHT_PROVIDERS.map(async ([platform, provider, key]) => {
      const list = lists?.[provider] ?? [];
      if (!conns[provider].connected || list.length < 2) return;
      names[key] = conns[provider].name ?? list.find((a) => a.id === conns[provider].accountId)?.name;
      if (!allAccounts || scopedAccount(provider)) return;
      const rest = list.filter((a) => a.id !== conns[provider].accountId).map((a) => ({ id: a.id, name: a.name }));
      const read = await eachAccount(rest, provider, deadline, async () => {
        const mine = await loadConnections(tenantId);
        if (platform === "YT") return { numbers: null, posts: null, youtube: await withinDeadline(deadline, () => loadYouTube(tenantId, mine)) };
        const one = only(mine, platform);
        const [numbers, posts] = await Promise.all([
          withinDeadline(deadline, () => loadInsights(tenantId, one, Math.min(days, 90))),
          withinDeadline(deadline, () => loadPosts(tenantId, one, INSIGHT_POSTS, { threads: false })),
        ]);
        return { numbers, posts, youtube: null };
      });
      for (const { account, live } of read) {
        const missed: Live<never> | null = live.ok ? null : live;
        others.push({ platform, account, ...(live.ok ? live.value : { numbers: platform === "YT" ? null : missed, posts: platform === "YT" ? null : missed, youtube: platform === "YT" ? missed : null }) });
      }
    }),
  );
  return { names, others };
}

/** The numbers behind the Insights screen. The database parts are always there; the Meta and Google parts each may be missing. */
export async function readInsights(tenantId: string, deadline: number, days: number, allAccounts = false): Promise<InsightsRead> {
  const since = new Date(Date.now() - days * DAY);
  const conns = await loadConnections(tenantId);
  const inbound = { store: { tenantId }, direction: "INBOUND" as const, createdAt: { gt: since } };
  const [dms, comments, orders, waTaps7d, products, messages, recentOrders, account, youtube, posts, more] = await Promise.all([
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
    metaConnected(conns) ? withinDeadline(deadline, () => loadPosts(tenantId, conns, INSIGHT_POSTS, { threads: false })) : Promise.resolve<Live<PostsResult>>({ ok: true, value: { posts: [], errors: [] } }),
    otherAccounts(tenantId, conns, deadline, days, allAccounts),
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
    ...more,
  };
}
