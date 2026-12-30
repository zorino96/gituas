// ---------------------------------------------------------------------------
//  Instagram engagement (Instagram API with Instagram Login)
// ---------------------------------------------------------------------------
//
//  Comments, DMs and insights on top of the same long-lived token the Reels
//  publisher uses. Scopes (request Advanced Access per scope — Phase 1):
//    instagram_business_manage_comments  → read / reply / hide / delete comments
//    instagram_business_manage_messages  → read / send DMs
//    instagram_business_manage_insights  → user + media analytics
//
//  Messaging policy (enforced by Meta — see META-SUBMISSION.md):
//    • you may only reply to users who messaged first (no cold outreach)
//    • free-form replies only inside the 24h window since their last message
//    • HUMAN_AGENT must NOT be used for automated/AI replies
//
//  Docs:
//    https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/

import { getIgCred, V, type IgCred } from "./instagram";
import { cleanQuickReplies, type QuickReplyInput } from "@/lib/shop/quick-replies";
import { buildPrivateReply } from "./private-reply";
import { dmMediaBody, igMediaShareBody, isWindowError, type DmMediaKind } from "./dm-media";
import { chatMiss, commentMiss, inTurn, isRateLimit, MESSAGE_CALL_MS, nextCursor, type ChatMiss, type CommentMiss } from "@/lib/merchant/types";
import { markQuery, olderMark, restOfList, type GraphList } from "@/lib/merchant/graph-pages";

export interface IgResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

function fail(prefix: string, status: number, body: unknown): IgResult<never> {
  const detail = (body as { error?: unknown })?.error ?? body;
  return { ok: false, error: `${prefix} ${status}: ${JSON.stringify(detail).slice(0, 250)}` };
}

async function withCred<T>(
  tenantId: string,
  fn: (cred: IgCred) => Promise<IgResult<T>>,
): Promise<IgResult<T>> {
  const cred = await getIgCred(tenantId);
  if (!cred) return { ok: false, error: "Instagram not connected (or token expired — reconnect)" };
  try {
    return await fn(cred);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Instagram request failed" };
  }
}

// ---------- media ----------------------------------------------------------

export interface IgMedia {
  id: string;
  caption?: string;
  media_type?: string;
  /** FEED, REELS, STORY or AD: Meta's split that decides which insight metrics a post has. */
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  comments_count?: number;
  like_count?: number;
}

/** Recent media on the account (used to surface comments + per-post insights). `after` (a `next` given before) reads the older ones. */
export async function fetchMedia(tenantId: string, limit = 6, after?: string): Promise<IgResult<IgMedia[]> & { next?: string }> {
  return withCred<IgMedia[]>(tenantId, async (cred) => {
    const fields = "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count";
    const mark = markQuery(after);
    const r = await fetch(
      `${V}/${cred.igUserId}/media?fields=${fields}&limit=${limit}${mark ? `&${mark}` : ""}&access_token=${encodeURIComponent(cred.token)}`,
    );
    const j = await r.json();
    if (!r.ok) return fail("IG media", r.status, j);
    const next = olderMark(j);
    return { ok: true, data: (j?.data ?? []) as IgMedia[], ...(next ? { next } : {}) };
  });
}

// ---------- comments -------------------------------------------------------

export interface IgComment {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
  /** Hidden by the account owner. Only the owner's token can read this. */
  hidden?: boolean;
  /** Who wrote it. The id is what identifies the account's own comments reliably. */
  from?: { id?: string; username?: string };
  /** Threaded replies, including the account's own — used to tell answered from unanswered. */
  replies?: { id: string; text?: string; username?: string; from?: { id?: string; username?: string }; timestamp?: string; hidden?: boolean }[];
}

const COMMENT_FIELDS = "id,text,username,from{id,username},timestamp,hidden,replies{id,text,username,from{id,username},timestamp,hidden}";
type IgReply = NonNullable<IgComment["replies"]>[number];
type RawComment = Omit<IgComment, "replies"> & { replies?: GraphList<IgReply> };
/** The most replies of one comment that are followed past Instagram's first page of them. */
const REPLIES_MAX = 100;

/** A comments read that also says when rows exist that it does not hold, and when Instagram asked to slow down. */
export type IgCommentsResult = IgResult<IgComment[]> & { more?: boolean; rateLimited?: boolean };

