// ---------------------------------------------------------------------------
//  Facebook Page engagement (Facebook Login for Business)
// ---------------------------------------------------------------------------
//
//  Comments, Messenger conversations and Page insights on top of the same
//  non-expiring Page token the publisher uses. Scopes (Advanced Access via
//  App Review — Phase 2A):
//    pages_read_engagement / pages_manage_engagement → read/reply/hide comments
//    pages_messaging                                 → read/send Messenger msgs
//    read_insights                                   → Page insights
//
//  Messenger policy (enforced by Meta): free-form replies only inside the 24h
//  window since the user's last message; recipients are PSIDs (you only get a
//  PSID after the user messages the Page first). Mirrors instagram-engage.ts.

import { FB_V, loadFbCred, type FbCred } from "./facebook";
import { cleanQuickReplies, type QuickReplyInput } from "@/lib/shop/quick-replies";
import { buildPrivateReply, type PrivateReplyInput } from "./private-reply";
import { dmMediaBody, isWindowError, type DmMediaKind } from "./dm-media";
import { chatMiss, commentMiss, inTurn, isRateLimit, MESSAGE_CALL_MS, nextCursor, type ChatMiss, type CommentMiss } from "@/lib/merchant/types";
import { markQuery, olderMark, restOfList, type GraphList } from "@/lib/merchant/graph-pages";
import type { ChatRef } from "./instagram-engage";

export interface FbResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

function fail(prefix: string, status: number, body: unknown): FbResult<never> {
  const detail = (body as { error?: unknown })?.error ?? body;
  return { ok: false, error: `${prefix} ${status}: ${JSON.stringify(detail).slice(0, 250)}` };
}

async function withCred<T>(
  tenantId: string,
  fn: (cred: FbCred) => Promise<FbResult<T>>,
): Promise<FbResult<T>> {
  const cred = await loadFbCred(tenantId);
  if (!cred) return { ok: false, error: "Facebook Page not connected (or token expired — reconnect)" };
  try {
    return await fn(cred);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Facebook request failed" };
  }
}

const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

// ---------- posts ----------------------------------------------------------

export interface FbPost {
  id: string;
  message?: string;
  permalink_url?: string;
  created_time?: string;
  comments_count?: number;
  likes_count?: number;
  /** The post's image, when it has one. */
  full_picture?: string;
}

/** Recent posts on the Page, with their engagement counts. This is the content
 *  pages_read_engagement is defined by — "content posted by the Page" — so the
 *  full list is returned and rendered, not just the posts that drew comments. `after` (a `next` given before) reads the older ones. */
export async function fetchPagePosts(tenantId: string, limit = 6, after?: string): Promise<FbResult<FbPost[]> & { next?: string }> {
  return withCred<FbPost[]>(tenantId, async (cred) => {
    const fields = [
      "id",
      "message",
      "permalink_url",
      "created_time",
      "full_picture",
      "comments.summary(true).limit(0)",
      "likes.summary(true).limit(0)",
    ].join(",");
    const mark = markQuery(after);
    const r = await fetch(
      `${FB_V}/${cred.pageId}/feed?fields=${fields}&limit=${limit}${mark ? `&${mark}` : ""}&access_token=${encodeURIComponent(cred.token)}`,
    );
    const j = await r.json();
    if (!r.ok) return fail("FB posts", r.status, j);
    const total = (v: unknown) => (v as { summary?: { total_count?: number } })?.summary?.total_count;
    const posts = ((j?.data ?? []) as Array<Record<string, unknown>>).map((p) => ({
      id: String(p.id),
      message: p.message as string | undefined,
      permalink_url: p.permalink_url as string | undefined,
      created_time: p.created_time as string | undefined,
      full_picture: p.full_picture as string | undefined,
      comments_count: total(p.comments),
      likes_count: total(p.likes),
    }));
    // A Page feed names a next page even after its last post: a page less than half full is taken for the end.
    const next = posts.length * 2 >= limit ? olderMark(j) : undefined;
    return { ok: true, data: posts, ...(next ? { next } : {}) };
  });
}

// ---------- comments -------------------------------------------------------

export interface FbComment {
  id: string;
  message?: string;
  username?: string;
  timestamp?: string;
}

