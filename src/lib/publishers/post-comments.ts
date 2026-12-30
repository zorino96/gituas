// All the comments of ONE post, read live (list_comments with `post`): the post is named by its link (an Instagram /p/ /reel/ /reels/ /tv/
// shortcode, a Facebook post, video or reel link) or by its id, found among the connected account's own posts, and its comments are read
// page by page (Graph paging) up to a cap, so a reel with 80 waiting comments is read whole and not only its first screen. Read only; a
// post that is not the connected account's own is never returned.

import { restOfList, type GraphList } from "@/lib/merchant/graph-pages";
import type { MPost } from "@/lib/merchant/types";
import { fromFb, fromIg, type IgCommentIn, type IgSelf } from "@/lib/merchant/normalize";
import { FB_V, loadFbCred } from "./facebook";
import { HOST, V, getIgCred } from "./instagram";

export type PostPlatform = "IG" | "FB";

export interface PostRef {
  /** The platform the link belongs to; null for a bare id. */
  platform: PostPlatform | null;
  /** Instagram: the post's shortcode from the link. */
  shortcode?: string;
  /** Numeric ids named by the link or given bare (a media id, a post id, a video id, "pageid_postid"). */
  ids: string[];
  /** Facebook's long "pfbid..." post tokens, which only appear in a link and are matched against the Page's own posts. */
  tokens: string[];
}

const SHORTCODE = /^[A-Za-z0-9_-]{5,30}$/;

/** A pasted link or id, understood. null when it is neither (the caller tells the model what to give). Pure. */
export function parsePostRef(input: string): PostRef | null {
  const raw = input.trim().replace(/^[<"'(]+|[>"')\s]+$/g, "");
  if (!raw) return null;
  if (/^\d{5,}(_\d{3,})?$/.test(raw)) return { platform: null, ids: [raw], tokens: [] };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|web|l|mbasic|business)\./, "");
  if (host === "instagram.com" || host === "instagr.am") {
    const m = /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{5,30})/i.exec(url.pathname);
    return m && SHORTCODE.test(m[1]) ? { platform: "IG", shortcode: m[1], ids: [], tokens: [] } : null;
  }
  if (host === "facebook.com" || host === "fb.com" || host === "fb.watch" || host === "fb.me") {
    const ids = new Set<string>();
    const tokens = new Set<string>();
    const q = url.searchParams;
    const pageParam = /^\d{5,}$/.test(q.get("id") ?? "") ? q.get("id")! : null;
    for (const key of ["story_fbid", "fbid", "v", "video_id", "post_id"]) {
      const v = q.get(key) ?? "";
      if (/^\d{5,}$/.test(v)) {
        ids.add(v);
        if (pageParam) ids.add(`${pageParam}_${v}`);
      } else if (/^pfbid[A-Za-z0-9]+$/.test(v)) tokens.add(v);
    }
    const segs = url.pathname.split("/").filter(Boolean);
    segs.forEach((seg, i) => {
      if (/^pfbid[A-Za-z0-9]+$/.test(seg)) tokens.add(seg);
      // /{page}/posts/{id}, /{page}/videos/{id}, /reel/{id}, /watch/{id}: an id right after a word that names a post.
      else if (/^\d{6,}$/.test(seg) && i > 0 && /^(posts?|videos?|reels?|permalink|photos?|watch|story|share)$/i.test(segs[i - 1])) ids.add(seg);
      else if (/^\d{6,}$/.test(seg) && i === segs.length - 1 && !ids.size) ids.add(seg);
    });
    if (!ids.size && !tokens.size) return null;
    return { platform: "FB", ids: [...ids], tokens: [...tokens] };
  }
  return null;
}

export type PostRead =
  | { ok: true; post: MPost; /** Comments read (top-level, replies not counted). */ read: number; /** More comments exist than were read. */ more: boolean }
  | { ok: false; reason: "not_connected" | "not_found" | "failed" | "no_time" };

const SAFE_ID = /^[A-Za-z0-9_.-]{3,80}$/;
const PAGE_MS = 8_000;
/** Pages of the account's own posts looked through to find a post by its link. */
const FIND_PAGES = 6;

interface Paged<T> {
  data?: T[];
  paging?: { next?: string };
}

/** Meta's refusals that a second try right away only makes worse: the hourly limits, and a token that no longer works. */
const FINAL_CODES = new Set([4, 17, 32, 190, 613]);
const RETRY_WAIT_MS = 400;
/** A page asked for again after Meta's side failed on it ("reduce the amount of data" is one of code 1's reasons): the same fields, fewer rows. */
const RETRY_LIMIT = 20;

type GraphError = { code?: unknown; error_subcode?: unknown; type?: unknown; is_transient?: unknown };
const word = (v: unknown): string => (/^[A-Za-z_]{1,40}$/.test(String(v ?? "")) ? String(v) : "-");
const num = (v: unknown): string => (typeof v === "number" ? String(v) : "-");

