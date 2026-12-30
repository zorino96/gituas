// Server-side loaders for the merchant app. Every function is tenant-scoped and
// reads live from the platforms — nothing here is cached, so what the merchant
// sees is what their customers see.

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { accountWhere, scopedAccount, withAccounts, type AccountChoice } from "@/lib/oauth/account-scope";
import { currentActor } from "@/lib/mcp/actor";
import { auth, ensureWorkspace } from "@/auth";
import { db } from "@/lib/db";
import { pickWorkspace } from "@/lib/workspace/pick";

import type { Role } from "@/lib/workspace/roles";
import { newestFirst, unexpired, usableOrRefreshable } from "@/lib/oauth/pick";
import { fetchChats, fetchCommentById, fetchComments, fetchConversationIndex, fetchConversations, fetchMedia, fetchThreadMessages, fetchUserInsights, type IgConversation } from "@/lib/publishers/instagram-engage";
import {
  fetchPageChats,
  fetchPageCommentById,
  fetchPageCommentThreads,
  fetchPageConversationIndex,
  fetchPageConversations,
  fetchPagePosts,
  fetchPageProfile,
  fetchPageStats,
  fetchPageThreadMessages,
  type FbConversation,
  type FbPageStats,
} from "@/lib/publishers/facebook-engage";
import { fetchChannelStats, fetchRecentVideos } from "@/lib/publishers/youtube-engage";
import { fromFb, fromIg } from "@/lib/merchant/normalize";
import { touchActive } from "@/lib/workspace/team-active";
import { youtubeBlock, type YouTubeBlock } from "@/lib/merchant/youtube-insights";
import type { ChatMiss, CommentMiss, MComment, MConversation, MMessage, MPost, Platform } from "@/lib/merchant/types";
import { byNewest, isAfter, posAfter, secOf, type ChatPos, type Placed } from "@/lib/merchant/chat-pages";
import { withinDeadline } from "@/lib/chat/tools/reads-shared";

export type Kind = "MERCHANT";

export interface Workspace {
  id: string;
  slug: string;
  name: string;
  whatsappNumber: string | null;
  kind: Kind;
  kindChosen: boolean;
  /** Where it was opened ("iraq" | "outside" | "unknown"; null = before this was recorded) and its own time zone: read them with src/lib/time-zone.ts. */
  region?: string | null;
  timeZone?: string | null;
  /** The signed-in person's role in this workspace. */
  role: Role;
}

const WORKSPACE_SELECT = { id: true, slug: true, name: true, whatsappNumber: true, kind: true, kindChosen: true, region: true, timeZone: true } as const;

/** Names the workspace a person with several is working in; checked against their memberships on every read. */
export const WS_COOKIE = "gm_ws";

async function membershipsOf(userId: string) {
  return db.membership.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { role: true, createdAt: true, tenant: { select: WORKSPACE_SELECT } },
  });
}

/** Every workspace the signed-in person belongs to, oldest membership first. */
export async function listWorkspaces(): Promise<Workspace[]> {
  const actor = currentActor();
  if (actor) return (await membershipsOf(actor.userId)).map((m) => ({ ...m.tenant, role: m.role }));
  const session = await auth();
  if (!session?.user?.id) return [];
  return (await membershipsOf(session.user.id)).map((m) => ({ ...m.tenant, role: m.role }));
}

/**
 * The signed-in workspace for a page. The layout redirects signed-out visitors too, but a page renders
 * alongside its layout, so it must not assume one: without this it throws before the redirect lands.
 */
export async function requireWorkspace(next?: string): Promise<Workspace> {
  const ws = await currentWorkspace();
  if (!ws) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  return ws;
}

export async function currentWorkspace(): Promise<Workspace | null> {
  // An MCP call acts as the token's person in the token's workspace; the role comes from Membership, the cookie is ignored.
  const actor = currentActor();
  if (actor) {
    const row = (await membershipsOf(actor.userId)).find((m) => m.tenant.id === actor.tenantId);
    return row ? { ...row.tenant, role: row.role } : null;
  }
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  let rows = await membershipsOf(userId);
  if (rows.length === 0) {
    // Every signed-in person gets a workspace, however they signed up.
    await ensureWorkspace(userId, session.user?.name);
    rows = await membershipsOf(userId);
  }
  const chosen = (await cookies()).get(WS_COOKIE)?.value;
  const picked = pickWorkspace(
    rows.map((m) => ({ id: m.tenant.id, kindChosen: m.tenant.kindChosen, joinedAt: m.createdAt })),
    chosen,
  );
  const row = rows.find((m) => m.tenant.id === picked?.id);
  if (row) touchActive(row.tenant.id, userId);
  return row ? { ...row.tenant, role: row.role } : null;
}

