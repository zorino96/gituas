// An ad made FROM ONE OF THE SHOP'S OWN POSTS. When the owner says "this product" and the catalog has none, the product is on the shop's Facebook
// or Instagram page: that post's text is the product's facts and its picture is a scene photograph (the way the owner's own pictures reach a video).
// The post must belong to the workspace's connected accounts (it is read from them, never from an address the model wrote). This module holds the
// pure helpers (matching a post to an idea, tidying the idea, the stub kept in the spec) and the reads (posts, the picture); the callers are the
// make_video card, the chat runner and the create action.

import { isOwnBlobUrl } from "@/lib/merchant/caption";

export type PostPlatform = "FB" | "IG";

/** One of the shop's own posts, as much of it as a video needs. */
export interface SourcePost {
  id: string;
  platform: PostPlatform;
  caption: string;
  /** The post's picture (a video post's cover), when it has one. */
  imageUrl?: string;
  permalink?: string;
  createdAt?: string;
}

/** What is kept in the video's spec stub (`post`): the facts the script is written from, and the stored copy of the picture. */
export interface SourcePostStub {
  id: string;
  platform: PostPlatform;
  /** The post's text, tidied and cut to POST_FACTS_MAX. */
  text: string;
  link?: string;
  /** The picture, copied into this workspace's own storage (a JPEG): the renderer reads only those. */
  photo?: string;
}

/** The most of a post's text the writer is given. */
export const POST_FACTS_MAX = 700;
/** How many of the latest posts are read to find a post by its words (the explicit id is looked for among more). */
export const AUTO_POSTS = 20;
export const FIND_POSTS = 50;

const chars = (s: string): string[] => Array.from(s);

/** A post's text as the writer reads it: no links, one space between words, cut to POST_FACTS_MAX characters. */
export function postFactsOf(caption: string | null | undefined): string {
  const flat = (caption ?? "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  return chars(flat).slice(0, POST_FACTS_MAX).join("").trim();
}

// ---- the idea: the subject only, never how the video is delivered -------------------------------------------------------------------------

// Every video has a voice: "with voice" says nothing about the product. A trailing phrase of that kind is cut from an ad's idea.
const VOICE_PHRASE =
  "(?:(?:بە|به|لەگەڵ)\\s*دەنگ(?:ەوە|ی|دار)?|بەدەنگ(?:ەوە)?|بالصوت|بصوت|مع\\s+(?:ال)?صوت|with(?:\\s+(?:a|the|my|our|kurdish))?\\s+(?:voice(?:[\\s-]?over)?|sound|audio)|voice[\\s-]?over)";
const TRAILING_VOICE = new RegExp(`[\\s,،؛;:.!\\-–—]*(?:(?:و|and)\\s*)?${VOICE_PHRASE}[\\s.!،,]*$`, "iu");

/** The idea of an ad without a trailing voice phrase ("، بە دەنگەوە", "with voice", "بالصوت"); the idea is kept as it was when nothing else would be left. */
export function stripVoicePhrase(idea: string): string {
  let out = idea.trim();
  for (let i = 0; i < 3; i++) {
    const next = out.replace(TRAILING_VOICE, "").trim();
    if (next === out) break;
    out = next;
  }
  return chars(out).length >= 3 ? out : idea.trim();
}

// ---- matching an idea to a post -----------------------------------------------------------------------------------------------------

/** Arabic and Sorani letters that people type either way, folded to one; diacritics and the tatweel are removed; Latin is lowercased. */
export function normalizeWords(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[ً-ٰٟـۖ-ۭ]/g, "")
    .replace(/[يىئ]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[هةۀ]/g, "ە")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ڕ/g, "ر")
    .replace(/ڵ/g, "ل")
    .replace(/ێ/g, "ی")
    .replace(/ۆ/g, "و")
    .replace(/ڤ/g, "ف")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase();
}

/** Words that say nothing about WHAT the product is (articles, video words, the delivery words); folded the same way as the text. */
const COMMON_RAW = [
  "بۆ", "لە", "بە", "و", "ئەم", "ئەو", "ی", "ـی", "یە", "ئەمە", "ئەوە", "لەگەڵ", "وەک", "یان", "هەر", "هیچ", "من", "تۆ", "ئێمە", "کە",
  "دەنگ", "دەنگەوە", "بەدەنگ", "بەدەنگەوە", "ڤیدیۆ", "ڤیدیو", "ڕیکلام", "ریکلام", "ڕیکلامی", "بەرهەم", "بەرهەمە", "بەرهەمی", "کاڵا", "شت", "کورت", "کورتە", "دروست", "بکە", "بکەن", "بۆم", "بۆمان",
  "في", "من", "على", "الى", "إلى", "عن", "مع", "هذا", "هذه", "ذلك", "فيديو", "اعلان", "إعلان", "صوت", "بالصوت", "بصوت", "منتج", "المنتج",
  "the", "a", "an", "of", "for", "with", "and", "this", "that", "my", "our", "about", "make", "video", "videos", "ad", "ads", "advert", "voice", "voiceover", "product", "kurdish", "please",
];
const COMMON = new Set(COMMON_RAW.map((w) => normalizeWords(w)));