/** The most replies of one comment that are followed past the platform's first page of them. */
const REPLIES_MAX = 100;

/** A comment's replies, all of them while there is time: they come oldest first, so a buyer's last word may be past the first page. */
const allReplies = async <R>(list: GraphList<R> | undefined, host: string, deadline: number): Promise<R[]> =>
  list?.paging?.next ? (await restOfList<R>(list, host, REPLIES_MAX, deadline - 500)).rows : (list?.data ?? []);

/**
 * One Graph call; null when it did not answer or refused. `next` links are followed only on Graph's own host. A failure that can pass
 * (the network, a timeout, Meta's own side) is tried once more while there is time. Every failure leaves one line in the log with
 * Meta's codes and nothing else: never the address (it holds the token), never Meta's sentence, never a comment.
 */
async function graph<T>(url: string, host: string, left: () => number, step: string): Promise<Paged<T> | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.origin !== new URL(host).origin) return null;
  const platform = host === HOST ? "IG" : "FB";
  for (let attempt = 1; ; attempt++) {
    const ms = Math.min(PAGE_MS, left());
    if (ms < 1_500) return null;
    let why: string;
    let passing: boolean;
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(ms) });
      const j = (await r.json().catch(() => null)) as (Paged<T> & { error?: GraphError; id?: string }) | null;
      if (r.ok && j && !j.error) return j;
      const e: GraphError = j?.error ?? {};
      const code = typeof e.code === "number" ? e.code : 0;
      passing = r.status !== 429 && !FINAL_CODES.has(code) && (r.ok ? !j : r.status >= 500);
      if (!FINAL_CODES.has(code) && r.status !== 429 && (e.is_transient === true || code === 1 || code === 2)) passing = true;
      why = `status=${r.status} code=${num(e.code)} subcode=${num(e.error_subcode)} type=${word(e.type)}`;
      if (passing && Number(u.searchParams.get("limit")) > RETRY_LIMIT) u.searchParams.set("limit", String(RETRY_LIMIT));
    } catch (e) {
      passing = true;
      why = `network=${word((e as Error | null)?.name)} cause=${word((e as { cause?: { code?: unknown } } | null)?.cause?.code)}`;
    }
    const again = passing && attempt === 1 && left() >= RETRY_WAIT_MS + 1_500;
    console.warn(`[post-comments] ${platform} ${step} failed: ${why} try=${attempt}${again ? " retrying" : ""}`);
    if (!again) return null;
    await new Promise((done) => setTimeout(done, RETRY_WAIT_MS));
  }
}

/** Follows `paging.next` until `max` rows, no more pages, or the time is out. Reports whether more rows existed, and whether a page could not be read (`failed`: nothing was). */
async function pages<T>(first: string, host: string, max: number, left: () => number, step: string): Promise<{ rows: T[]; more: boolean; failed: boolean; cut: boolean }> {
  const rows: T[] = [];
  let url: string | undefined = first;
  while (url && rows.length < max) {
    const page: Paged<T> | null = await graph<T>(url, host, left, step);
    if (!page) return { rows, more: true, failed: rows.length === 0, cut: true };
    rows.push(...(page.data ?? []));
    url = page.paging?.next;
  }
  return { rows: rows.slice(0, max), more: !!url || rows.length > max, failed: false, cut: false };
}

interface IgMediaRaw {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  comments_count?: number;
  shortcode?: string;
}
const IG_MEDIA_FIELDS = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,shortcode";

export async function readInstagramPost(tenantId: string, ref: PostRef, o: { self: IgSelf; max: number; deadline: number }): Promise<PostRead> {
  const cred = await getIgCred(tenantId);
  if (!cred) return { ok: false, reason: "not_connected" };
  const left = () => o.deadline - Date.now() - 300;
  const tok = `access_token=${encodeURIComponent(cred.token)}`;
  let media: IgMediaRaw | null = null;
  const listed = await pages<IgMediaRaw>(`${V}/${cred.igUserId}/media?fields=${IG_MEDIA_FIELDS}&limit=50&${tok}`, HOST, FIND_PAGES * 50, left, "media");
  const mine = listed.rows;
  if (ref.shortcode) {
    const code = ref.shortcode;
    media = mine.find((m) => m.shortcode === code || (m.permalink ?? "").includes(`/${code}`)) ?? null;
  } else {
    // A bare id counts only when it is one of the account's own posts.
    media = mine.find((m) => ref.ids.includes(m.id)) ?? null;
  }
  if (!media) return { ok: false, reason: left() < 1_500 ? "no_time" : listed.cut ? "failed" : "not_found" };
  const fields = "id,text,username,from{id,username},timestamp,hidden,replies{id,text,username,from{id,username},timestamp,hidden}";
  // Graph wraps a comment's replies in { data: [...] }, and only a comment that has some carries them.
  type Raw = Omit<IgCommentIn, "replies"> & { replies?: GraphList<NonNullable<IgCommentIn["replies"]>[number]> };
  const got = await pages<Raw>(`${V}/${encodeURIComponent(media.id)}/comments?fields=${fields}&limit=50&${tok}`, HOST, o.max, left, "comments");
  // The post itself was read and has no comment at all: there is nothing to fail on.
  if (got.failed && media.comments_count !== 0) return { ok: false, reason: left() < 1_500 ? "no_time" : "failed" };
  const comments: IgCommentIn[] = [];
  for (const c of got.rows) comments.push({ ...c, replies: await allReplies(c.replies, HOST, o.deadline) });
  const post = fromIg([media], { [media.id]: comments }, o.self)[0];
  return { ok: true, post, read: got.rows.length, more: got.more && !got.failed };
}