/** Remember which workspace to open. Call only from a server action or route handler. */
export async function rememberWorkspace(tenantId: string): Promise<void> {
  (await cookies()).set(WS_COOKIE, tenantId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

/**
 * Claim a still-unclaimed workspace as a shop — the first surface a new account opens
 * decides it. If another tab claimed first, this re-reads the tenant and returns it as it
 * now is; on any error the workspace is returned unchanged, still unclaimed. Already
 * claimed workspaces are returned as-is.
 */
export async function claimKind(ws: Workspace, kind: Kind): Promise<Workspace> {
  if (ws.kindChosen) return ws;
  try {
    const claimed = await db.$transaction(async (tx) => {
      const { count } = await tx.tenant.updateMany({
        where: { id: ws.id, kindChosen: false },
        data: { kind, kindChosen: true },
      });
      if (count === 0) return false;
      await tx.auditLog.create({
        data: { tenantId: ws.id, actor: "USER", action: "app.kind_set", reasoning: `Claimed the workspace as ${kind}.`, metadata: { kind } },
      });
      return true;
    });
    if (!claimed) {
      const found = await db.tenant.findUnique({ where: { id: ws.id }, select: WORKSPACE_SELECT });
      return found ? { ...found, role: ws.role } : ws;
    }
    return { ...ws, kind, kindChosen: true };
  } catch (e) {
    console.error("claimKind failed:", e instanceof Error ? e.message : "unknown error");
    return ws;
  }
}

export type Provider = "META_FACEBOOK" | "META_INSTAGRAM" | "TIKTOK" | "YOUTUBE";

export interface Connection {
  connected: boolean;
  name?: string;
  accountId?: string;
  avatarUrl?: string | null;
}

export type Connections = Record<Provider, Connection>;

/** One connected account, for lists (settings, the publish page's account choice, switchers). */
export interface AccountRef {
  id: string;
  name: string;
  avatarUrl: string | null;
}
export type AccountLists = Record<Provider, AccountRef[]>;

const LIVE_WHERE: Record<Provider, object> = {
  META_FACEBOOK: { NOT: { providerAccountId: { startsWith: "act_" } } },
  META_INSTAGRAM: {},
  TIKTOK: {},
  YOUTUBE: { NOT: { providerAccountId: "unknown" } },
};

/** Every usable account the workspace connected, per provider, oldest first (a stable order). */
export async function loadAccountLists(tenantId: string): Promise<AccountLists> {
  const rows = await db.oAuthCredential.findMany({
    where: { tenantId, provider: { in: ["META_FACEBOOK", "META_INSTAGRAM", "TIKTOK", "YOUTUBE"] } },
    orderBy: { createdAt: "asc" },
    select: { provider: true, providerAccountId: true, providerAccountName: true, avatarUrl: true, expiresAt: true, refreshTokenEncrypted: true },
  });
  const now = Date.now();
  const out: AccountLists = { META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] };
  for (const r of rows) {
    const p = r.provider as Provider;
    if (p === "META_FACEBOOK" && r.providerAccountId.startsWith("act_")) continue;
    if (p === "YOUTUBE" && r.providerAccountId === "unknown") continue;
    // Meta tokens cannot refresh: an expired one means reconnect. TikTok and YouTube refresh.
    const live = !r.expiresAt || r.expiresAt.getTime() > now || ((p === "TIKTOK" || p === "YOUTUBE") && !!r.refreshTokenEncrypted);
    if (!live) continue;
    if (out[p].some((a) => a.id === r.providerAccountId)) continue;
    out[p].push({ id: r.providerAccountId, name: r.providerAccountName ?? r.providerAccountId, avatarUrl: r.avatarUrl ?? null });
  }
  return out;
}

/**
 * The TikTok advertiser account(s) connected through the Marketing API (a workspace holds at most one: src/lib/oauth/account-limit.ts).
 * Kept apart from `Provider` on purpose: ads are not a publishing or reading target, so the pickers and switchers never see it.
 * The token never expires, so a row that exists is a live connection.
 */
export async function loadTikTokAds(tenantId: string): Promise<AccountRef[]> {
  const rows = await db.oAuthCredential.findMany({
    where: { tenantId, provider: "TIKTOK_ADS", NOT: { providerAccountId: "unknown" } },
    orderBy: { createdAt: "asc" },
    take: 5,
    select: { providerAccountId: true, providerAccountName: true, avatarUrl: true },
  });
  return rows.map((r) => ({ id: r.providerAccountId, name: r.providerAccountName ?? r.providerAccountId, avatarUrl: r.avatarUrl ?? null }));
}

export async function loadConnections(tenantId: string): Promise<Connections> {
  const pick = { providerAccountId: true, providerAccountName: true, avatarUrl: true } as const;
  const [fb, ig, tt, yt] = await Promise.all([
    db.oAuthCredential.findFirst({
      where: { tenantId, provider: "META_FACEBOOK", ...LIVE_WHERE.META_FACEBOOK, ...unexpired(), ...accountWhere("META_FACEBOOK") },
      orderBy: newestFirst,
      select: pick,
    }),
    db.oAuthCredential.findFirst({
      where: { tenantId, provider: "META_INSTAGRAM", ...unexpired(), ...accountWhere("META_INSTAGRAM") },
      orderBy: newestFirst,
      select: pick,
    }),
    db.oAuthCredential.findFirst({
      where: { tenantId, provider: "TIKTOK", ...usableOrRefreshable(), ...accountWhere("TIKTOK") },
      orderBy: newestFirst,
      select: pick,
    }),
    // YouTube access tokens last an hour; the refresh token keeps the connection alive. A row whose
    // channel could not be read at connect time ("unknown", e.g. a suspended YouTube) never works.
    db.oAuthCredential.findFirst({
      where: { tenantId, provider: "YOUTUBE", ...LIVE_WHERE.YOUTUBE, ...usableOrRefreshable(), ...accountWhere("YOUTUBE") },
      orderBy: newestFirst,
      select: pick,
    }),
  ]);
  const shape = (c: typeof fb): Connection =>
    c
      ? { connected: true, name: c.providerAccountName ?? undefined, accountId: c.providerAccountId, avatarUrl: c.avatarUrl }
      : { connected: false };
  return { META_FACEBOOK: shape(fb), META_INSTAGRAM: shape(ig), TIKTOK: shape(tt), YOUTUBE: shape(yt) };
}

/**
 * The accounts a page shows, from its address (?fb=…&ig=…&tt=…&yt=…): each one only when it is
 * really connected here, so a typed-in id can never reach another workspace's account.
 */
export async function accountChoiceFrom(
  tenantId: string,
  sp: { fb?: string; ig?: string; tt?: string; yt?: string },
): Promise<{ choice: AccountChoice; lists: AccountLists }> {
  const lists = await loadAccountLists(tenantId);
  const valid = (list: AccountRef[], id?: string) => (id && list.some((a) => a.id === id) ? id : undefined);
  return {
    lists,
    choice: {
      META_FACEBOOK: valid(lists.META_FACEBOOK, sp.fb),
      META_INSTAGRAM: valid(lists.META_INSTAGRAM, sp.ig),
      TIKTOK: valid(lists.TIKTOK, sp.tt),
      YOUTUBE: valid(lists.YOUTUBE, sp.yt),
    },
  };
}

/** How far one platform's posts and comments were read, so that nothing not read is ever taken for "none". */
export interface PostsCoverage {
  /** Posts read. */
  posts: number;
  /** When the oldest of them was published. */
  oldest?: string;
  /** Where the older posts start (see PostsOptions.after); absent when there are none. */
  next?: string;
  /** Posts that have comments which could not be read. */
  unread: number;
  /** Posts with more comments than were read. */
  cut: number;
  /** The platform asked to slow down. */
  slow?: boolean;
  /** There was no time left to read the rest. */
  late?: boolean;
  /** The platform's own line for the first failed read; never shown as it is (see problemKind). */
  reason?: string;
}

export interface PostsResult {
  posts: MPost[];
  /** One line per platform that failed to load; the rest still render. */
  errors: { platform: "FB" | "IG"; message: string }[];
  coverage?: Partial<Record<Platform, PostsCoverage>>;
}

export interface PostsOptions {
  /** When to stop reading comments; what is left is counted in the coverage. */
  deadline?: number;
  /** The most comments read from one post, page by page (without it: the platform's first page). */
  maxPerPost?: number;
  /** false: the posts and their comment counts only, no comment is read. */
  threads?: boolean;
  /** Older posts: only the platforms named, each from the `next` its coverage gave. */
  after?: Partial<Record<Platform, string>>;
}

/** Posts whose comments are read at the same time, per platform. */
const THREADS_AT_ONCE = 8;

type ThreadRead<C> = { ok: boolean; data?: C[]; error?: string; more?: boolean; rateLimited?: boolean };

/** The comments of the posts that have any, newest post first, until the deadline or a "slow down". */
async function readThreads<C>(
  items: { id: string; comments_count?: number }[],
  read: (postId: string) => Promise<ThreadRead<C>>,
  options: PostsOptions,
  cover: PostsCoverage,
): Promise<Record<string, C[]>> {
  const out: Record<string, C[]> = {};
  const withComments = options.threads === false ? [] : items.filter((p) => p.comments_count);
  for (let i = 0; i < withComments.length; i += THREADS_AT_ONCE) {
    cover.late ||= options.deadline !== undefined && Date.now() >= options.deadline;
    if (cover.slow || cover.late) {
      cover.unread += withComments.length - i;
      break;
    }
    await Promise.all(
      withComments.slice(i, i + THREADS_AT_ONCE).map(async (p) => {
        const held = options.deadline === undefined ? undefined : await withinDeadline(options.deadline, () => read(p.id), { minMs: 500, marginMs: 0 });
        const c = held === undefined ? await read(p.id) : held.ok ? held.value : undefined;
        if (!c) cover.late = true;
        if (c?.rateLimited) cover.slow = true;
        if (!c?.ok) {
          cover.unread++;
          cover.reason ??= c?.error;
          return;
        }
        out[p.id] = c.data ?? [];
        if (c.more) cover.cut++;
      }),
    );
  }
  return out;
}

const oldestOf = (times: (string | undefined)[]): string | undefined =>
  times.reduce<string | undefined>((low, t) => (t && (!low || Date.parse(t) < Date.parse(low)) ? t : low), undefined);

/** Recent posts from both platforms with their comment threads, newest first. */
export async function loadPosts(tenantId: string, conns: Connections, perPlatform = 8, options: PostsOptions = {}): Promise<PostsResult> {
  const errors: PostsResult["errors"] = [];
  const coverage: NonNullable<PostsResult["coverage"]> = {};
  const { after, maxPerPost: max, deadline } = options;
  const wanted = (p: Platform, connected: boolean) => connected && (!after || !!after[p]);

  const ig = async (): Promise<MPost[]> => {
    if (!wanted("IG", conns.META_INSTAGRAM.connected)) return [];
    const media = await fetchMedia(tenantId, perPlatform, after?.IG);
    if (!media.ok) {
      errors.push({ platform: "IG", message: media.error ?? "Instagram failed" });
      return [];
    }
    const items = media.data ?? [];
    const cover: PostsCoverage = { posts: items.length, oldest: oldestOf(items.map((m) => m.timestamp)), next: media.next, unread: 0, cut: 0 };
    coverage.IG = cover;
    const threads = await readThreads(items, (id) => fetchComments(tenantId, id, { max, deadline }), options, cover);
    return fromIg(items, threads, { id: conns.META_INSTAGRAM.accountId, username: conns.META_INSTAGRAM.name });
  };

  const fb = async (): Promise<MPost[]> => {
    if (!wanted("FB", conns.META_FACEBOOK.connected)) return [];
    const posts = await fetchPagePosts(tenantId, perPlatform, after?.FB);
    if (!posts.ok) {
      errors.push({ platform: "FB", message: posts.error ?? "Facebook failed" });
      return [];
    }
    const items = posts.data ?? [];
    const cover: PostsCoverage = { posts: items.length, oldest: oldestOf(items.map((p) => p.created_time)), next: posts.next, unread: 0, cut: 0 };
    coverage.FB = cover;
    const threads = await readThreads(items, (id) => fetchPageCommentThreads(tenantId, id, { max, deadline }), options, cover);
    return fromFb(items, threads, conns.META_FACEBOOK.accountId);
  };

  const [igPosts, fbPosts] = await Promise.all([ig(), fb()]);
  const posts = [...igPosts, ...fbPosts].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return { posts, errors, coverage };
}

// ---------- one comment by its id ----------

export type OneComment = { ok: true; comment: MComment; account?: { id: string; name: string } } | { ok: false; miss: CommentMiss };

/** A comment id goes into a Graph address: Meta's comment ids are letters, digits and underscores. */
const COMMENT_ID = /^[A-Za-z0-9_-]{1,120}$/;

/** One comment of the account in use, opened by its id, however old its post is. */
export async function loadComment(tenantId: string, platform: Platform, id: string): Promise<OneComment> {
  if (!COMMENT_ID.test(id)) return { ok: false, miss: "gone" };
  const conns = await loadConnections(tenantId);
  if (platform === "IG") {
    const r = await fetchCommentById(tenantId, id, conns.META_INSTAGRAM.name);
    if (!r.ok) return r;
    const post = fromIg([r.media], { [r.media.id]: [r.comment] }, { id: conns.META_INSTAGRAM.accountId, username: conns.META_INSTAGRAM.name })[0];
    return post.comments[0] ? { ok: true, comment: post.comments[0] } : { ok: false, miss: "gone" };
  }
  const r = await fetchPageCommentById(tenantId, id);
  if (!r.ok) return r;
  const postId = `${r.pageId}_${id.split("_")[0]}`;
  return { ok: true, comment: fromFb([{ id: postId }], { [postId]: [r.thread] }, r.pageId)[0].comments[0] };
}

/**
 * The same, and when no account was chosen and the one in use does not have it, the workspace's other accounts on that platform are
 * asked. `account` is then the one the comment belongs to: an answer goes out from that account and no other.
 */
export async function findCommentById(tenantId: string, platform: Platform, id: string): Promise<OneComment> {
  const first = await loadComment(tenantId, platform, id);
  const provider = platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK";
  if (first.ok || scopedAccount(provider) || !COMMENT_ID.test(id)) return first;
  const [conns, lists] = await Promise.all([loadConnections(tenantId), loadAccountLists(tenantId).catch(() => null)]);
  let why = first.miss;
  for (const account of lists?.[provider] ?? []) {
    if (account.id === conns[provider].accountId) continue;
    const other = await withAccounts({ [provider]: account.id }, () => loadComment(tenantId, platform, id));
    if (other.ok) return { ...other, account: { id: account.id, name: account.name } };
    if (other.miss === "slow") return other;
    if (why === "gone") why = other.miss;
  }
  return { ok: false, miss: why };
}

export interface ConversationsResult {
  conversations: MConversation[];
  /** Threads the platform listed but would not return messages for — usually old ones. */
  unreadable: number;
  errors: { platform: "FB" | "IG"; message: string }[];
  /** Per platform: where its next page starts ("" = the first page again). A platform not named has no further page to read. */
  next?: Partial<Record<Platform, string>>;
  /** Platforms that asked to slow down: what they did give is in `conversations`, and `next` asks for the same page again. */
  rateLimited?: Platform[];
  /** Per such platform: the time (unix seconds) of the newest chat the slow-down left unread. */
  unreadFrom?: Partial<Record<Platform, number>>;
}

export interface ConversationPages {
  /** A later page: only the platforms named are read, each from its cursor. Without it: the first page of every connected one. */
  after?: Partial<Record<Platform, string>>;
  /** Read on, page by page, until this says there is enough (or the end, 100 chats, a refusal, or the deadline is near). */
  until?: (conversations: MConversation[]) => boolean;
  /** With `until`: the one platform to read on. */
  only?: Platform;
  deadline?: number;
}

/** Chats on one page of one platform, and the most chats one `until` read goes through. */
const CHAT_PAGE = 20;
const CHATS_MAX = 100;

/**
 * Meta lists a buyer's voice note with no text; the words Gituas heard (stored on the same message
 * id, see src/lib/shop/voice-note.ts) are shown instead, marked with a microphone.
 */
async function fillVoiceNotes(tenantId: string, conversations: Pick<MConversation, "messages">[]): Promise<void> {
  const blank = conversations.flatMap((c) => c.messages.filter((m) => !m.fromUs && !m.text && m.id));
  if (!blank.length) return;
  const rows = await db.conversationMessage.findMany({
    where: { store: { tenantId }, externalMessageId: { in: blank.map((m) => m.id) }, content: { startsWith: "[audio] " } },
    select: { externalMessageId: true, content: true },
  });
  const heard = new Map(rows.map((r) => [r.externalMessageId, (r.content ?? "").slice("[audio] ".length)]));
  for (const m of blank) {
    const words = heard.get(m.id);
    if (words) m.text = `🎤 ${words}`;
  }
}

type ConversationsPage = Required<ConversationsResult>;

function toChat(platform: Platform, c: IgConversation | FbConversation): MConversation {
  return {
    platform,
    id: c.id,
    participantId: c.participantId,
    participantName: c.participantName,
    withinWindow: c.withinWindow,
    updatedAt: c.updatedTime,
    olderExist: c.olderExist,
    messages: c.messages.map((m) => ({ id: m.id, text: m.text ?? "", fromUs: "fromPage" in m ? m.fromPage : m.fromBusiness, createdAt: m.createdTime })),
  };
}

async function conversationPage(tenantId: string, conns: Connections, after?: ConversationPages["after"], limit = CHAT_PAGE): Promise<ConversationsPage> {
  const errors: ConversationsResult["errors"] = [];
  const wanted = (p: Platform, connected: boolean) => connected && (!after || after[p] !== undefined);
  const [ig, fb] = await Promise.all([
    wanted("IG", conns.META_INSTAGRAM.connected) ? fetchConversations(tenantId, limit, after?.IG || undefined) : Promise.resolve(null),
    wanted("FB", conns.META_FACEBOOK.connected) ? fetchPageConversations(tenantId, limit, after?.FB || undefined) : Promise.resolve(null),
  ]);
  const next: ConversationsPage["next"] = {};
  const rateLimited: Platform[] = [];
  for (const [platform, r] of [["IG", ig], ["FB", fb]] as const) {
    if (!r) continue;
    if (r.rateLimited) rateLimited.push(platform);
    // A later page that failed, or any page refused for going too fast, can be asked for again.
    const cursor = r.ok ? r.next : r.rateLimited ? (after?.[platform] ?? "") : after?.[platform];
    if (cursor !== undefined) next[platform] = cursor;
  }
  const out: MConversation[] = [];
  if (ig && !ig.ok) errors.push({ platform: "IG", message: ig.error ?? "Instagram failed" });
  out.push(...(ig?.data ?? []).map((c) => toChat("IG", c)));
  if (fb && !fb.ok) errors.push({ platform: "FB", message: fb.error ?? "Facebook failed" });
  out.push(...(fb?.data ?? []).map((c) => toChat("FB", c)));
  out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  await fillVoiceNotes(tenantId, out);
  const shows = (c: MConversation) => c.messages.length > 0 || !!c.participantId;
  const readable = out.filter(shows);
  // A thread left unread because of a rate limit comes again with its page: it is not one the platform will not show.
  const unreadable = out.filter((c) => !shows(c) && !rateLimited.includes(c.platform)).length;
  const unreadFrom: ConversationsPage["unreadFrom"] = {};
  for (const c of out) {
    if (!shows(c) && rateLimited.includes(c.platform)) unreadFrom[c.platform] = Math.max(unreadFrom[c.platform] ?? 0, secOf(c.updatedAt));
  }
  return { conversations: readable, unreadable, errors, next, rateLimited, unreadFrom };
}

/**
 * The connected accounts' direct-message threads, newest first: one page (20 a platform), or with `until` as many as it takes.
 * A later page is only ever read with the account that gave its cursor (the caller runs inside the same account choice).
 */
export async function loadConversations(tenantId: string, conns: Connections, pages: ConversationPages = {}): Promise<ConversationsResult> {
  const all = await conversationPage(tenantId, conns, pages.after);
  const { until } = pages;
  if (!until) return all;
  const deadline = pages.deadline ?? Date.now() + 20_000;
  // Counted too: a platform that keeps giving empty or repeated pages must not be asked until the deadline.
  for (let round = 0; round < 10 && !all.rateLimited.length && !until(all.conversations); round++) {
    const after = Object.fromEntries(Object.entries(all.next).filter(([p]) => !pages.only || p === pages.only)) as NonNullable<ConversationPages["after"]>;
    const asked = Object.keys(after) as Platform[];
    const limit = Math.min(CHAT_PAGE, Math.floor((CHATS_MAX - all.conversations.length - all.unreadable) / (asked.length || 1)));
    if (!asked.length || limit < 1) break;
    // Each further page is held to the deadline on its own, so a slow one never costs the chats already read.
    const more = await withinDeadline(deadline, () => conversationPage(tenantId, conns, after, limit), { minMs: 3_000 });
    if (!more.ok) break;
    const page = more.value;
    const have = new Set(all.conversations.map((c) => `${c.platform}:${c.id}`));
    all.conversations.push(...page.conversations.filter((c) => !have.has(`${c.platform}:${c.id}`)));
    all.unreadable += page.unreadable;
    all.errors.push(...page.errors);
    all.rateLimited.push(...page.rateLimited);
    for (const [p, sec] of Object.entries(page.unreadFrom) as [Platform, number][]) all.unreadFrom[p] = Math.max(all.unreadFrom[p] ?? 0, sec);
    for (const p of asked) {
      if (page.next[p] === undefined) delete all.next[p];
      else all.next[p] = page.next[p];
    }
    if (page.errors.length) break;
  }
  all.conversations.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  return all;
}

// ---------- one chat by its id, and chats far down the list ----------

/**
 * The characters Meta's ids are made of (old Messenger ids have dots and colons): anything else never goes into a Graph address.
 * A letter or digit is required: an id of dots alone would climb out of the address.
 */
const CHAT_ID = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_=.:$+-]{1,500}$/;