/** The meaningful words of a text: at least three letters, not a common word, each once. */
export function meaningfulWords(text: string): string[] {
  const words = normalizeWords(text)
    .replace(/https?:\/\/\S+/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => chars(w).length >= 3 && !COMMON.has(w));
  return [...new Set(words)];
}

/** Two words are the same word when they are equal, or when the shorter (4 letters or more: a 3-letter stem such as مال would also be مالیات) starts the longer by at most 3 letters (a Sorani suffix: تابلۆ / تابلۆی / تابلۆکە). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return chars(s).length >= 4 && l.startsWith(s) && l.length - s.length <= 3;
}

/** How many of the idea's meaningful words the post's caption has. */
export function sharedWords(idea: string, caption: string): number {
  const have = meaningfulWords(caption);
  return meaningfulWords(idea).filter((w) => have.some((h) => sameWord(w, h))).length;
}

/**
 * The post whose text best matches the idea by meaningful words: at least one shared word, the most shared words wins, a tie goes to the
 * newest post. No match (or an idea of nothing but common words) = null.
 */
export function matchPost(idea: string, posts: readonly SourcePost[]): SourcePost | null {
  if (!meaningfulWords(idea).length) return null;
  let best: { post: SourcePost; score: number; at: number } | null = null;
  for (const post of posts) {
    const score = sharedWords(idea, post.caption);
    if (score < 1) continue;
    const at = Date.parse(post.createdAt ?? "") || 0;
    if (!best || score > best.score || (score === best.score && at > best.at)) best = { post, score, at };
  }
  return best?.post ?? null;
}

// ---- reading the shop's own posts ---------------------------------------------------------------------------------------------------

export interface OwnPosts {
  posts: SourcePost[];
  /** Every platform that was asked failed (nothing could be read, which is not the same as "no posts"). */
  failed: boolean;
}

const cache = new Map<string, { at: number; limit: number; value: OwnPosts }>();
const CACHE_MS = 90_000;
/** For the tests: forget the posts read before. */
export function forgetOwnPosts(): void {
  cache.clear();
}

/** A promise that gives `fallback` when it is not done in `ms` (the read goes on in the background, its answer is dropped). */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), Math.max(0, ms));
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * The latest posts of the workspace's connected Facebook Page and Instagram account, newest first (the connected accounts only: nothing else
 * can be read). Held to `budgetMs`; a read that does not finish in time counts as failed.
 */