export async function fetchPageComments(tenantId: string, postId: string): Promise<FbResult<FbComment[]>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(
      `${FB_V}/${postId}/comments?fields=id,message,from{name},created_time&filter=stream&access_token=${encodeURIComponent(cred.token)}`,
    );
    const j = await r.json();
    if (!r.ok) return fail("FB comments", r.status, j);
    const rows = ((j?.data ?? []) as Array<{ id: string; message?: string; from?: { name?: string }; created_time?: string }>)
      .map((c) => ({ id: c.id, message: c.message, username: c.from?.name, timestamp: c.created_time }));
    return { ok: true, data: rows };
  });
}

export interface FbCommentThread {
  id: string;
  message?: string;
  username?: string;
  authorId?: string;
  timestamp?: string;
  hidden: boolean;
  replies: { id: string; message?: string; authorId?: string; authorName?: string; created_time?: string; hidden?: boolean }[];
}

const THREAD_FIELDS = "id,message,from{id,name},created_time,is_hidden,comments.limit(25){id,message,from{id,name},created_time,is_hidden}";
type From = { id?: string; name?: string };
type RawReply = { id: string; message?: string; from?: From; created_time?: string; is_hidden?: boolean };
type RawThread = RawReply & { comments?: GraphList<RawReply> };
/** The most replies of one comment that are followed past Facebook's first page of them. */
const REPLIES_MAX = 100;

const commentThread = (c: RawThread, replies: RawReply[]): FbCommentThread => ({
  id: c.id,
  message: c.message,
  username: c.from?.name,
  authorId: c.from?.id,
  timestamp: c.created_time,
  hidden: !!c.is_hidden,
  replies: replies.map((r) => ({
    id: r.id, message: r.message, authorId: r.from?.id, authorName: r.from?.name, created_time: r.created_time, ...(r.is_hidden ? { hidden: true } : {}),
  })),
});

/** A comments read that also says when rows exist that it does not hold, and when Facebook asked to slow down. */
export type FbThreadsResult = FbResult<FbCommentThread[]> & { more?: boolean; rateLimited?: boolean };

/**
 * Top-level comments with their replies nested and the hidden flag — what the
 * merchant app needs to tell answered from unanswered. Kept separate from
 * fetchPageComments, whose flat `filter=stream` listing the dashboard relies on.
 * With `max`, Facebook's next pages (of comments, and of the replies under one)
 * are followed up to that many comments or the deadline.
 */
export async function fetchPageCommentThreads(tenantId: string, postId: string, opts: { max?: number; deadline?: number } = {}): Promise<FbThreadsResult> {
  return withCred<FbCommentThread[]>(tenantId, async (cred) => {
    const r = await fetch(
      `${FB_V}/${postId}/comments?fields=${THREAD_FIELDS}&filter=toplevel&order=reverse_chronological&limit=50&access_token=${encodeURIComponent(cred.token)}`,
    );
    const j = await r.json();
    if (!r.ok) return { ...fail("FB comments", r.status, j), ...(isRateLimit(r.status, j) ? { rateLimited: true } : {}) };
    const list = opts.max ? await restOfList<RawThread>(j, FB_V, opts.max, opts.deadline) : { rows: (j?.data ?? []) as RawThread[], more: !!j?.paging?.next, rateLimited: false };
    let { rateLimited } = list;
    const rows: FbCommentThread[] = [];
    for (const c of list.rows) {
      let replies = c.comments?.data ?? [];
      // Replies come oldest first: the buyer's last word may be past the first page.
      if (opts.max && !rateLimited && c.comments?.paging?.next) {
        const rest = await restOfList<RawReply>(c.comments, FB_V, REPLIES_MAX, opts.deadline);
        replies = rest.rows;
        rateLimited = rest.rateLimited;
      }
      rows.push(commentThread(c, replies));
    }
    return { ok: true, data: rows, ...(list.more ? { more: true } : {}), ...(rateLimited ? { rateLimited: true } : {}) };
  });
}

/**
 * One comment opened by its id. It is handed back only when it is on this Page's own content: a Page token can also read public
 * comments elsewhere, and answering one of those would be writing from the wrong account.
 */