const openChats = (tenantId: string, platform: Platform, refs: { id: string; updatedTime?: string }[], limit: number, deadline?: number): Promise<{ data?: ({ chat: IgConversation | FbConversation } | { miss: ChatMiss | "late" })[] }> =>
  platform === "IG" ? fetchChats(tenantId, refs, limit, deadline) : fetchPageChats(tenantId, refs, limit, deadline);

export type OneChat = { ok: true; chat: MConversation; account?: { id: string; name: string } } | { ok: false; miss: ChatMiss };

/** One chat of the account in use, opened by its id: no listing first. Another account's id is refused by Meta, because of the token. */
export async function loadChat(tenantId: string, platform: Platform, id: string): Promise<OneChat> {
  if (!CHAT_ID.test(id)) return { ok: false, miss: "gone" };
  // Messenger gives 30 in one call; Instagram gives an app the newest 20 at most.
  const r = await openChats(tenantId, platform, [{ id }], platform === "FB" ? 30 : 20);
  const one = r.data?.[0];
  if (!one) return { ok: false, miss: "failed" };
  if ("miss" in one) return { ok: false, miss: one.miss === "late" ? "failed" : one.miss };
  const chat = toChat(platform, one.chat);
  await fillVoiceNotes(tenantId, [chat]);
  return { ok: true, chat };
}

