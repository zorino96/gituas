// What the publish page tells the person about a Facebook video: will it be a Reel? Kept outside the component so it can be tested.
// The server decides from the file itself (src/lib/publishers/facebook.ts); this only mirrors the same rules from what the browser knows.

import { reelFit } from "@/lib/publishers/reel-rules";

/**
 * "reel": it will be a Reel; "plain": Auto will post a normal video (the video is not a vertical 3-90 s one);
 * "bad": a Reel was asked for but this video cannot be one; "unknown": the browser could not read the video.
 */
export type ReelHint = "reel" | "plain" | "bad" | "unknown";

export function fbVideoHint(format: "AUTO" | "REEL" | "VIDEO", size: { width: number; height: number } | undefined, durationSec: number | undefined): ReelHint {
  if (format === "VIDEO") return "plain";
  if (!size) return format === "REEL" ? "reel" : "unknown";
  const fit = reelFit({ width: size.width, height: size.height, ...(durationSec !== undefined ? { durationSec } : {}) });
  if (fit.fits) return "reel";
  return format === "REEL" ? "bad" : "plain";
}
