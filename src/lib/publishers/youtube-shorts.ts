// ---------------------------------------------------------------------------
//  YouTube Shorts: which uploads are Shorts, and the #Shorts tag that says so
// ---------------------------------------------------------------------------
//
//  There is no Shorts endpoint. YouTube makes a video a Short by its shape and length: vertical or square, and up to 3 minutes
//  (help.youtube.com/answer/15424877). The tag #Shorts in the description is the usual way to say so; it is a hint, not a switch.
//
//  Pure on purpose: the browser composer imports the hint (src/app/app/publish/short-ui.ts), and the server publisher
//  (youtube.ts) reads the same facts from the bytes it has already downloaded. Nothing here touches the database or the network.
//  An unreadable file is "not a Short": the description is then left exactly as the person wrote it.

import { YT_DESCRIPTION_MAX, ytDescriptionBytes } from "@/lib/merchant/caption";
import { readMoov, type VideoInfo } from "./mp4-probe";

/** The longest video YouTube takes as a Short. */
export const SHORTS_MAX_SEC = 180;
export const SHORTS_TAG = "#Shorts";

/** Vertical (taller than wide) or square, and at most 3 minutes. A video whose length is not known is never a Short. */
export function isShortsFit(info: VideoInfo | null | undefined): boolean {
  if (!info || info.durationSec === undefined) return false;
  if (!(info.durationSec > 0 && info.durationSec <= SHORTS_MAX_SEC)) return false;
  return info.width > 0 && info.height > 0 && info.width <= info.height;
}

/**
 * The description with #Shorts at the end, once. A description that already has the tag (any capitals) is returned as it is.
 * When the tag would push the description past YouTube's 5000-byte limit, it is left out: the upload still goes out.
 */
export function withShortsTag(description: string): string {
  if (/#shorts\b/i.test(description)) return description;
  const base = description.replace(/\s+$/, "");
  const next = base ? `${base}\n\n${SHORTS_TAG}` : SHORTS_TAG;
  return ytDescriptionBytes(next) <= YT_DESCRIPTION_MAX ? next : description;
}

/**
 * The facts of an MP4 from its whole bytes: find the top-level `moov` box and read it with the Facebook helper's reader.
 * Anything else (WebM, a truncated file, no moov) answers null.
 */
export function videoInfoFromFile(bytes: Uint8Array): VideoInfo | null {
  const len = bytes.byteLength;
  const d = new DataView(bytes.buffer, bytes.byteOffset, len);
  let p = 0;
  while (p + 8 <= len) {
    let size = d.getUint32(p, false);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    let header = 8;
    if (size === 1) {
      if (p + 16 > len) return null;
      size = Number(d.getBigUint64(p + 8, false));
      header = 16;
    } else if (size === 0) {
      size = len - p;
    }
    if (size < header || p + size > len) return null;
    if (type === "moov") return readMoov(bytes.subarray(p + header, p + size));
    p += size;
  }
  return null;
}