/**
 * The same, and when the account in use does not know the id the workspace's other accounts on that platform are asked.
 * `account` is then the one the chat belongs to: a message to it goes out from that account and no other.
 */
export async function findChat(tenantId: string, platform: Platform, id: string): Promise<OneChat> {
  const first = await loadChat(tenantId, platform, id);
  if (first.ok || first.miss !== "gone" || !CHAT_ID.test(id)) return first;
  const provider = platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK";
  const [conns, lists] = await Promise.all([loadConnections(tenantId), loadAccountLists(tenantId).catch(() => null)]);
  for (const account of lists?.[provider] ?? []) {
    if (account.id === conns[provider].accountId) continue;
    const other = await withAccounts({ [provider]: account.id }, () => loadChat(tenantId, platform, id));
    if (other.ok) return { ...other, account: { id: account.id, name: account.name } };
    if (other.miss === "slow") return other;
  }
  return first;
}

// Where pages of a list were found before, per account (this process only): a shortcut to a place far down, checked before it is trusted.
const places = new Map<string, Map<string, number>>();

function remember(account: string, cursor: string, sec: number): void {
  const known = places.get(account) ?? new Map<string, number>();
  places.set(account, known.set(cursor, sec));
  if (known.size > 300) known.delete(known.keys().next().value!);
  if (places.size > 500) places.delete(places.keys().next().value!);
}

