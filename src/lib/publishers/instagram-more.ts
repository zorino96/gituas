// Instagram, Batch 2 (G-40 to G-45): the shop's own comment on a post, comments switched on or off, accounts that tagged or mentioned the shop,
// Story numbers, the hours followers are online, and the profile with a check of the bio. Instagram API with Instagram Login, the same token and
// host as the publisher (./instagram). Every function returns { ok, data | error } and never throws; a Graph error keeps its code and message so
// the caller can say it in plain words. Nothing here needs a scope the shop has not granted:
//   instagram_business_basic (profile, tags, stories), instagram_business_manage_comments (comments, mentions), instagram_business_manage_insights.
import { getIgCred, V, type IgCred } from "./instagram";

export interface IgResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  /** Meta's error code, when Meta sent one. */
  code?: number;
}

const TIMEOUT_MS = 15_000;

async function withCred<T>(tenantId: string, fn: (cred: IgCred) => Promise<IgResult<T>>): Promise<IgResult<T>> {
  const cred = await getIgCred(tenantId);
  if (!cred) return { ok: false, error: "Instagram not connected (or token expired — reconnect)" };
  try {
    return await fn(cred);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Instagram request failed" };
  }
}

function fail(prefix: string, status: number, body: unknown): IgResult<never> {
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const code = typeof error?.code === "number" ? error.code : undefined;
  return { ok: false, error: `${prefix} ${status}: ${JSON.stringify(error ?? body).slice(0, 250)}`, ...(code !== undefined ? { code } : {}) };
}

const get = (cred: IgCred, path: string, query: Record<string, string> = {}) =>
  fetch(`${V}/${path}?${new URLSearchParams({ ...query, access_token: cred.token }).toString()}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
const post = (cred: IgCred, path: string, form: Record<string, string>) =>
  fetch(`${V}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...form, access_token: cred.token }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

// --- the owner's own comment, comments on or off (G-40, G-41) ---------------------------------------------------------------------------

