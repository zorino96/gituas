// The small rules the publish page applies while "Story" is chosen (a 24-hour Facebook / Instagram Story, the round-ring story).
// Kept outside the component so they can be tested without rendering it.

import type { Target } from "@/lib/merchant/caption";

/** Facebook's recommendation and Instagram's limit for a story video: 3 to 60 seconds. */
export const STORY_MIN_SEC = 3;
export const STORY_MAX_SEC = 60;

/** True when a story video's length is known and outside 3 to 60 seconds (a soft warning: the platform has the last word). */
export function storyVideoOutOfRange(media: { type: "IMAGE" | "VIDEO"; durationSec?: number } | null): boolean {
  if (!media || media.type !== "VIDEO" || typeof media.durationSec !== "number") return false;
  return media.durationSec < STORY_MIN_SEC || media.durationSec > STORY_MAX_SEC;
}

/** The switches with TikTok and YouTube off: a story goes to Facebook and Instagram only. */
export function withoutStoryBlocked<T extends Record<"FB" | "IG" | "TT" | "YT", boolean>>(on: T): T {
  return { ...on, TT: false, YT: false };
}
