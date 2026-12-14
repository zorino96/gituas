// Instagram refuses a feed picture taller than 4:5 or wider than 1.91:1 ("The aspect ratio is not supported"), so a phone screenshot or a
// story-shaped flyer never went out. Such a picture is put whole on a blurred copy of itself in the nearest allowed shape: nothing of it
// (a price, a phone number) is cut. A picture that is no JPEG inside (a PNG or WebP named .jpg) or is over Instagram's 8 MB is written again as a
// JPEG, for a story too. A picture that already fits and a video are left alone.

import sharp from "sharp";

import { isOwnBlobUrl } from "@/lib/merchant/caption";
import type { PublishMedia } from "@/lib/merchant/carousel";
import { put } from "@/lib/storage";

const MIN_RATIO = 4 / 5;
const MAX_RATIO = 1.91;
const MAX_BYTES = 30 * 1024 * 1024;
/** The largest picture Instagram takes, and the width it shows one at: anything wider is scaled down there anyway. */
const IG_MAX_BYTES = 8 * 1024 * 1024;
const IG_WIDTH = 1440;

/** The size of the canvas an Instagram feed picture needs, or null when the picture fits as it is. */
export function igCanvas(width: number, height: number): { width: number; height: number } | null {
  if (!(width > 0 && height > 0)) return null;
  const ratio = width / height;
  if (ratio >= MIN_RATIO && ratio <= MAX_RATIO) return null;
  // A hair inside the limit, so rounding never lands outside it.
  return ratio < MIN_RATIO ? { width: 1080, height: 1350 } : { width: 1080, height: 566 };
}

/** The picture as Instagram takes it, or null when it fits already. A story may have any shape. */
export async function fitForInstagram(source: Uint8Array, story = false): Promise<Buffer | null> {
  // Upright first: a phone photo keeps its turn in the metadata, and the stored width and height are then swapped.
  const { data: upright, info } = await sharp(source).rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 95 }).toBuffer({ resolveWithObject: true });
  const canvas = story ? null : igCanvas(info.width, info.height);
  if (!canvas) {
    const fine = source.byteLength <= IG_MAX_BYTES && (await sharp(source).metadata()).format === "jpeg";
    return fine ? null : sharp(upright).resize({ width: IG_WIDTH, withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  }
  const front = await sharp(upright).resize(canvas.width, canvas.height, { fit: "inside" }).toBuffer();
  return sharp(upright)
    .resize(canvas.width, canvas.height, { fit: "cover" })
    .blur(40)
    .modulate({ brightness: 0.8 })
    .composite([{ input: front, gravity: "centre" }])
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** The address Instagram should fetch for a picture. Never throws: on any trouble the picture goes as it is and Instagram decides. */
export async function igFeedUrl(file: PublishMedia, workspaceId: string, story = false): Promise<string> {
  if (file.type !== "IMAGE" || !isOwnBlobUrl(file.url, workspaceId)) return file.url;
  try {
    const res = await fetch(file.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return file.url;
    const fitted = await fitForInstagram(new Uint8Array(await res.arrayBuffer()), story);
    if (!fitted) return file.url;
    const stored = await put(`merchant/${workspaceId}/ig-fit/picture.jpg`, new Uint8Array(fitted), {
      contentType: "image/jpeg",
      addRandomSuffix: true,
      abortSignal: AbortSignal.timeout(10_000),
    });
    return stored.url;
  } catch (e) {
    console.error("[instagram] fitting the picture failed:", e instanceof Error ? e.message : "unknown error");
    return file.url;
  }
}