/**
 * Read the comments on one of the account's own media items. With `max`, Instagram's next pages (of comments, and of the replies under
 * one) are followed up to that many comments or the deadline; without it, only the first page is read.
 */
export async function fetchComments(tenantId: string, mediaId: string, opts: { max?: number; deadline?: number } = {}): Promise<IgCommentsResult> {
  return withCred<IgComment[]>(tenantId, async (cred) => {
    const r = await fetch(
      `${V}/${mediaId}/comments?fields=${COMMENT_FIELDS}${opts.max ? "&limit=50" : ""}&access_token=${encodeURIComponent(cred.token)}`,
    );
    const j = await r.json();
    if (!r.ok) return { ...fail("IG comments", r.status, j), ...(isRateLimit(r.status, j) ? { rateLimited: true } : {}) };
    const list = opts.max ? await restOfList<RawComment>(j, V, opts.max, opts.deadline) : { rows: (j?.data ?? []) as RawComment[], more: !!j?.paging?.next, rateLimited: false };
    let { rateLimited } = list;
    const data: IgComment[] = [];
    for (const c of list.rows) {
      let replies = c.replies?.data ?? [];
      // The buyer's last word may be past the first page of replies.
      if (opts.max && !rateLimited && c.replies?.paging?.next) {
        const rest = await restOfList<IgReply>(c.replies, V, REPLIES_MAX, opts.deadline);
        replies = rest.rows;
        rateLimited = rest.rateLimited;
      }
      data.push({ ...c, replies });
    }
    return { ok: true, data, ...(list.more ? { more: true } : {}), ...(rateLimited ? { rateLimited: true } : {}) };
  });
}

/**
 * One comment opened by its id, with the post it is on. It is handed back only when that post is this account's own: the token alone
 * does not prove it. `username` is the account's own name, one of the two ways Instagram names a post's owner.
 */
export async function fetchCommentById(
  tenantId: string,
  commentId: string,
  username?: string,
): Promise<{ ok: true; comment: IgComment; media: IgMedia } | { ok: false; miss: CommentMiss }> {
  const cred = await getIgCred(tenantId);
  if (!cred) return { ok: false, miss: "expired" };
  const tok = `access_token=${encodeURIComponent(cred.token)}`;
  try {
    const r = await fetch(`${V}/${encodeURIComponent(commentId)}?fields=${COMMENT_FIELDS},media{id}&${tok}`, { signal: AbortSignal.timeout(MESSAGE_CALL_MS) });
    const j = (await r.json()) as RawComment & { media?: { id?: string } };
    if (!r.ok) return { ok: false, miss: commentMiss(r.status, j) };
    if (!j?.id || !j.media?.id) return { ok: false, miss: "gone" };
    const m = await fetch(`${V}/${encodeURIComponent(j.media.id)}?fields=id,caption,permalink,timestamp,owner,username&${tok}`, { signal: AbortSignal.timeout(MESSAGE_CALL_MS) });
    const media = (await m.json()) as IgMedia & { owner?: { id?: string }; username?: string };
    if (!m.ok) return { ok: false, miss: commentMiss(m.status, media) };
    const name = (x?: string) => x?.replace(/^@/, "").toLowerCase();
    const own = media.owner?.id === cred.igUserId || (!!username && name(media.username) === name(username));
    if (!own) return { ok: false, miss: "gone" };
    return { ok: true, comment: { ...j, replies: j.replies?.data ?? [] }, media };
  } catch {
    return { ok: false, miss: "failed" };
  }
}

/** Reply to a comment (creates a threaded reply under it). */
export async function replyToComment(tenantId: string, commentId: string, message: string): Promise<IgResult<{ id: string }>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${V}/${commentId}/replies`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: message.slice(0, 2200), access_token: cred.token }).toString(),
    });
    const j = await r.json();
    if (!r.ok || !j?.id) return fail("IG comment reply", r.status, j);
    return { ok: true, data: { id: String(j.id) } };
  });
}

/**
 * Private reply to a comment: one message to the person who commented, within 7 days of it,
 * text only. The owner presses the button, so this is never automatic. Meta's own error text
 * is kept in `error` (the caller turns it into plain words).
 */
export async function privateReplyToComment(tenantId: string, commentId: string, text: string): Promise<IgResult<{ messageId?: string }>> {
  const built = buildPrivateReply("IG", commentId, { text });
  if (!built.ok) return { ok: false, error: `IG private reply refused: ${built.reason}` };
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${V}/${cred.igUserId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cred.token}` },
      body: JSON.stringify(built.body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return fail("IG private reply", r.status, j);
    return { ok: true, data: { messageId: j?.message_id ? String(j.message_id) : undefined } };
  });
}