interface FbPostRaw {
  id: string;
  message?: string;
  permalink_url?: string;
  created_time?: string;
  full_picture?: string;
  from?: { id?: string };
  comments?: { summary?: { total_count?: number } };
}
const FB_POST_FIELDS = "id,message,permalink_url,created_time,full_picture,from{id},comments.summary(true).limit(0)";

export async function readFacebookPost(tenantId: string, ref: PostRef, o: { max: number; deadline: number }): Promise<PostRead> {
  const cred = await loadFbCred(tenantId);
  if (!cred) return { ok: false, reason: "not_connected" };
  const left = () => o.deadline - Date.now() - 300;
  const tok = `access_token=${encodeURIComponent(cred.token)}`;
  const ownPost = (p: FbPostRaw) => p.id.startsWith(`${cred.pageId}_`) || p.from?.id === cred.pageId || (p.permalink_url ?? "").includes(cred.pageId);
  let found: FbPostRaw | null = null;
  let cut = false;
  // A numeric id: the Page's own post id is "pageid_postid"; a video or a reel has a plain id of its own.
  const candidates = ref.ids.flatMap((id) => (id.includes("_") ? [id] : [`${cred.pageId}_${id}`, id])).filter((id) => SAFE_ID.test(id));
  for (const id of candidates) {
    if (left() < 1_500) break;
    const one = await graph<never>(`${FB_V}/${encodeURIComponent(id)}?fields=${FB_POST_FIELDS}&${tok}`, FB_V, left, "post");
    const p = one as unknown as FbPostRaw | null;
    if (p?.id && ownPost(p)) {
      found = p;
      break;
    }
  }
  // A long "pfbid" link (or an id that did not answer): looked for among the Page's own posts by their link.
  if (!found && (ref.tokens.length || ref.ids.length)) {
    const feed = await pages<FbPostRaw>(`${FB_V}/${cred.pageId}/feed?fields=${FB_POST_FIELDS}&limit=50&${tok}`, FB_V, FIND_PAGES * 50, left, "feed");
    cut = feed.cut;
    found =
      feed.rows.find((p) => ref.tokens.some((t) => (p.permalink_url ?? "").includes(t)) || ref.ids.some((id) => p.id === id || p.id.endsWith(`_${id.split("_").pop()}`) || (p.permalink_url ?? "").includes(id.split("_").pop()!))) ?? null;
  }
  if (!found) return { ok: false, reason: left() < 1_500 ? "no_time" : cut ? "failed" : "not_found" };
  const fields = "id,message,from{id,name},created_time,is_hidden,comments.limit(25){id,message,from{id,name},created_time,is_hidden}";
  type Reply = { id: string; message?: string; from?: { id?: string; name?: string }; created_time?: string; is_hidden?: boolean };
  type Raw = Reply & { comments?: GraphList<Reply> };
  const got = await pages<Raw>(`${FB_V}/${encodeURIComponent(found.id)}/comments?fields=${fields}&filter=toplevel&order=reverse_chronological&limit=50&${tok}`, FB_V, o.max, left, "comments");
  if (got.failed && found.comments?.summary?.total_count !== 0) return { ok: false, reason: left() < 1_500 ? "no_time" : "failed" };
  const replies: Reply[][] = [];
  for (const c of got.rows) replies.push(await allReplies(c.comments, FB_V, o.deadline));
  const threads = got.rows.map((c, i) => ({
    id: c.id,
    message: c.message,
    username: c.from?.name,
    authorId: c.from?.id,
    timestamp: c.created_time,
    hidden: !!c.is_hidden,
    replies: replies[i].map((r) => ({ id: r.id, message: r.message, authorId: r.from?.id, authorName: r.from?.name, created_time: r.created_time, ...(r.is_hidden ? { hidden: true } : {}) })),
  }));
  const post = fromFb([{ id: found.id, message: found.message, permalink_url: found.permalink_url, created_time: found.created_time, full_picture: found.full_picture, comments_count: found.comments?.summary?.total_count }], { [found.id]: threads }, cred.pageId)[0];
  return { ok: true, post, read: got.rows.length, more: got.more && !got.failed };
}