export async function fetchPageCommentById(tenantId: string, commentId: string): Promise<{ ok: true; thread: FbCommentThread; pageId: string } | { ok: false; miss: CommentMiss }> {
  const cred = await loadFbCred(tenantId);
  if (!cred) return { ok: false, miss: "expired" };
  const tok = `access_token=${encodeURIComponent(cred.token)}`;
  try {
    const r = await fetch(`${FB_V}/${encodeURIComponent(commentId)}?fields=${THREAD_FIELDS},can_hide,permalink_url&${tok}`, { signal: AbortSignal.timeout(MESSAGE_CALL_MS) });
    const j = (await r.json()) as RawThread & { can_hide?: boolean; permalink_url?: string };
    if (!r.ok) return { ok: false, miss: commentMiss(r.status, j) };
    if (!j?.id) return { ok: false, miss: "gone" };
    // Only the owner of the post may hide its comments. A hidden one, or the Page's own, may say no: then the post itself is asked for.
    let own = j.can_hide === true || (j.permalink_url ?? "").includes(cred.pageId);
    if (!own && commentId.includes("_")) {
      const post = `${cred.pageId}_${commentId.split("_")[0]}`;
      const p = await fetch(`${FB_V}/${encodeURIComponent(post)}?fields=id&${tok}`, { signal: AbortSignal.timeout(MESSAGE_CALL_MS) });
      own = p.ok && ((await p.json()) as { id?: string }).id === post;
    }
    if (!own) return { ok: false, miss: "gone" };
    return { ok: true, thread: commentThread(j, j.comments?.data ?? []), pageId: cred.pageId };
  } catch {
    return { ok: false, miss: "failed" };
  }
}

/** Delete a comment on the Page's posts. Permanent — the caller confirms first. */
export async function deletePageComment(tenantId: string, commentId: string): Promise<FbResult<true>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${commentId}?access_token=${encodeURIComponent(cred.token)}`, { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.success === false) return fail("FB comment delete", r.status, j);
    return { ok: true, data: true };
  });
}

/** Reply to a comment (or post) as the Page. */
export async function replyToPageComment(tenantId: string, commentId: string, message: string): Promise<FbResult<{ id: string }>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${commentId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: message.slice(0, 8000), access_token: cred.token }).toString(),
    });
    const j = await r.json();
    if (!r.ok || !j?.id) return fail("FB comment reply", r.status, j);
    return { ok: true, data: { id: String(j.id) } };
  });
}

/**
 * Private reply to a Page comment: one Messenger message to the person who commented, within
 * 7 days of it. Text or one image (the Send API image shape; verify live). Owner-pressed only.
 */
export async function privateReplyToPageComment(tenantId: string, commentId: string, input: PrivateReplyInput): Promise<FbResult<{ messageId?: string }>> {
  const built = buildPrivateReply("FB", commentId, input);
  if (!built.ok) return { ok: false, error: `FB private reply refused: ${built.reason}` };
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${cred.pageId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cred.token}` },
      body: JSON.stringify(built.body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return fail("FB private reply", r.status, j);
    return { ok: true, data: { messageId: j?.message_id ? String(j.message_id) : undefined } };
  });
}

/** Hide (or unhide) a comment on the Page. */
export async function hidePageComment(tenantId: string, commentId: string, hide: boolean): Promise<FbResult<true>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${commentId}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ is_hidden: String(hide), access_token: cred.token }).toString(),
    });
    const j = await r.json();
    if (!r.ok) return fail("FB comment hide", r.status, j);
    return { ok: true, data: true };
  });
}

// ---------- messenger conversations ----------------------------------------

export interface FbConversation {
  id: string;
  updatedTime?: string;
  /** The other participant's PSID (needed to send a reply). */
  participantId?: string;
  participantName?: string;
  messages: { id: string; text?: string; fromPage: boolean; createdTime?: string }[];
  withinWindow: boolean;
  /** The thread has older messages than these. */
  olderExist?: boolean;
}

/** One page of Messenger threads. */
export type FbConversationPage = FbResult<FbConversation[]> & {
  /** Where the next page starts; absent at the end. After a rate limit on a thread: this same page again ("" = the first). */
  next?: string;
  /** Meta asked to slow down: the threads it did not give are empty. */
  rateLimited?: boolean;
};

type FbMessageRow = { id: string; message?: string; from?: { id?: string; name?: string }; created_time?: string };
const fbMessage = (x: FbMessageRow, pageId: string): FbConversation["messages"][number] => ({ id: x.id, text: x.message, fromPage: x.from?.id === pageId, createdTime: x.created_time });