/** The remembered page that starts closest above the place. */
function placeAbove(account: string, sec: number): string | undefined {
  let best: [string, number] | undefined;
  for (const entry of places.get(account) ?? []) if (entry[1] > sec && (!best || entry[1] < best[1])) best = entry;
  return best?.[0];
}

export interface OlderChats {
  conversations: MConversation[];
  unreadable: number;
  /** Where the reading stopped: the next one starts after it, and nothing before it is left out. */
  end: ChatPos;
  more: boolean;
  /** Why it stopped before it had enough. */
  stopped?: "slow" | "expired" | "time" | "failed";
}

/**
 * The chats after a place in the list of the account in use: the list alone is walked there (50 a call), and messages are read only
 * for the chats handed back. `batch` says how many more to read (0 = enough); one read goes through at most 100 chats.
 */
export async function loadOlderChats(
  tenantId: string,
  platform: Platform,
  from: ChatPos,
  o: { batch: (found: MConversation[]) => number; deadline: number },
): Promise<OlderChats> {
  const conns = await loadConnections(tenantId);
  const account = `${platform}:${conns[platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK"].accountId}`;
  const found: MConversation[] = [];
  const rows: Placed[] = [];
  const listed = new Set<string>();
  let cursor = placeAbove(account, from.sec);
  let shortcut = cursor !== undefined;
  let lowest = Infinity;
  let ended = false;
  let read = 0;
  let unreadable = 0;
  let end = from;
  let stopped: OlderChats["stopped"];

  const listOn = async (): Promise<boolean> => {
    const r = await withinDeadline(o.deadline, () => (platform === "IG" ? fetchConversationIndex : fetchPageConversationIndex)(tenantId, cursor), { minMs: 1_500 });
    if (!r.ok) {
      stopped = "time";
      return false;
    }
    const page = r.value;
    const data = page.data ?? [];
    // A remembered page that does not start above the place (or no longer answers) could leave chats out: from the top then.
    if (shortcut && !page.rateLimited && !(data.length && secOf(data[0].updatedTime) > from.sec)) {
      cursor = undefined;
      shortcut = false;
      return true;
    }
    if (!page.ok) {
      stopped = page.rateLimited ? "slow" : "failed";
      return false;
    }
    shortcut = false;
    if (cursor !== undefined && data.length) remember(account, cursor, secOf(data[0].updatedTime));
    for (const c of data) {
      const row = { id: c.id, updatedAt: c.updatedTime };
      // A chat with no time says nothing about how far down the list is.
      lowest = Math.min(lowest, secOf(c.updatedTime) || lowest);
      if (!listed.has(c.id) && isAfter(from, row)) rows.push(row);
      listed.add(c.id);
    }
    if (!page.next || page.next === cursor) ended = true;
    else cursor = page.next;
    return true;
  };

  while (!stopped && read < CHATS_MAX) {
    const size = Math.min(CHAT_PAGE, CHATS_MAX - read, o.batch(found));
    if (size < 1) break;
    // Only chats newer than the oldest one listed are in their final order: more of its second may still come.
    let ready: Placed[] = [];
    for (;;) {
      rows.sort(byNewest);
      ready = ended ? rows : rows.filter((c) => secOf(c.updatedAt) > lowest);
      if (ended || ready.length - read >= size || !(await listOn())) break;
    }
    const batch = ready.slice(read, read + size);
    if (!batch.length) break;
    const refs = batch.map((c) => ({ id: c.id, updatedTime: c.updatedAt }));
    const r = await withinDeadline(o.deadline, () => openChats(tenantId, platform, refs, 8, o.deadline - 500), { minMs: 1_500, marginMs: 0 });
    if (!r.ok || !r.value.data) {
      stopped = r.ok ? "failed" : "time";
      break;
    }
    for (const [i, one] of r.value.data.entries()) {
      // A thread that did not answer starts the next read, so it is tried once more; met first, it is passed over (no endless repeat).
      if ("miss" in one && (one.miss === "slow" || one.miss === "expired" || one.miss === "late" || (one.miss === "failed" && read > 0))) {
        stopped = one.miss === "late" ? "time" : one.miss;
        break;
      }
      const chat = "chat" in one ? toChat(platform, one.chat) : undefined;
      if (chat && (chat.messages.length || chat.participantId)) found.push(chat);
      else unreadable++;
      read++;
      end = posAfter(batch[i]);
    }
  }
  await fillVoiceNotes(tenantId, found);
  return { conversations: found, unreadable, end, more: !ended || rows.length > read, stopped };
}