export async function loadOwnPosts(tenantId: string, limit: number, budgetMs: number): Promise<OwnPosts> {
  const hit = cache.get(tenantId);
  if (hit && hit.limit >= limit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const read = async (): Promise<OwnPosts> => {
    const [{ fetchPagePosts }, { fetchMedia }] = await Promise.all([import("@/lib/publishers/facebook-engage"), import("@/lib/publishers/instagram-engage")]);
    const [fb, ig] = await Promise.all([
      fetchPagePosts(tenantId, limit).catch(() => null),
      fetchMedia(tenantId, limit).catch(() => null),
    ]);
    const posts: SourcePost[] = [];
    for (const p of fb?.ok ? (fb.data ?? []) : []) {
      posts.push({ id: p.id, platform: "FB", caption: p.message ?? "", imageUrl: p.full_picture, permalink: p.permalink_url, createdAt: p.created_time });
    }
    for (const m of ig?.ok ? (ig.data ?? []) : []) {
      posts.push({
        id: m.id,
        platform: "IG",
        caption: m.caption ?? "",
        imageUrl: m.media_type === "VIDEO" ? m.thumbnail_url : m.media_url ?? m.thumbnail_url,
        permalink: m.permalink,
        createdAt: m.timestamp,
      });
    }
    posts.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    // "Not connected" is not a failure of the read: a shop with only one of the two accounts is the usual case.
    const answered = [fb, ig].filter((r) => r?.ok).length;
    const notConnected = [fb, ig].filter((r) => r && !r.ok && /not connected/i.test(r.error ?? "")).length;
    return { posts, failed: answered === 0 && notConnected < 2 };
  };
  const value = await within(read(), budgetMs, { posts: [], failed: true } as OwnPosts);
  if (!value.failed) cache.set(tenantId, { at: Date.now(), limit, value });
  return value;
}

/** Whether a post id the model gave is this post's id (a Facebook id is "pageid_postid": the part after the underscore is accepted too). */
export function sameId(given: string, id: string): boolean {
  const g = given.trim();
  return !!g && (g === id || (id.includes("_") && id.endsWith(`_${g}`)));
}

export type Resolved = { ok: true; post: SourcePost | null; auto: boolean } | { ok: false; reason: "notFound" | "unreadable" };

/**
 * The post an ad is made from.
 *  - `postId` given: it must be one of the connected accounts' latest posts (else notFound; nothing could be read = unreadable).
 *  - no `postId`, an ad with no product and no picture of the owner's: the latest posts are read and the one that best matches the idea is
 *    taken; none matching, or a read that fails or is too slow, is no post (the video is made as it always was).
 *  - anything else: no post.
 */
export async function resolveVideoPost(o: {
  tenantId: string;
  idea: string;
  postId?: string | null;
  kind: "ad" | "story";
  hasProduct: boolean;
  hasPictures: boolean;
  /** The time the read may take (ms). */
  budgetMs: number;
}): Promise<Resolved> {
  const postId = o.postId?.trim();
  if (postId) {
    // The posts read a moment ago (by the card, or by the match) are not read again.
    const seen = cache.get(o.tenantId);
    const known = seen && Date.now() - seen.at < CACHE_MS ? seen.value.posts.find((p) => sameId(postId, p.id)) : undefined;
    if (known) return { ok: true, post: known, auto: false };
    const { posts, failed } = await loadOwnPosts(o.tenantId, FIND_POSTS, Math.max(o.budgetMs, 2_000));
    const found = posts.find((p) => sameId(postId, p.id));
    if (found) return { ok: true, post: found, auto: false };
    return { ok: false, reason: failed ? "unreadable" : "notFound" };
  }
  if (o.kind !== "ad" || o.hasProduct || o.hasPictures || o.budgetMs < 1_500) return { ok: true, post: null, auto: false };
  const { posts } = await loadOwnPosts(o.tenantId, AUTO_POSTS, o.budgetMs);
  const hit = matchPost(o.idea, posts);
  return { ok: true, post: hit, auto: !!hit };
}

// ---- the picture ---------------------------------------------------------------------------------------------------------------------

const PICTURE_HOSTS = /(^|\.)(fbcdn\.net|cdninstagram\.com|facebook\.com|fbsbx\.com|instagram\.com)$/i;
const PICTURE_MAX_BYTES = 12 * 1024 * 1024;

/**
 * The post's picture copied into this workspace's own storage as a JPEG (the renderer and the director read only the workspace's own pictures);
 * the same post always lands in the same file. Null when the post has none or it cannot be read (the video is then made from the text alone).
 */
export async function importPostPhoto(tenantId: string, post: SourcePost): Promise<string | null> {
  try {
    if (!post.imageUrl) return null;
    const u = new URL(post.imageUrl);
    if (u.protocol !== "https:" || !PICTURE_HOSTS.test(u.hostname)) return null;
    const res = await fetch(u, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > PICTURE_MAX_BYTES) return null;
    const raw = Buffer.from(await res.arrayBuffer());
    if (!raw.length || raw.length > PICTURE_MAX_BYTES) return null;
    const { default: sharp } = await import("sharp");
    const jpeg = await sharp(raw, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 1080, height: 1920, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    const { put } = await import("@/lib/storage");
    const safe = `${post.platform}-${post.id.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 80);
    const stored = await put(`merchant/${tenantId}/advideo-post/${safe}.jpg`, jpeg, { access: "public", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true });
    return stored.url;
  } catch {
    return null;
  }
}

/** The stub as it is kept in a video's spec (and read back): only what is valid; the picture only when it is this workspace's own. Never throws. */
export function sourcePostStubOf(raw: unknown, tenantId: string): SourcePostStub | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim().slice(0, 120) : "";
  const platform = r.platform === "FB" || r.platform === "IG" ? r.platform : null;
  const text = typeof r.text === "string" ? chars(r.text.trim()).slice(0, POST_FACTS_MAX).join("") : "";
  const photo0 = typeof r.photo === "string" && isOwnBlobUrl(r.photo, tenantId) ? r.photo : undefined;
  if (!id || !platform || (!text && !photo0)) return null;
  const link = typeof r.link === "string" && /^https:\/\//i.test(r.link) ? r.link.slice(0, 500) : undefined;
  return { id, platform, text, ...(link ? { link } : {}), ...(photo0 ? { photo: photo0 } : {}) };
}

/** The post as the stub keeps it (text tidied and cut; the picture is added by the caller once it is stored). */
export function stubOfPost(post: SourcePost, photo?: string | null): SourcePostStub | null {
  const text = postFactsOf(post.caption);
  if (!text && !photo) return null;
  return { id: post.id, platform: post.platform, text, ...(post.permalink ? { link: post.permalink } : {}), ...(photo ? { photo } : {}) };
}

/** A short excerpt of the post's text for a card or a sentence: one line, at most `max` characters. */
export function excerptOf(text: string, max = 70): string {
  const one = text.replace(/\s+/g, " ").replace(/["«»]/g, "").trim();
  const c = chars(one);
  return c.length > max ? `${c.slice(0, max).join("").trim()}…` : one;
}
