// What the publish page tells the person about a YouTube video: will it be a Short? Kept outside the component so it can be tested.
// The server decides from the file itself (src/lib/publishers/youtube.ts); this only mirrors the same rule from what the browser knows.

import { isShortsFit } from "@/lib/publishers/youtube-shorts";

/** "short": it will be a Short; "notShort": the browser read the video and it is not one; "unknown": the size or length is not known. */
export type ShortHint = "short" | "notShort" | "unknown";

export function ytShortHint(size: { width: number; height: number } | undefined, durationSec: number | undefined): ShortHint {
  if (!size || durationSec === undefined) return "unknown";
  return isShortsFit({ width: size.width, height: size.height, durationSec }) ? "short" : "notShort";
}
