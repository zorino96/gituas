// The small rules the publish page applies to a carousel (one post with 2 to 10 pictures and/or videos).
// Kept outside the component so they can be tested without rendering it. The refusal rules themselves live in
// src/lib/merchant/carousel.ts; this file only decides what the screen shows and disables, with the same reasons.

import { CAROUSEL_MAX } from "@/lib/merchant/carousel";
import type { Target } from "@/lib/merchant/caption";

/** The keys of the sentences (`t.actions.publish`) that say why a platform cannot take this list. */
export type CarouselReason = "carouselNoYoutube" | "carouselFbPhotosOnly" | "carouselTtPhotosOnly";

/** Why a platform cannot take these files as one post, or null. A single file (or none) is a normal post: no carousel rules. */
export function carouselBlock(tg: Target, items: readonly { type: "IMAGE" | "VIDEO" }[]): CarouselReason | null {
  if (items.length < 2) return null;
  if (tg === "YT") return "carouselNoYoutube";
  const hasVideo = items.some((m) => m.type === "VIDEO");
  if (hasVideo && tg === "FB") return "carouselFbPhotosOnly";
  if (hasVideo && tg === "TT") return "carouselTtPhotosOnly";
  return null;
}

/** The switches with every platform that cannot take this list turned off (never a silent drop at publish time: the screen says why). */
export function withoutCarouselBlocked<T extends Record<"FB" | "IG" | "TT" | "YT", boolean>>(on: T, items: readonly { type: "IMAGE" | "VIDEO" }[]): T {
  const out = { ...on };
  for (const tg of ["FB", "IG", "TT", "YT"] as const) if (carouselBlock(tg, items)) out[tg] = false;
  return out;
}

/** How many more files this post can take: one for a Story, up to the carousel limit otherwise. */
export function roomFor(count: number, story: boolean): number {
  return Math.max(0, (story ? 1 : CAROUSEL_MAX) - count);
}

/** The list with the item at `from` moved to `to` (a new array; out of range changes nothing). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from === to || from < 0 || to < 0 || from >= out.length || to >= out.length) return out;
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}
