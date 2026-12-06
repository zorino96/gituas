// The rules of a carousel / multi-media post: one post with 2 to 10 pictures and/or videos, in order.
// One place for them, because publishing, scheduling, the scheduled-post cron and the TikTok hand-off page must read a list and
// refuse it the same way. A list of one is just a single post (every older caller and stored post has no list at all).
//
//   Instagram  carousel: 2-10 items, pictures and videos mixed.
//   Facebook   Page post with several photos: pictures only (a video cannot share a Page feed post).
//   TikTok     photo post: pictures only.
//   YouTube    one video only.
//   Story      exactly one item (src/lib/merchant/story.ts).
// One overall limit for every platform, so the rule stays simple: at most 10 items.

import type { Dict } from "@/lib/i18n/ckb";

/** The most files in one post, whatever the platform (TikTok alone could take 35). */
export const CAROUSEL_MAX = 10;

/** One picture or video of a post. */
export interface PublishMedia {
  url: string;
  pathname: string;
  type: "IMAGE" | "VIDEO";
  durationSec?: number;
}

/** The text a carousel refusal needs: a slice of the `actions.publish` dictionary section. */
export type CarouselWords = Pick<
  Dict["actions"]["publish"],
  "carouselTooMany" | "carouselNoYoutube" | "carouselFbPhotosOnly" | "carouselTtPhotosOnly" | "carouselNoNews" | "badFile"
>;

function isMediaItem(v: unknown): v is PublishMedia {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  if (typeof m.url !== "string" || typeof m.pathname !== "string") return false;
  if (m.type !== "IMAGE" && m.type !== "VIDEO") return false;
  return m.durationSec === undefined || typeof m.durationSec === "number";
}

export type MediaOfPost = { ok: true; items: PublishMedia[] } | { ok: false; problem: "tooMany" | "badItem" };

/**
 * Every file of a post, in order: the explicit list when there is one, else the single `media` (or nothing).
 * The input is untrusted (a server action argument, or a stored scheduled post), so the shape of every item is checked here.
 * An empty list means "no list"; a list wins over `media` when both are sent.
 */
export function mediaOfPost(media: unknown, mediaList: unknown): MediaOfPost {
  if (mediaList !== undefined && mediaList !== null) {
    if (!Array.isArray(mediaList)) return { ok: false, problem: "badItem" };
    if (mediaList.length > CAROUSEL_MAX) return { ok: false, problem: "tooMany" };
    if (mediaList.length > 0) {
      if (!mediaList.every(isMediaItem)) return { ok: false, problem: "badItem" };
      return { ok: true, items: mediaList.map((m) => ({ url: m.url, pathname: m.pathname, type: m.type, ...(m.durationSec !== undefined ? { durationSec: m.durationSec } : {}) })) };
    }
  }
  if (media === undefined || media === null) return { ok: true, items: [] };
  if (!isMediaItem(media)) return { ok: false, problem: "badItem" };
  return { ok: true, items: [media] };
}

/**
 * The first reason a list of two or more files cannot go to these targets as one post, in the viewer's words, or null.
 * Nothing is dropped or turned into something else: the whole post is refused so nobody gets a post they did not ask for.
 * A list of one (or none) is a single post and has no carousel rules.
 */
export function carouselProblem(targets: readonly string[], items: readonly PublishMedia[], newsDraftId: unknown, w: CarouselWords): string | null {
  if (items.length < 2) return null;
  if (items.length > CAROUSEL_MAX) return w.carouselTooMany;
  if (targets.includes("YT")) return w.carouselNoYoutube;
  const hasVideo = items.some((m) => m.type === "VIDEO");
  if (hasVideo && targets.includes("FB")) return w.carouselFbPhotosOnly;
  if (hasVideo && targets.includes("TT")) return w.carouselTtPhotosOnly;
  // A news draft's card is exactly one picture (or its one video), recorded on the draft as a normal post.
  if (newsDraftId) return w.carouselNoNews;
  return null;
}