/** A thread's messages (newest first), one page, or why there are none. */
async function fbRows(cred: FbCred, id: string, limit: number, ms: number, after?: string): Promise<{ rows: FbMessageRow[]; next?: string } | { miss: ChatMiss }> {
  try {
    const r = await fetch(
      `${FB_V}/${encodeURIComponent(id)}/messages?fields=id,message,from{id,name},created_time&limit=${limit}${after ? `&after=${encodeURIComponent(after)}` : ""}&access_token=${encodeURIComponent(cred.token)}`,
      { signal: AbortSignal.timeout(ms) },
    );
    const body = await r.json();
    if (!r.ok) return { miss: chatMiss(r.status, body) };
    return { rows: (body?.data ?? []) as FbMessageRow[], next: nextCursor(body) };
  } catch {
    return { miss: "failed" };
  }
}

/** One thread in the shape of the list. When the newest messages are all the Page's, older pages (at most 3) are read to find the person's. */
async function fbThread(cred: FbCred, chat: { id: string; updatedTime?: string }, limit: number, ms: number): Promise<{ chat: FbConversation } | { miss: ChatMiss }> {
  const first = await fbRows(cred, chat.id, limit, ms);
  if ("miss" in first) return first;
  const rows = [...first.rows];
  const theirs = () => rows.find((x) => x.from?.id && x.from.id !== cred.pageId);
  let next = first.next;
  for (let i = 0; i < 3 && next && !theirs(); i++) {
    const more = await fbRows(cred, chat.id, 20, ms, next);
    // A rate limit here leaves the whole thread for later: without the person's message its window would read as closed.
    if ("miss" in more) {
      if (more.miss === "slow") return more;
      break;
    }
    rows.push(...more.rows);
    next = more.next;
  }
  const messages = rows.map((x) => fbMessage(x, cred.pageId)).reverse();
  const other = theirs()?.from;
  const lastInbound = [...messages].reverse().find((m) => !m.fromPage);
  const withinWindow = lastInbound?.createdTime ? Date.now() - new Date(lastInbound.createdTime).getTime() < REPLY_WINDOW_MS : false;
  return { chat: { id: chat.id, updatedTime: chat.updatedTime ?? rows[0]?.created_time, participantId: other?.id, participantName: other?.name, messages, withinWindow, olderExist: !!next } };
}

/** The list alone, newest first, 50 a page and no message call (see fetchConversationIndex for Instagram). */
export async function fetchPageConversationIndex(tenantId: string, after?: string): Promise<FbResult<ChatRef[]> & { next?: string; rateLimited?: boolean }> {
  return withCred<ChatRef[]>(tenantId, async (cred) => {
    const r = await fetch(
      `${FB_V}/${cred.pageId}/conversations?platform=messenger&limit=50${after ? `&after=${encodeURIComponent(after)}` : ""}&access_token=${encodeURIComponent(cred.token)}`,
      { signal: AbortSignal.timeout(MESSAGE_CALL_MS) },
    );
    const list = await r.json();
    if (!r.ok) {
      const refused = { ...fail("FB conversations", r.status, list), rateLimited: isRateLimit(r.status, list) };
      return refused;
    }
    const page = { ok: true, data: ((list?.data ?? []) as { id: string; updated_time?: string }[]).map((c) => ({ id: c.id, updatedTime: c.updated_time })), next: nextCursor(list) };
    return page;
  });
}

/** Messenger chats opened by their ids, in the order given (see fetchChats for Instagram). */
export async function fetchPageChats(tenantId: string, chats: readonly ChatRef[], limit: number, deadline = Date.now() + MESSAGE_CALL_MS): Promise<FbResult<({ chat: FbConversation } | { miss: ChatMiss | "late" })[]>> {
  return withCred(tenantId, async (cred) => {
    let slow = false;
    const data = await Promise.all(
      chats.map((c) => inTurn(cred.pageId, async (): Promise<{ chat: FbConversation } | { miss: ChatMiss | "late" }> => {
        if (slow) return { miss: "slow" };
        const left = deadline - Date.now();
        if (left < 1_000) return { miss: "late" };
        const r = await fbThread(cred, c, limit, Math.min(MESSAGE_CALL_MS, left));
        if ("chat" in r) return r;
        if (r.miss === "slow") slow = true;
        return r.miss === "failed" && Date.now() >= deadline - 100 ? { miss: "late" } : r;
      })),
    );
    return { ok: true, data };
  });
}

