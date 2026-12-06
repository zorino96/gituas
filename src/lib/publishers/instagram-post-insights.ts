// G-12: how each recent Instagram post did ("which post sold?"). Reads GET /{media-id}/insights with the
// instagram_business_manage_insights permission the shop already granted. Metric rules from Meta's media insights
// reference: feed posts have views, reach, saved, shares, likes, comments, follows and profile_visits; reels have the
// same minus follows and profile_visits, plus ig_reels_avg_watch_time (milliseconds); carousel albums have no
// insights at all (so they are shown as "not available", never as zero); impressions and plays are deprecated and
// never requested. A metric Meta sends nothing for is left out, not shown as 0.

import { getIgCred, V } from "./instagram";
import { fetchMedia, type IgMedia, type IgResult } from "./instagram-engage";

export type PostKind = "feed" | "reel" | "carousel" | "story" | "other";

export interface PostMetrics {
  views?: number;
  reach?: number;
  saved?: number;
  shares?: number;
  likes?: number;
  comments?: number;
  follows?: number;
  profile_visits?: number;
  /** Reels only: average watch time in seconds (Meta sends milliseconds). */
  avg_watch_seconds?: number;
}

export type PostStatus = "ok" | "carousel" | "failed";

export interface PostPerformance {
  id: string;
  kind: PostKind;
  caption: string;
  permalink?: string;
  thumbnailUrl?: string;
  timestamp?: string;
  status: PostStatus;
  metrics: PostMetrics;
}

export const FEED_METRICS = ["views", "reach", "saved", "shares", "likes", "comments", "follows", "profile_visits"] as const;
export const REEL_METRICS = ["views", "reach", "saved", "shares", "likes", "comments", "ig_reels_avg_watch_time"] as const;
/** What older posts and any post that rejects the full list are asked for instead. */
export const CORE_METRICS = ["views", "reach", "saved", "shares"] as const;

/** At most this many posts are read (one insights call each). */
export const MAX_POSTS = 12;

export function postKind(m: Pick<IgMedia, "media_type" | "media_product_type">): PostKind {
  if (m.media_type === "CAROUSEL_ALBUM") return "carousel";
  if (m.media_product_type === "STORY") return "story";
  if (m.media_product_type === "REELS") return "reel";
  if (m.media_product_type === "FEED" || m.media_type === "IMAGE" || m.media_type === "VIDEO") return "feed";
  return "other";
}

/** The metrics to ask Meta for on this kind of post, or null when it has no insights. */
export function metricsFor(kind: PostKind): readonly string[] | null {
  if (kind === "feed") return FEED_METRICS;
  if (kind === "reel") return REEL_METRICS;
  return null;
}

/** Turns a /{media-id}/insights answer into named numbers; a metric with no value is skipped. */
export function parseMetrics(json: unknown): PostMetrics {
  const out: PostMetrics = {};
  const rows = (json as { data?: { name?: string; values?: { value?: unknown }[]; total_value?: { value?: unknown } }[] })?.data ?? [];
  for (const r of rows) {
    const raw = r.values?.[0]?.value ?? r.total_value?.value;
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    switch (r.name) {
      case "views":
      case "reach":
      case "saved":
      case "shares":
      case "likes":
      case "comments":
      case "follows":
      case "profile_visits":
        out[r.name] = raw;
        break;
      case "ig_reels_avg_watch_time":
        out.avg_watch_seconds = Math.round(raw / 100) / 10;
        break;
    }
  }
  return out;
}

async function readOne(token: string, mediaId: string, metrics: readonly string[]): Promise<PostMetrics | null> {
  try {
    const r = await fetch(`${V}/${encodeURIComponent(mediaId)}/insights?metric=${metrics.join(",")}&access_token=${encodeURIComponent(token)}`);
    if (!r.ok) return null;
    return parseMetrics(await r.json());
  } catch {
    return null;
  }
}

/** The last posts of the connected Instagram account with their numbers, newest first. */
export async function fetchPostPerformance(tenantId: string, limit = 8): Promise<IgResult<PostPerformance[]>> {
  const n = Math.max(1, Math.min(MAX_POSTS, Math.floor(limit) || 8));
  const list = await fetchMedia(tenantId, n);
  if (!list.ok) return { ok: false, error: list.error };
  const cred = await getIgCred(tenantId);
  if (!cred) return { ok: false, error: "Instagram not connected (or token expired — reconnect)" };
  const posts = await Promise.all(
    (list.data ?? []).map(async (m): Promise<PostPerformance> => {
      const kind = postKind(m);
      const base = {
        id: m.id,
        kind,
        caption: m.caption ?? "",
        permalink: m.permalink,
        thumbnailUrl: m.thumbnail_url ?? (m.media_type === "IMAGE" ? m.media_url : undefined),
        timestamp: m.timestamp,
      };
      const wanted = metricsFor(kind);
      if (!wanted) return { ...base, status: kind === "carousel" ? "carousel" : "failed", metrics: {} };
      // The full list first; a post Meta rejects it for (older media, a metric not offered) gets the core list.
      const full = await readOne(cred.token, m.id, wanted);
      const got = full ?? (await readOne(cred.token, m.id, CORE_METRICS));
      return { ...base, status: got ? "ok" : "failed", metrics: got ?? {} };
    }),
  );
  return { ok: true, data: posts };
}