export type OlderMessages = { ok: true; messages: MMessage[]; next?: string } | { ok: false; error: string; rateLimited: boolean };

/** The older messages of one thread of the account in use, oldest first (Instagram: its 20 newest, then nothing more). */
export async function loadOlderMessages(tenantId: string, platform: Platform, conversationId: string, after?: string): Promise<OlderMessages> {
  const r = platform === "IG" ? await fetchThreadMessages(tenantId, conversationId) : await fetchPageThreadMessages(tenantId, conversationId, after);
  if (!r.ok) return { ok: false, error: r.error ?? "failed", rateLimited: !!r.rateLimited };
  const messages = (r.data ?? []).map((m) => ({ id: m.id, text: m.text ?? "", fromUs: "fromPage" in m ? m.fromPage : m.fromBusiness, createdAt: m.createdTime }));
  await fillVoiceNotes(tenantId, [{ messages }]);
  return { ok: true, messages, next: r.next };
}

export interface InsightsResult {
  fbFollowers?: number;
  fbMetrics: { name: string; value: number }[];
  igMetrics: { name: string; value: number }[];
  /** Facebook Page statistics: set only when they were asked for (pageDays) and a Page is connected. */
  fbPage?: FbPageStats;
  waTaps7d: number;
  notes: string[];
}