/** List recent Messenger threads with their last few messages (two-step, like IG). */
export async function fetchPageConversations(tenantId: string, limit = 20, after?: string): Promise<FbConversationPage> {
  return withCred<FbConversation[]>(tenantId, async (cred) => {
    const t = encodeURIComponent(cred.token);
    const listRes = await fetch(
      `${FB_V}/${cred.pageId}/conversations?platform=messenger&limit=${limit}${after ? `&after=${encodeURIComponent(after)}` : ""}&access_token=${t}`,
    );
    const list = await listRes.json();
    if (!listRes.ok) {
      const refused: FbConversationPage = { ...fail("FB conversations", listRes.status, list), rateLimited: isRateLimit(listRes.status, list) };
      return refused;
    }

    let rateLimited = false;
    // The threads are read side by side, not one after the other (ten serial Graph calls took longer than the chat's card may), a few at a time.
    const convos: FbConversation[] = await Promise.all(
      ((list?.data ?? []) as { id: string; updated_time?: string }[]).map((c) => inTurn(cred.pageId, async (): Promise<FbConversation> => {
        // After a rate limit no further thread is asked for.
        const r = rateLimited ? undefined : await fbThread(cred, { id: c.id, updatedTime: c.updated_time }, 8, MESSAGE_CALL_MS);
        if (r && "chat" in r) return r.chat;
        if (r?.miss === "slow") rateLimited = true;
        return { id: c.id, updatedTime: c.updated_time, messages: [], withinWindow: false };
      })),
    );
    convos.sort((a, b) => new Date(b.updatedTime ?? 0).getTime() - new Date(a.updatedTime ?? 0).getTime());
    const page: FbConversationPage = { ok: true, data: convos, next: rateLimited ? (after ?? "") : nextCursor(list), rateLimited };
    return page;
  });
}

/** The older messages of one thread, oldest first, 20 a page: `after` is the cursor the page before gave, `next` the one for the page after. */
export async function fetchPageThreadMessages(tenantId: string, conversationId: string, after?: string): Promise<FbResult<FbConversation["messages"]> & { next?: string; rateLimited?: boolean }> {
  return withCred<FbConversation["messages"]>(tenantId, async (cred) => {
    const r = await fetch(
      `${FB_V}/${encodeURIComponent(conversationId)}/messages?fields=id,message,from{id,name},created_time&limit=20${after ? `&after=${encodeURIComponent(after)}` : ""}&access_token=${encodeURIComponent(cred.token)}`,
      { signal: AbortSignal.timeout(MESSAGE_CALL_MS) },
    );
    const body = await r.json();
    if (!r.ok) {
      const refused = { ...fail("FB messages", r.status, body), rateLimited: isRateLimit(r.status, body) };
      return refused;
    }
    const page = { ok: true, data: ((body?.data ?? []) as FbMessageRow[]).map((x) => fbMessage(x, cred.pageId)).reverse(), next: nextCursor(body) };
    return page;
  });
}

/**
 * Send a Messenger reply to a PSID. Free-form (RESPONSE) only succeeds within
 * the 24h window since the user's last message; outside it Meta returns an
 * error which we surface as a human message.
 */
export async function sendMessengerMessage(tenantId: string, psid: string, text: string, quickReplies?: readonly QuickReplyInput[]): Promise<FbResult<{ messageId?: string }>> {
  const qr = cleanQuickReplies(quickReplies);
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${cred.pageId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { id: psid },
        messaging_type: "RESPONSE",
        message: { text: text.slice(0, 2000), ...(qr ? { quick_replies: qr } : {}) },
        access_token: cred.token,
      }),
    });
    const j = await r.json();
    if (!r.ok) {
      const err = j?.error ?? {};
      if (err.code === 10 || /outside of allowed window|24 hours|not be delivered/i.test(String(err.message ?? ""))) {
        return { ok: false, error: "Outside Messenger's 24-hour reply window — you can only reply within 24h of the person's last message." };
      }
      return fail("FB send message", r.status, j);
    }
    return { ok: true, data: { messageId: j?.message_id } };
  });
}

