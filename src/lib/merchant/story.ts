// The rules of a Story post (a 24-hour Instagram / Facebook Story, the round-ring story: not a story video, not a news story).
// One place for them, because publishing, scheduling and the scheduled-post cron must refuse a Story the same way.
// Facebook and Instagram only; TikTok, YouTube and WhatsApp have no Story in their APIs, so asking for one must answer in words,
// never fall back to a normal post and never drop the platform silently.

import type { Dict } from "@/lib/i18n/ckb";

export type Surface = "FEED" | "STORY";

/** The text a Story refusal needs: a slice of the `actions.publish` dictionary section. */
export type StoryWords = Pick<
  Dict["actions"]["publish"],
  "storyNoTiktok" | "storyNoYoutube" | "storyNoWhatsapp" | "storyNeedsMedia" | "storyOneMedia" | "storyNoNews"
>;

/** True only for the two known values (the input comes from a browser, so anything else is refused by the caller). */
export function isSurface(v: unknown): v is Surface {
  return v === "FEED" || v === "STORY";
}

/** What the person asked for: a missing value (every old caller and old scheduled post) is a normal post. */
export function surfaceOf(v: unknown): Surface | null {
  if (v === undefined || v === null) return "FEED";
  return isSurface(v) ? v : null;
}

/**
 * The first reason a Story cannot go out as asked, in the viewer's words, or null.
 * `targets` and `media` are untrusted (a server action argument, or a stored scheduled post), so they are only inspected here.
 */
export function storyProblem(targets: readonly unknown[], media: unknown, newsDraftId: unknown, w: StoryWords): string | null {
  for (const t of targets) {
    const key = typeof t === "string" ? t.toUpperCase() : "";
    if (key === "TT" || key === "TIKTOK") return w.storyNoTiktok;
    if (key === "YT" || key === "YOUTUBE") return w.storyNoYoutube;
    if (key === "WA" || key === "WHATSAPP") return w.storyNoWhatsapp;
  }
  // A Story is exactly one picture or one video: no list of files, no text-only post.
  if (Array.isArray(media)) return w.storyOneMedia;
  if (!media || typeof media !== "object") return w.storyNeedsMedia;
  const type = (media as { type?: unknown }).type;
  if (type !== "IMAGE" && type !== "VIDEO") return w.storyNeedsMedia;
  // A news draft's card is posted (and recorded on the draft) as a normal post.
  if (newsDraftId) return w.storyNoNews;
  return null;
}