/** Delete a comment on the account's media. Permanent — the caller confirms first. */
export async function deleteIgComment(tenantId: string, commentId: string): Promise<IgResult<true>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${V}/${commentId}?access_token=${encodeURIComponent(cred.token)}`, { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.success === false) return fail("IG comment delete", r.status, j);
    return { ok: true, data: true };
  });
}

/** Hide (or unhide) a comment on the account's media. */
export async function setCommentHidden(tenantId: string, commentId: string, hide: boolean): Promise<IgResult<true>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${V}/${commentId}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ hide: String(hide), access_token: cred.token }).toString(),
    });
    const j = await r.json();
    if (!r.ok) return fail("IG comment hide", r.status, j);
    return { ok: true, data: true };
  });
}

// ---------- direct messages ------------------------------------------------

export interface IgConversation {
  id: string;
  updatedTime?: string;
  /** The other participant (the person who messaged the business). */
  participantId?: string;
  participantName?: string;
  messages: { id: string; text?: string; fromBusiness: boolean; createdTime?: string }[];
  /**
   * Whether a reply can still be delivered: Instagram only accepts a message
   * within 24h of the person's last inbound message. `false` → the reply UI is
   * disabled instead of letting the send fail with a raw API error.
   */
  withinWindow: boolean;
  /** ISO time of the person's most recent inbound message (drives withinWindow). */
  lastInboundAt?: string;
  /** The thread has older messages than these. */
  olderExist?: boolean;
}

const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** One page of DM threads. */
export type IgConversationPage = IgResult<IgConversation[]> & {
  /** Where the next page starts; absent at the end. After a rate limit on a thread: this same page again ("" = the first). */
  next?: string;
  /** Instagram asked to slow down: the threads it did not give are empty. */
  rateLimited?: boolean;
};

type IgMessageRow = { id: string; message?: string; from?: { id: string; username?: string }; created_time?: string };
const igMessage = (x: IgMessageRow, igUserId: string): IgConversation["messages"][number] => ({ id: x.id, text: x.message, fromBusiness: x.from?.id === igUserId, createdTime: x.created_time });

/** A thread's newest messages (newest first), or why there are none. */
async function igRows(cred: IgCred, id: string, limit: number, ms: number): Promise<{ rows: IgMessageRow[]; older: boolean } | { miss: ChatMiss }> {
  try {
    const r = await fetch(`${V}/${encodeURIComponent(id)}/messages?fields=id,message,from{id,username},created_time&limit=${limit}&access_token=${encodeURIComponent(cred.token)}`, {
      signal: AbortSignal.timeout(ms),
    });
    const body = await r.json();
    if (!r.ok) return { miss: chatMiss(r.status, body) };
    // A message Instagram only names (no sender, no time) is one it no longer gives.
    const all = (body?.data ?? []) as IgMessageRow[];
    // A full page counts as "there may be more": Instagram does not always name a next one.
    return { rows: all.filter((x) => x.from || x.created_time), older: !!body?.paging?.next || all.length >= limit };
  } catch {
    return { miss: "failed" };
  }
}

/** One thread in the shape of the list. When the `limit` newest messages are all ours, the 20 Instagram gives are read to find the person's. */
async function igThread(cred: IgCred, chat: { id: string; updatedTime?: string }, limit: number, ms: number): Promise<{ chat: IgConversation } | { miss: ChatMiss }> {
  let read = await igRows(cred, chat.id, limit, ms);
  if ("miss" in read) return read;
  if (limit < 20 && read.rows.length >= limit && read.rows.every((x) => x.from?.id === cred.igUserId)) {
    const more = await igRows(cred, chat.id, 20, ms);
    // A rate limit here leaves the whole thread for later: without the person's message its window would read as closed.
    if ("miss" in more && more.miss === "slow") return more;
    if ("rows" in more) read = more;
  }
  const messages = read.rows.map((x) => igMessage(x, cred.igUserId)).reverse(); // newest-first → oldest-first
  const other = read.rows.find((x) => x.from?.id && x.from.id !== cred.igUserId)?.from;
  // The reply window is measured from the person's most recent inbound message; a business reply older than 24h is rejected by Meta.
  const lastInboundAt = [...messages].reverse().find((m) => !m.fromBusiness)?.createdTime;
  const withinWindow = lastInboundAt ? Date.now() - new Date(lastInboundAt).getTime() < REPLY_WINDOW_MS : false;
  return { chat: { id: chat.id, updatedTime: chat.updatedTime ?? read.rows[0]?.created_time, participantId: other?.id, participantName: other?.username, messages, withinWindow, lastInboundAt, olderExist: read.older } };
}

/** One entry of the conversation list: no messages. */
export interface ChatRef {
  id: string;
  updatedTime?: string;
}

/** The list alone, newest first, 50 a page and no message call: the way to a place far down. */
export async function fetchConversationIndex(tenantId: string, after?: string): Promise<IgResult<ChatRef[]> & { next?: string; rateLimited?: boolean }> {
  return withCred<ChatRef[]>(tenantId, async (cred) => {
    const r = await fetch(
      `${V}/${cred.igUserId}/conversations?platform=instagram&limit=50${after ? `&after=${encodeURIComponent(after)}` : ""}&access_token=${encodeURIComponent(cred.token)}`,
      { signal: AbortSignal.timeout(MESSAGE_CALL_MS) },
    );
    const list = await r.json();
    if (!r.ok) {
      const refused = { ...fail("IG conversations", r.status, list), rateLimited: isRateLimit(r.status, list) };
      return refused;
    }
    const page = { ok: true, data: ((list?.data ?? []) as { id: string; updated_time?: string }[]).map((c) => ({ id: c.id, updatedTime: c.updated_time })), next: nextCursor(list) };
    return page;
  });
}

/**
 * Chats opened by their ids, in the order given: no listing first. The token is the account's, so Meta refuses another account's id.
 * After "slow down" or past the deadline the rest are not asked for ("slow", "late"). The ids must be checked before they get here.
 */
export async function fetchChats(tenantId: string, chats: readonly ChatRef[], limit: number, deadline = Date.now() + MESSAGE_CALL_MS): Promise<IgResult<({ chat: IgConversation } | { miss: ChatMiss | "late" })[]>> {
  return withCred(tenantId, async (cred) => {
    let slow = false;
    const data = await Promise.all(
      chats.map((c) => inTurn(cred.igUserId, async (): Promise<{ chat: IgConversation } | { miss: ChatMiss | "late" }> => {
        if (slow) return { miss: "slow" };
        const left = deadline - Date.now();
        if (left < 1_000) return { miss: "late" };
        const r = await igThread(cred, c, limit, Math.min(MESSAGE_CALL_MS, left));
        if ("chat" in r) return r;
        if (r.miss === "slow") slow = true;
        return r.miss === "failed" && Date.now() >= deadline - 100 ? { miss: "late" } : r;
      })),
    );
    return { ok: true, data };
  });
}

/**
 * List DM threads with their last few messages, newest first, `limit` a page (`after` is the cursor of a later page). Done in two
 * steps — the conversation list, then per-thread messages — because the single-call nested expansion (messages{…} on the
 * conversations edge) is unreliable and 500s on accounts with no/empty threads.
 */
export async function fetchConversations(tenantId: string, limit = 20, after?: string): Promise<IgConversationPage> {
  return withCred<IgConversation[]>(tenantId, async (cred) => {
    const t = encodeURIComponent(cred.token);
    // List only — no field expansion. The `participants` field 500s on the
    // Instagram-Login conversations edge, so we derive the other party from
    // each thread's message `from` instead.
    const listRes = await fetch(
      `${V}/${cred.igUserId}/conversations?platform=instagram&limit=${limit}${after ? `&after=${encodeURIComponent(after)}` : ""}&access_token=${t}`,
    );
    const list = await listRes.json();
    if (!listRes.ok) {
      const refused: IgConversationPage = { ...fail("IG conversations", listRes.status, list), rateLimited: isRateLimit(listRes.status, list) };
      return refused;
    }

    let rateLimited = false;
    // The threads are read side by side (one after the other was the slowest part of every inbox load), a few at a time.
    const convos = await Promise.all(
      ((list?.data ?? []) as { id: string; updated_time?: string }[]).map((c) => inTurn(cred.igUserId, async (): Promise<IgConversation> => {
        // After a rate limit no further thread is asked for.
        const r = rateLimited ? undefined : await igThread(cred, { id: c.id, updatedTime: c.updated_time }, 8, MESSAGE_CALL_MS);
        if (r && "chat" in r) return r.chat;
        if (r?.miss === "slow") rateLimited = true;
        // Left without messages and participant.
        return { id: c.id, updatedTime: c.updated_time, messages: [], withinWindow: false };
      })),
    );
    // Newest threads first so the operator sees (and can reply to) live ones.
    convos.sort((a, b) => new Date(b.updatedTime ?? 0).getTime() - new Date(a.updatedTime ?? 0).getTime());
    const page: IgConversationPage = { ok: true, data: convos, next: rateLimited ? (after ?? "") : nextCursor(list), rateLimited };
    return page;
  });
}

/**
 * The older messages of one thread, oldest first. Instagram gives the details of only the 20 newest messages of a thread, so this
 * is one read of 20 and there is no page after it.
 */
export async function fetchThreadMessages(tenantId: string, conversationId: string): Promise<IgResult<IgConversation["messages"]> & { next?: string; rateLimited?: boolean }> {
  return withCred<IgConversation["messages"]>(tenantId, async (cred) => {
    const r = await fetch(
      `${V}/${encodeURIComponent(conversationId)}/messages?fields=id,message,from{id,username},created_time&limit=20&access_token=${encodeURIComponent(cred.token)}`,
      { signal: AbortSignal.timeout(MESSAGE_CALL_MS) },
    );
    const body = await r.json();
    if (!r.ok) {
      const refused = { ...fail("IG messages", r.status, body), rateLimited: isRateLimit(r.status, body) };
      return refused;
    }
    // A message Instagram only names (no sender, no time) is one it no longer gives.
    const rows = ((body?.data ?? []) as IgMessageRow[]).filter((x) => x.from || x.created_time);
    return { ok: true, data: rows.map((x) => igMessage(x, cred.igUserId)).reverse() };
  });
}

/**
 * Send a DM reply. Per Meta policy this only succeeds for users who messaged
 * the account first and within the 24h standard messaging window; outside it,
 * Meta returns an error rather than delivering.
 */
export async function sendInstagramDM(tenantId: string, recipientId: string, text: string, quickReplies?: readonly QuickReplyInput[]): Promise<IgResult<{ messageId?: string }>> {
  const qr = cleanQuickReplies(quickReplies);
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${V}/${cred.igUserId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { id: recipientId },
        message: { text: text.slice(0, 1000), ...(qr ? { quick_replies: qr } : {}) },
        access_token: cred.token,
      }),
    });
    const j = await r.json();
    if (!r.ok) {
      // Meta's 24h standard-messaging window: surface a human message instead
      // of the raw IGApiException so the UI can explain it.
      const err = j?.error ?? {};
      if (err.error_subcode === 2534022 || /outside of allowed window/i.test(String(err.message ?? ""))) {
        return { ok: false, error: "Outside Instagram's 24-hour reply window — you can only reply within 24h of the person's last message." };
      }
      return fail("IG send DM", r.status, j);
    }
    return { ok: true, data: { messageId: j?.message_id } };
  });
}

async function postIgDmBody(tenantId: string, label: string, build: (cred: IgCred) => Record<string, unknown>): Promise<IgResult<{ messageId?: string }>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${V}/${cred.igUserId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...build(cred), access_token: cred.token }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = j?.error ?? {};
      if (isWindowError(`${err.error_subcode ?? ""} ${err.message ?? ""}`)) {
        return { ok: false, error: "Outside Instagram's 24-hour reply window — you can only reply within 24h of the person's last message." };
      }
      return fail(label, r.status, j);
    }
    return { ok: true, data: { messageId: j?.message_id } };
  });
}

/**
 * Send one picture, video, audio clip or PDF in a DM (G-6). `url` must be a public https address (our storage). Same 24h
 * window as text. Types and sizes are checked by the caller with checkDmMedia (src/lib/publishers/dm-media.ts).
 */
export function sendInstagramDMMedia(tenantId: string, recipientId: string, kind: DmMediaKind, url: string): Promise<IgResult<{ messageId?: string }>> {
  return postIgDmBody(tenantId, "IG send DM media", () => dmMediaBody("IG", recipientId, kind, url));
}

/** Send one of the account's own published posts into a DM as a card (MEDIA_SHARE). Same 24h window. */
export function sendInstagramMediaShare(tenantId: string, recipientId: string, postId: string): Promise<IgResult<{ messageId?: string }>> {
  return postIgDmBody(tenantId, "IG send DM media share", () => igMediaShareBody(recipientId, postId));
}

// ---------- insights -------------------------------------------------------

export interface IgMetric {
  name: string;
  value: number;
}

// Account-level numbers come from two different places, and mixing them up is
// how you end up reporting "0 followers" for an account with 834 of them:
//
//   • TOTALS live on the user node as plain fields — followers_count, media_count.
//   • INSIGHTS are windowed. `reach` needs a period (day gives ~1 for a small
//     account, days_28 gives a number worth showing). `follower_count` is a
//     *daily delta* (new followers that day), NOT the total — never label it
//     "followers". And metrics like profile_views / accounts_engaged /
//     total_interactions / views return an EMPTY data[] unless you pass
//     metric_type=total_value.
//
// Verified live against @rwbn2026 (2026-07-29): profile fields → 834 followers /
// 195 media; reach day=1, week=6, days_28=64; follower_count day=0.

interface InsightGroup {
  metrics: string[];
  period: string;
  /** Newer metrics only return data with metric_type=total_value. */
  totalValue?: boolean;
  /** Rename the API metric so the label can't be misread (e.g. reach → reach_28d). */
  label?: (metric: string) => string;
  /** total_value breakdown (sent as breakdown=…); each result becomes its own metric named by breakdownLabel. */
  breakdown?: string;
  breakdownLabel?: (dimension: string) => string | undefined;
  /** Meta returns nothing under this many followers, so the call is not made when the count is known to be lower. */
  minFollowers?: number;
  /** total_value metrics take period=day plus a since/until window (Meta: at most 30 days); days_28 is only for the older metrics. */
  windowDays?: number;
}

// G-10: profile link taps and follows/unfollows (28-day totals, total_value). Under 100 followers Meta withholds
// follows_and_unfollows, so that group is skipped, and a metric Meta returns no value for is left out, not shown as 0.
const FOLLOW_DIMENSIONS: Record<string, string> = { FOLLOW: "follows_28d", UNFOLLOW: "unfollows_28d" };

const USER_INSIGHT_GROUPS: InsightGroup[] = [
  { metrics: ["reach"], period: "days_28", label: () => "reach_28d" },
  { metrics: ["reach"], period: "week", label: () => "reach_7d" },
  { metrics: ["profile_links_taps"], period: "days_28", windowDays: 28, totalValue: true, label: () => "profile_links_taps_28d" },
  {
    metrics: ["follows_and_unfollows"],
    period: "days_28",
    windowDays: 28,
    totalValue: true,
    breakdown: "follow_type",
    breakdownLabel: (dim) => FOLLOW_DIMENSIONS[dim],
    minFollowers: 100,
  },
];

// Deliberately NOT in the panel: accounts_engaged, total_interactions,
// profile_views and views. With metric_type=total_value they return HTTP 200 but
// a flat 0 on every window (day / week / days_28) even for an account with 834
// followers, 195 posts and 64 reach — so Meta isn't populating them for this
// account rather than measuring a real zero. Rendering three "0" tiles next to
// live numbers reads as a broken integration, to an operator and to an App
// Review reviewer alike. Re-test on an account with recent engagement before
// putting them back (G-10 could not re-test live: the code has no live token in
// this run; `views` is the replacement for the deprecated impressions metric).
// profile_links_taps and follows_and_unfollows were added in G-10 (verify live).

/** Account-level insights: lifetime totals from the profile, plus windowed
 *  insight metrics. Best-effort per group — a metric Meta withholds or renames
 *  can't take the whole panel down with it. */
export async function fetchUserInsights(tenantId: string): Promise<IgResult<IgMetric[]>> {
  return withCred(tenantId, async (cred) => {
    const token = encodeURIComponent(cred.token);
    const out: IgMetric[] = [];
    let anyOk = false;
    let lastErr: string | undefined;
    let followers: number | undefined;

    // 1. Lifetime totals — the numbers a business owner actually recognises.
    try {
      const r = await fetch(
        `${V}/${cred.igUserId}?fields=followers_count,media_count&access_token=${token}`,
      );
      const j = await r.json();
      if (r.ok) {
        anyOk = true;
        if (typeof j?.followers_count === "number") followers = j.followers_count;
        if (typeof j?.followers_count === "number") out.push({ name: "followers", value: j.followers_count });
        if (typeof j?.media_count === "number") out.push({ name: "posts", value: j.media_count });
      } else {
        lastErr = fail("IG profile", r.status, j).error;
      }
    } catch {
      /* fall through to the insight groups */
    }

    // 2. Windowed insights, group by group.
    for (const g of USER_INSIGHT_GROUPS) {
      if (g.minFollowers !== undefined && followers !== undefined && followers < g.minFollowers) continue;
      try {
        const until = Math.floor(Date.now() / 1000);
        const window = g.windowDays ? `&since=${until - g.windowDays * 86_400}&until=${until}` : "";
        const q = `metric=${g.metrics.join(",")}&period=${g.windowDays ? "day" : g.period}${window}${g.totalValue ? "&metric_type=total_value" : ""}${g.breakdown ? `&breakdown=${g.breakdown}` : ""}`;
        const r = await fetch(`${V}/${cred.igUserId}/insights?${q}&access_token=${token}`);
        const j = await r.json();
        if (!r.ok) {
          lastErr = fail("IG user insights", r.status, j).error;
          continue;
        }
        anyOk = true;
        for (const m of (j?.data ?? []) as Array<{
          name: string;
          values?: { value: number }[];
          total_value?: {
            value?: number;
            breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[];
          };
        }>) {
          if (g.breakdown) {
            for (const res of m.total_value?.breakdowns?.[0]?.results ?? []) {
              const name = g.breakdownLabel?.(String(res.dimension_values?.[0] ?? ""));
              if (name) out.push({ name, value: res.value ?? 0 });
            }
            continue;
          }
          const value = g.totalValue ? m.total_value?.value : m.values?.[0]?.value;
          // A total_value metric Meta sent no number for is left out: a "0" tile would read as a real zero.
          if (g.totalValue && value === undefined) continue;
          out.push({ name: g.label ? g.label(m.name) : m.name, value: value ?? 0 });
        }
      } catch {
        /* keep whatever the other groups returned */
      }
    }

    if (!anyOk) return { ok: false, error: lastErr ?? "insights unavailable" };
    return { ok: true, data: out };
  });
}

/** Per-media insights (reach, likes, comments, saved, …). */
export async function fetchMediaInsights(
  tenantId: string,
  mediaId: string,
  metrics: string[] = ["reach", "likes", "comments", "saved", "shares"],
): Promise<IgResult<IgMetric[]>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(
      `${V}/${mediaId}/insights?metric=${metrics.join(",")}&access_token=${encodeURIComponent(cred.token)}`,
    );
    const j = await r.json();
    if (!r.ok) return fail("IG media insights", r.status, j);
    const data: IgMetric[] = (j?.data ?? []).map((m: { name: string; values?: { value: number }[] }) => ({
      name: m.name,
      value: m.values?.[0]?.value ?? 0,
    }));
    return { ok: true, data };
  });
}

/** One of the account's own media items (the Boost section), with its like and comment counts. */
export async function fetchMediaItem(tenantId: string, mediaId: string): Promise<IgResult<IgMedia & { igUserId: string; username?: string }>> {
  return withCred(tenantId, async (cred) => {
    // Only the connected account's own media: an id from the browser is never trusted on its own. The
    // media's "owner" id is in another id space than the stored account id (Instagram Login), so the
    // check is that the id is in the account's own recent media.
    const list = await fetch(`${V}/${cred.igUserId}/media?fields=id&limit=100&access_token=${encodeURIComponent(cred.token)}`);
    const mine = (await list.json()) as { data?: { id: string }[] };
    if (!list.ok) return fail("IG media list", list.status, mine);
    if (!(mine.data ?? []).some((m) => m.id === mediaId)) return { ok: false, error: "not this account's media" };
    const fields = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count,username";
    const r = await fetch(`${V}/${encodeURIComponent(mediaId)}?fields=${fields}&access_token=${encodeURIComponent(cred.token)}`);
    const j = (await r.json()) as IgMedia & { username?: string };
    if (!r.ok) return fail("IG media", r.status, j);
    return { ok: true, data: { ...j, igUserId: cred.igUserId } };
  });
}