/** Send one picture, video, audio clip or file to a PSID (G-6). Same 24h window as text; the caller checks type and size first. */
export async function sendMessengerMedia(tenantId: string, psid: string, kind: DmMediaKind, url: string): Promise<FbResult<{ messageId?: string }>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${cred.pageId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...dmMediaBody("FB", psid, kind, url), access_token: cred.token }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = j?.error ?? {};
      if (err.code === 10 || isWindowError(String(err.message ?? ""))) {
        return { ok: false, error: "Outside Messenger's 24-hour reply window — you can only reply within 24h of the person's last message." };
      }
      return fail("FB send media", r.status, j);
    }
    return { ok: true, data: { messageId: j?.message_id } };
  });
}

// ---------- insights -------------------------------------------------------

export interface FbMetric {
  name: string;
  value: number;
}

// The Graph API rejects the WHOLE request if any single metric is invalid for
// the version/period, and Meta prunes the Page metric catalogue between
// versions without notice. As of v25.0 the entire page_impressions family and
// page_fans are gone — they return "(#100) The value must be a valid insights
// metric". The list below was verified against a live Page on 2026-08-26 and
// must be re-checked in Graph API Explorer before the review video is filmed.
//
// So each metric is asked for on its own: one that Meta prunes drops out and the others still
// arrive. The follower count is not here at all: fetchPageProfile() reads it from the Page node.
export const PAGE_METRICS = ["page_post_engagements", "page_views_total", "page_total_actions"] as const;

const DAY_S = 86_400;
/** Graph answers at most 93 days of insights in one request. */
const MAX_INSIGHT_DAYS = 90;

function readMetricValue(last: unknown): number {
  if (typeof last === "number") return last;
  if (last && typeof last === "object") {
    return Object.values(last as Record<string, number>).reduce((a, b) => a + (typeof b === "number" ? b : 0), 0);
  }
  return 0;
}

/** A period=day series added up: the total over the window, the figure Meta Business Suite shows. */
export function sumSeries(values: ReadonlyArray<{ value?: unknown }> | undefined, days?: number): number {
  // Graph may answer one bucket more than the days asked for (the bucket that ends on `since`): never add more than the window.
  const list = days && values && values.length > days ? values.slice(-days) : (values ?? []);
  return list.reduce((a, v) => a + readMetricValue(v?.value), 0);
}

/**
 * The window Graph is asked for: the `days` COMPLETE days before today (UTC). The day in progress is left out, as
 * Business Suite does, so the totals agree with it.
 */
export function insightsWindow(days: number, now = Date.now()): { since: number; until: number; days: number } {
  const n = Math.max(1, Math.min(MAX_INSIGHT_DAYS, Math.floor(days) || 1));
  const until = Math.floor(now / 1000 / DAY_S) * DAY_S;
  return { since: until - n * DAY_S, until, days: n };
}

export interface FbProfile {
  name?: string;
  followers?: number;
  category?: string;
  link?: string;
}

/** Page node fields. The follower count lives here as a plain field, which is
 *  why it survives the metric deprecations that empty the insights panel. */
export async function fetchPageProfile(tenantId: string): Promise<FbResult<FbProfile>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(
      `${FB_V}/${cred.pageId}?fields=name,fan_count,followers_count,category,link&access_token=${encodeURIComponent(cred.token)}`,
    );
    const j = await r.json();
    if (!r.ok) return fail("FB page profile", r.status, j);
    // followers_count is the current field; fan_count is the older one and is
    // still populated. Either is a real number — prefer whichever is present.
    const followers = typeof j?.followers_count === "number"
      ? j.followers_count
      : typeof j?.fan_count === "number"
        ? j.fan_count
        : undefined;
    return {
      ok: true,
      data: {
        name: j?.name as string | undefined,
        followers,
        category: j?.category as string | undefined,
        link: j?.link as string | undefined,
      },
    };
  });
}

/**
 * Page-level insights, each metric summed over the last `days` complete days (period=day series added up).
 * Best-effort per metric: one that Meta rejects is left out and the others stay; it only fails when every
 * metric errors (e.g. a token or permission problem). Needs read_insights: see fetchPageStats for the gate.
 */
