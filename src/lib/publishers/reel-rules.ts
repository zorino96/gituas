// ---------------------------------------------------------------------------
//  Facebook Reels: the rules of when a video goes out as a Reel (POST /{page-id}/video_reels)
// ---------------------------------------------------------------------------
//
//  Platform facts (developers.facebook.com/docs/video-api/guides/reels-publishing, read 2026-12-06):
//    - 9:16 vertical, 3 to 90 seconds, at least 540x960, H.264/H.265 MP4;
//    - 30 API-published Reels per Page per rolling 24 hours (the API has no endpoint to read the count: Meta says to keep our own);
//    - the three calls are start -> upload (hosted file_url) -> finish; the finish call takes video_state PUBLISHED / DRAFT / SCHEDULED
//      and is_ai_generated; afterwards GET /{video-id}?fields=status says how processing and publishing went.
//  The flow itself lives in facebook.ts (it shares that file's Graph helpers); this file holds the decisions, which are pure
//  (the browser composer imports them too, so nothing here may touch the database: the count of today's Reels is in facebook-reel.ts).

import type { VideoInfo } from "./mp4-probe";

/** Which kind of Facebook video a post asks for: AUTO picks a Reel for a vertical 3-90 s video; REEL insists; VIDEO is the plain /videos post. */
export type FbVideoFormat = "AUTO" | "REEL" | "VIDEO";

export function isFbVideoFormat(v: unknown): v is FbVideoFormat {
  return v === "AUTO" || v === "REEL" || v === "VIDEO";
}

export const REEL_MIN_SEC = 3;
export const REEL_MAX_SEC = 90;
export const REEL_MIN_WIDTH = 540;
export const REEL_MIN_HEIGHT = 960;
/** Reels published through the API per Page per rolling 24 hours. */
export const REEL_DAILY_LIMIT = 30;
/** Width / height of a vertical video: 9:16 is 0.5625; anything from a bit taller to clearly narrower-than-4:5 counts as a Reel shape. */
const REEL_RATIO_MIN = 0.4;
const REEL_RATIO_MAX = 0.65;

/** Facebook's kill switch for the whole feature: FB_REELS=0 sends every video the old way. */
export function reelsEnabled(): boolean {
  return process.env.FB_REELS !== "0";
}

export type ReelFit = { fits: true } | { fits: false; reason: "shape" | "short" | "long" | "small" };

/** Does a video with these facts meet the Reel rules? `info` must be known; an unknown video is decided by the caller. */
export function reelFit(info: VideoInfo): ReelFit {
  const ratio = info.width / info.height;
  if (!(ratio >= REEL_RATIO_MIN && ratio <= REEL_RATIO_MAX)) return { fits: false, reason: "shape" };
  if (info.durationSec !== undefined) {
    if (info.durationSec < REEL_MIN_SEC - 0.05) return { fits: false, reason: "short" };
    if (info.durationSec > REEL_MAX_SEC + 0.05) return { fits: false, reason: "long" };
  }
  if (info.width < REEL_MIN_WIDTH || info.height < REEL_MIN_HEIGHT) return { fits: false, reason: "small" };
  return { fits: true };
}

/** The sentence for a video that cannot be a Reel (shown only when a Reel was asked for explicitly; AUTO quietly posts a normal video). */
export function reelRefusal(reason: Exclude<ReelFit, { fits: true }>["reason"]): string {
  switch (reason) {
    case "shape":
      return "A Facebook Reel must be a vertical 9:16 video.";
    case "short":
      return `A Facebook Reel must be at least ${REEL_MIN_SEC} seconds long.`;
    case "long":
      return `A Facebook Reel can be at most ${REEL_MAX_SEC} seconds long.`;
    case "small":
      return `A Facebook Reel needs a video of at least ${REEL_MIN_WIDTH}x${REEL_MIN_HEIGHT} pixels.`;
  }
}

export interface ReelStatus {
  /** error: Facebook gave up on it; live: published (or accepted for a later time); working: still being processed. */
  state: "error" | "live" | "working";
  detail?: string;
}

/**
 * Reads the answer of GET /{video-id}?fields=status. The shape is documented as
 * status.{video_status, processing_phase.status, publishing_phase.{status, publish_status}}; anything unreadable is "working":
 * the finish call already said success, so an unclear status never turns a Reel into a failure.
 */
export function readReelStatus(answer: unknown): ReelStatus {
  const s = (answer as { status?: Record<string, unknown> } | null)?.status;
  if (!s || typeof s !== "object") return { state: "working" };
  const phase = (k: string) => (s[k] && typeof s[k] === "object" ? (s[k] as Record<string, unknown>) : {});
  const processing = phase("processing_phase");
  const publishing = phase("publishing_phase");
  const video = typeof s.video_status === "string" ? s.video_status : "";
  const err = (o: Record<string, unknown>) => (o.error ? JSON.stringify(o.error).slice(0, 200) : undefined);
  if (video === "error" || video === "upload_failed" || video === "expired" || processing.status === "error" || publishing.publish_status === "error") {
    return { state: "error", detail: err(processing) ?? err(publishing) ?? (video || "error") };
  }
  if (publishing.publish_status === "published" || publishing.publish_status === "scheduled" || publishing.publish_status === "draft") return { state: "live" };
  return { state: "working" };
}
