// Server-side loaders for the merchant app. Every function is tenant-scoped and
// reads live from the platforms — nothing here is cached, so what the merchant
// sees is what their customers see.

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { accountWhere, type AccountChoice } from "@/lib/oauth/account-scope";
import { currentActor } from "@/lib/mcp/actor";
import { auth, ensureWorkspace } from "@/auth";
import { db } from "@/lib/db";
import { pickWorkspace } from "@/lib/workspace/pick";

import type { Role } from "@/lib/workspace/roles";
import { newestFirst, unexpired, usableOrRefreshable } from "@/lib/oauth/pick";
import { fetchComments, fetchConversations, fetchMedia, fetchThreadMessages, fetchUserInsights } from "@/lib/publishers/instagram-engage";
import {
  fetchPageCommentThreads,
  fetchPageConversations,
  fetchPagePosts,
  fetchPageProfile,
  fetchPageStats,
  fetchPageThreadMessages,
  type FbPageStats,
} from "@/lib/publishers/facebook-engage";
import { fetchChannelStats, fetchRecentVideos } from "@/lib/publishers/youtube-engage";
import { fromFb, fromIg } from "@/lib/merchant/normalize";
import { touchActive } from "@/lib/workspace/team-active";
import { youtubeBlock, type YouTubeBlock } from "@/lib/merchant/youtube-insights";
import type { MConversation, MMessage, MPost, Platform } from "@/lib/merchant/types";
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

export interface PostsResult {
  posts: MPost[];
  /** One line per platform that failed to load; the rest still render. */
  errors: { platform: "FB" | "IG"; message: string }[];
}

/** Recent posts from both platforms with their comment threads, newest first. */
export async function loadPosts(tenantId: string, conns: Connections, perPlatform = 8): Promise<PostsResult> {
  const errors: PostsResult["errors"] = [];

  const ig = async (): Promise<MPost[]> => {
    if (!conns.META_INSTAGRAM.connected) return [];
    const media = await fetchMedia(tenantId, perPlatform);
    if (!media.ok) {
      errors.push({ platform: "IG", message: media.error ?? "Instagram failed" });
      return [];
    }
    const items = media.data ?? [];
    const threads = await Promise.all(
      items.map(async (m) => {
        if (!m.comments_count) return [m.id, []] as const;
        const c = await fetchComments(tenantId, m.id);
        return [m.id, c.ok ? (c.data ?? []) : []] as const;
      }),
    );
    return fromIg(items, Object.fromEntries(threads), { id: conns.META_INSTAGRAM.accountId, username: conns.META_INSTAGRAM.name });
  };

  const fb = async (): Promise<MPost[]> => {
    if (!conns.META_FACEBOOK.connected) return [];
    const posts = await fetchPagePosts(tenantId, perPlatform);
    if (!posts.ok) {
      errors.push({ platform: "FB", message: posts.error ?? "Facebook failed" });
      return [];
    }
    const items = posts.data ?? [];
    const threads = await Promise.all(
      items.map(async (p) => {
        if (!p.comments_count) return [p.id, []] as const;
        const c = await fetchPageCommentThreads(tenantId, p.id);
        return [p.id, c.ok ? (c.data ?? []) : []] as const;
      }),
    );
    return fromFb(items, Object.fromEntries(threads), conns.META_FACEBOOK.accountId);
  };

  const [igPosts, fbPosts] = await Promise.all([ig(), fb()]);
  const posts = [...igPosts, ...fbPosts].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return { posts, errors };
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
  for (const c of ig?.data ?? []) {
    out.push({
      platform: "IG",
      id: c.id,
      participantId: c.participantId,
      participantName: c.participantName,
      withinWindow: c.withinWindow,
      updatedAt: c.updatedTime,
      messages: c.messages.map((m) => ({ id: m.id, text: m.text ?? "", fromUs: m.fromBusiness, createdAt: m.createdTime })),
    });
  }
  if (fb && !fb.ok) errors.push({ platform: "FB", message: fb.error ?? "Facebook failed" });
  for (const c of fb?.data ?? []) {
    out.push({
      platform: "FB",
      id: c.id,
      participantId: c.participantId,
      participantName: c.participantName,
      withinWindow: c.withinWindow,
      updatedAt: c.updatedTime,
      messages: c.messages.map((m) => ({ id: m.id, text: m.text ?? "", fromUs: m.fromPage, createdAt: m.createdTime })),
    });
  }
  out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  await fillVoiceNotes(tenantId, out);
  const shows = (c: MConversation) => c.messages.length > 0 || !!c.participantId;
  const readable = out.filter(shows);
  // A thread left unread because of a rate limit comes again with its page: it is not one the platform will not show.
  const unreadable = out.filter((c) => !shows(c) && !rateLimited.includes(c.platform)).length;
  return { conversations: readable, unreadable, errors, next, rateLimited };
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
    for (const p of asked) {
      if (page.next[p] === undefined) delete all.next[p];
      else all.next[p] = page.next[p];
    }
    if (page.errors.length) break;
  }
  all.conversations.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  return all;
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