export async function fetchPageInsights(tenantId: string, days = 7, now = Date.now()): Promise<FbResult<FbMetric[]>> {
  return withCred(tenantId, (cred) => pageInsightsFor(cred, days, now));
}

async function pageInsightsFor(cred: FbCred, days: number, now: number): Promise<FbResult<FbMetric[]>> {
  const w = insightsWindow(days, now);
  const results = await Promise.all(
    PAGE_METRICS.map(async (metric): Promise<{ metric: string; value?: number; error?: string }> => {
      try {
        const r = await fetch(
          `${FB_V}/${cred.pageId}/insights?metric=${metric}&period=day&since=${w.since}&until=${w.until}&access_token=${encodeURIComponent(cred.token)}`,
          { signal: AbortSignal.timeout(15_000) },
        );
        const j = await r.json().catch(() => null);
        if (!r.ok) return { metric, error: fail("FB page insights", r.status, j).error };
        const series = (j?.data as Array<{ name?: string; values?: Array<{ value?: unknown }> }> | undefined)?.find((m) => m.name === metric);
        if (!series) return { metric, error: `FB page insights: no ${metric} in the answer` };
        return { metric, value: sumSeries(series.values, w.days) };
      } catch (err) {
        return { metric, error: err instanceof Error ? err.message : "FB page insights failed" };
      }
    }),
  );
  const out: FbMetric[] = results.flatMap((x) => (x.value === undefined ? [] : [{ name: x.metric, value: x.value }]));
  if (!out.length) return { ok: false, error: results.find((x) => x.error)?.error ?? "insights unavailable" };
  return { ok: true, data: out };
}

export type FbPageStats =
  | { status: "ok"; days: number; metrics: FbMetric[] }
  /** The Page was connected without read_insights: Meta has not approved it for everybody yet. */
  | { status: "coming_soon" }
  /** Same, but Meta has approved read_insights for everybody (INSIGHTS_FOR_ALL=1): this Page was connected before and has to be connected again. */
  | { status: "reconnect" }
  | { status: "error"; error?: string };

/**
 * The Page statistics for the screens and the assistant. The Graph call is only made when the stored credential
 * holds read_insights; any other Page gets "coming_soon" without a request that Meta would answer with a permission error.
 */
export async function fetchPageStats(tenantId: string, days = 7, now = Date.now()): Promise<FbPageStats> {
  try {
    const cred = await loadFbCred(tenantId);
    if (!cred) return { status: "error", error: "Facebook Page not connected (or token expired — reconnect)" };
    if (!cred.scopes.includes("read_insights")) return { status: process.env.INSIGHTS_FOR_ALL === "1" ? "reconnect" : "coming_soon" };
    const r = await pageInsightsFor(cred, days, now);
    return r.ok && r.data ? { status: "ok", days: insightsWindow(days, now).days, metrics: r.data } : { status: "error", error: r.error };
  } catch (err) {
    return { status: "error", error: err instanceof Error ? err.message : "Facebook request failed" };
  }
}

/** One of the Page's own posts (the Boost section): caption, picture, likes and comments. */
export async function fetchPagePost(tenantId: string, postId: string): Promise<FbResult<FbPost & { pageId: string }>> {
  return withCred(tenantId, async (cred) => {
    if (!postId.startsWith(`${cred.pageId}_`)) return { ok: false, error: "not this Page's post" };
    const fields = "id,message,permalink_url,created_time,full_picture,comments.summary(true).limit(0),likes.summary(true).limit(0)";
    const r = await fetch(`${FB_V}/${encodeURIComponent(postId)}?fields=${fields}&access_token=${encodeURIComponent(cred.token)}`);
    const p = (await r.json()) as Record<string, unknown>;
    if (!r.ok) return fail("FB post", r.status, p);
    const total = (v: unknown) => (v as { summary?: { total_count?: number } })?.summary?.total_count;
    return {
      ok: true,
      data: {
        id: String(p.id),
        message: p.message as string | undefined,
        permalink_url: p.permalink_url as string | undefined,
        created_time: p.created_time as string | undefined,
        full_picture: p.full_picture as string | undefined,
        comments_count: total(p.comments),
        likes_count: total(p.likes),
        pageId: cred.pageId,
      },
    };
  });
}