/** A new top-level comment by the account on one of its own posts (the "first comment" with the hashtags or the price). There is no way to pin it. */
export async function commentOnMedia(tenantId: string, mediaId: string, text: string): Promise<IgResult<{ id: string }>> {
  return withCred(tenantId, async (cred) => {
    const r = await post(cred, `${encodeURIComponent(mediaId)}/comments`, { message: text.slice(0, 2200) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) return fail("IG comment", r.status, j);
    return { ok: true, data: { id: String(j.id) } };
  });
}

/** Switches comments on or off for one of the account's posts. */
export async function setCommentsEnabled(tenantId: string, mediaId: string, enabled: boolean): Promise<IgResult<true>> {
  return withCred(tenantId, async (cred) => {
    const r = await post(cred, encodeURIComponent(mediaId), { comment_enabled: String(enabled) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.success === false) return fail("IG comment_enabled", r.status, j);
    return { ok: true, data: true };
  });
}

// --- tags and mentions (G-42) ---------------------------------------------------------------------------------------------------------

export interface IgTag {
  id: string;
  username?: string;
  caption?: string;
  mediaType?: string;
  permalink?: string;
  timestamp?: string;
  likeCount?: number;
  commentsCount?: number;
}

/** The posts of other accounts where this account was tagged (newest first). Mentions inside a Story are not delivered by Instagram. */
export async function fetchTags(tenantId: string, limit = 15): Promise<IgResult<IgTag[]>> {
  const n = Math.max(1, Math.min(50, Math.floor(limit) || 15));
  return withCred(tenantId, async (cred) => {
    const r = await get(cred, `${cred.igUserId}/tags`, { fields: "id,username,caption,media_type,permalink,timestamp,like_count,comments_count", limit: String(n) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return fail("IG tags", r.status, j);
    const rows = (Array.isArray(j?.data) ? j.data : []) as Record<string, unknown>[];
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    const num = (v: unknown) => (typeof v === "number" ? v : undefined);
    return {
      ok: true,
      data: rows.map((m) => ({
        id: String(m.id),
        username: str(m.username),
        caption: str(m.caption),
        mediaType: str(m.media_type),
        permalink: str(m.permalink),
        timestamp: str(m.timestamp),
        likeCount: num(m.like_count),
        commentsCount: num(m.comments_count),
      })),
    };
  });
}

/**
 * A public comment from this account on a post or comment that @mentioned it (POST /{ig-user-id}/mentions). Give the media (a post whose
 * caption mentions the account) or the comment (a comment that mentions it), never both.
 */
export async function replyToMention(tenantId: string, target: { mediaId?: string; commentId?: string }, message: string): Promise<IgResult<{ id?: string }>> {
  if (!!target.mediaId === !!target.commentId) return { ok: false, error: "Give exactly one of the post and the comment." };
  return withCred(tenantId, async (cred) => {
    const r = await post(cred, `${cred.igUserId}/mentions`, {
      ...(target.mediaId ? { media_id: target.mediaId } : { comment_id: target.commentId as string }),
      message: message.slice(0, 2200),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return fail("IG mention reply", r.status, j);
    return { ok: true, data: { id: j?.id ? String(j.id) : undefined } };
  });
}

// --- Story numbers (G-43) ------------------------------------------------------------------------------------------------------------------

export interface IgStory {
  id: string;
  kind?: string;
  permalink?: string;
  timestamp?: string;
  /** Numbers Instagram sent; a number it did not send is missing, never 0. */
  metrics: Record<string, number>;
  /** ok: numbers read. low: Instagram sends nothing while a number is under 5. unavailable: Instagram refused the numbers. */
  status: "ok" | "low" | "unavailable";
}

export const STORY_METRICS = ["reach", "replies", "shares", "total_interactions", "follows", "profile_visits", "views", "navigation"] as const;
/** What a Story that rejects the full list is asked for instead. */
const STORY_CORE = ["reach", "replies", "views"] as const;
const MAX_STORIES = 25;

/** Turns an insights answer into named numbers; navigation (an object of taps) is summed; a metric with no number is left out. */
export function storyMetricsFrom(json: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const rows = (json as { data?: { name?: string; values?: { value?: unknown }[]; total_value?: { value?: unknown } }[] })?.data ?? [];
  for (const r of rows) {
    if (!r?.name) continue;
    const raw = r.values?.[0]?.value ?? r.total_value?.value;
    if (typeof raw === "number" && Number.isFinite(raw)) out[r.name] = raw;
    else if (raw && typeof raw === "object") {
      const sum = Object.values(raw as Record<string, unknown>).reduce<number>((a, v) => a + (typeof v === "number" ? v : 0), 0);
      out[r.name] = sum;
    }
  }
  return out;
}

/** The account's live Stories (Instagram keeps them 24 hours) with their numbers. */
export async function fetchStoryInsights(tenantId: string): Promise<IgResult<IgStory[]>> {
  return withCred(tenantId, async (cred) => {
    const r = await get(cred, `${cred.igUserId}/stories`, { fields: "id,media_type,media_product_type,permalink,timestamp", limit: String(MAX_STORIES) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return fail("IG stories", r.status, j);
    const rows = (Array.isArray(j?.data) ? j.data : []) as Record<string, unknown>[];
    const readStory = async (m: Record<string, unknown>): Promise<IgStory> => {
      const base = { id: String(m.id), kind: typeof m.media_type === "string" ? m.media_type : undefined, permalink: typeof m.permalink === "string" ? m.permalink : undefined, timestamp: typeof m.timestamp === "string" ? m.timestamp : undefined };
      for (const metrics of [STORY_METRICS, STORY_CORE]) {
        try {
          const ir = await get(cred, `${encodeURIComponent(String(m.id))}/insights`, { metric: metrics.join(",") });
          const ij = await ir.json().catch(() => ({}));
          if (ir.ok) return { ...base, metrics: storyMetricsFrom(ij), status: "ok" };
          // Error 10: Instagram sends no numbers for a Story while they are under 5.
          if ((ij as { error?: { code?: number } })?.error?.code === 10) return { ...base, metrics: {}, status: "low" };
        } catch {
          /* try the shorter list */
        }
      }
      return { ...base, metrics: {}, status: "unavailable" };
    };
    return { ok: true, data: await Promise.all(rows.slice(0, MAX_STORIES).map(readStory)) };
  });
}

// --- the best time to post (G-44) ---------------------------------------------------------------------------------------------------------

export interface IgOnlineHours {
  /** Followers online per hour of the day, averaged over the days Instagram sent (index 0 to 23). */
  perHour: number[];
  /** The three best hours, best first. */
  best: number[];
  days: number;
}

/** online_followers: values are { "0": n, ... "23": n } per day. Returns null when no hour has a number. */
export function onlineHoursFrom(json: unknown): IgOnlineHours | null {
  const values = (json as { data?: { values?: { value?: unknown }[] }[] })?.data?.[0]?.values ?? [];
  const sum = new Array<number>(24).fill(0);
  let days = 0;
  for (const v of values) {
    const hours = v?.value;
    if (!hours || typeof hours !== "object") continue;
    let any = false;
    for (let h = 0; h < 24; h++) {
      const n = (hours as Record<string, unknown>)[String(h)];
      if (typeof n === "number" && Number.isFinite(n)) {
        sum[h] += n;
        any = true;
      }
    }
    if (any) days++;
  }
  if (!days) return null;
  const perHour = sum.map((n) => Math.round(n / days));
  const best = perHour
    .map((n, h) => ({ n, h }))
    .sort((a, b) => b.n - a.n || a.h - b.h)
    .slice(0, 3)
    .map((x) => x.h);
  return { perHour, best, days };
}

/** When the account's followers are online. Instagram may not offer this metric on every account (fewer than 100 followers, or the login type). */
export async function fetchOnlineFollowers(tenantId: string): Promise<IgResult<IgOnlineHours>> {
  return withCred(tenantId, async (cred) => {
    const r = await get(cred, `${cred.igUserId}/insights`, { metric: "online_followers", period: "lifetime" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return fail("IG online_followers", r.status, j);
    const hours = onlineHoursFrom(j);
    return hours ? { ok: true, data: hours } : { ok: false, error: "IG online_followers: Instagram sent no hours" };
  });
}

// --- the profile and a check of the bio (G-45) ------------------------------------------------------------------------------------------

export interface IgProfile {
  username?: string;
  name?: string;
  biography?: string;
  website?: string;
  followers?: number;
  following?: number;
  posts?: number;
  pictureUrl?: string;
}

/** The account's own public profile. It cannot be edited through the API. */
export async function fetchProfile(tenantId: string): Promise<IgResult<IgProfile>> {
  return withCred(tenantId, async (cred) => {
    const r = await get(cred, "me", { fields: "username,name,biography,website,followers_count,follows_count,media_count,profile_picture_url" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return fail("IG profile", r.status, j);
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
    const num = (v: unknown) => (typeof v === "number" ? v : undefined);
    return {
      ok: true,
      data: { username: str(j.username), name: str(j.name), biography: str(j.biography), website: str(j.website), followers: num(j.followers_count), following: num(j.follows_count), posts: num(j.media_count), pictureUrl: str(j.profile_picture_url) },
    };
  });
}

const EASTERN = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";
const toLatinDigits = (s: string): string => s.replace(/[٠-٩۰-۹]/g, (d) => String(EASTERN.includes(d) ? EASTERN.indexOf(d) : PERSIAN.indexOf(d)));

export interface BioCheck {
  hasPhone: boolean;
  hasLink: boolean;
  /** The ways a buyer can reach the shop from the profile: phone, link in the bio, website field. */
  missing: ("phone_or_order_link" | "website")[];
}

/** Does the profile give a buyer a way to order? A phone number (7 or more digits), or a link (the website field, wa.me, a URL in the bio). */
export function checkBio(p: Pick<IgProfile, "biography" | "website">): BioCheck {
  const bio = toLatinDigits(p.biography ?? "");
  const hasPhone = (bio.match(/(?:\+|00)?\d[\d\s().-]{5,}\d/g) ?? []).some((run) => run.replace(/\D/g, "").length >= 7);
  const hasLink = !!p.website || /(https?:\/\/|wa\.me|t\.me|linktr\.ee|www\.)/i.test(bio);
  return { hasPhone, hasLink, missing: [...(!hasPhone && !hasLink ? (["phone_or_order_link"] as const) : []), ...(!p.website ? (["website"] as const) : [])] };
}