/**
 * `pageDays`: also read the Facebook Page statistics, each summed over that many days (needs read_insights, which
 * only some Pages hold: the others get fbPage "coming_soon" and no Graph call). Left out, the Page statistics are not read.
 */
export async function loadInsights(tenantId: string, conns: Connections, pageDays?: number): Promise<InsightsResult> {
  const notes: string[] = [];
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [profile, igMetrics, waTaps7d, fbPage] = await Promise.all([
    conns.META_FACEBOOK.connected ? fetchPageProfile(tenantId) : Promise.resolve(null),
    conns.META_INSTAGRAM.connected ? fetchUserInsights(tenantId) : Promise.resolve(null),
    db.auditLog.count({ where: { tenantId, action: "wa.tap", createdAt: { gte: since } } }),
    conns.META_FACEBOOK.connected && pageDays ? fetchPageStats(tenantId, pageDays) : Promise.resolve(undefined),
  ]);
  if (profile && !profile.ok) notes.push(`FB: ${profile.error}`);
  if (igMetrics && !igMetrics.ok) notes.push(`IG: ${igMetrics.error}`);
  if (fbPage?.status === "error") notes.push(`FB insights: ${fbPage.error ?? "failed"}`);
  return {
    fbFollowers: profile?.ok ? profile.data?.followers : undefined,
    fbMetrics: fbPage?.status === "ok" ? fbPage.metrics : [],
    igMetrics: igMetrics?.ok ? (igMetrics.data ?? []) : [],
    fbPage,
    waTaps7d,
    notes,
  };
}

/**
 * The YouTube block for the insights page: channel counters and the most-viewed recent uploads.
 * Null when YouTube is not connected; a Google failure becomes an error the page shows, never a throw.
 */
export async function loadYouTube(tenantId: string, conns: Connections): Promise<YouTubeBlock | null> {
  if (!conns.YOUTUBE.connected) return null;
  const failed = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "YouTube failed" });
  const [stats, recent] = await Promise.all([
    fetchChannelStats(tenantId).catch(failed),
    fetchRecentVideos(tenantId, 10).catch(failed),
  ]);
  // The screen only says "didn't load"; the reason (Google's own message, never a token) goes to the log.
  if (!stats.ok || !recent.ok) console.error("[youtube insights]", stats.ok ? "" : stats.error, "|", recent.ok ? "" : recent.error);
  return youtubeBlock(stats, recent);
}
