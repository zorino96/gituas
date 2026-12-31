// ---------------------------------------------------------------------------
//  YouTube custom thumbnail (thumbnails.set), G-60
// ---------------------------------------------------------------------------
//
//  POST https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=ID   (50 quota units, scope youtube.upload, which Gituas has)
//  Body: the JPEG or PNG itself. Up to 50 MiB since 2026-09-14 (2 MiB for the Movies category). A Short only takes it once YouTube has finished
//  processing the video (processingDetails.processingStatus = succeeded), so this waits for that first, a little, and says so when it is not
//  ready. The video must be on the connected channel: YouTube answers 403 for anyone else's video.
//  https://developers.google.com/youtube/v3/docs/thumbnails/set
//
//  Nothing here touches the database; the token comes from validYouTubeToken (the account scope of the call decides the channel).

import { plainReason } from "@/lib/plain-reason";
import { validYouTubeToken } from "./youtube";

const API = "https://www.googleapis.com/youtube/v3";
const SET_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set";
const MAX_BYTES = 50 * 1024 * 1024;
export const THUMBNAIL_QUOTA_UNITS = 50;

export const thumbnailTiming = {
  /** How many times the video's processing is asked about, and the pause between asks: about 32 seconds, since a Short just uploaded was
   *  still being processed after 12. */
  looks: 9,
  sleep: (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)),
  pauseMs: 4_000,
};

export const isVideoId = (s: string): boolean => /^[A-Za-z0-9_-]{11}$/.test(s);

/** The image type from the file name (YouTube takes JPEG and PNG), or null. */
export function imageTypeOf(pathname: string): "image/jpeg" | "image/png" | null {
  if (/\.jpe?g$/i.test(pathname)) return "image/jpeg";
  if (/\.png$/i.test(pathname)) return "image/png";
  return null;
}

export type ThumbnailResult = { ok: true; units: number; url?: string } | { ok: false; error: string; retryable?: boolean };

const REASONS: Record<string, string> = {
  forbidden:
    "YouTube did not allow it: verify the channel's phone number in YouTube Studio (Settings, Channel, Feature eligibility), then try again; if it is verified already, check that the video is on the connected channel.",
  videoNotFound: "That video was not found on YouTube.",
  invalidImage: "YouTube does not accept this image. Use a JPEG or PNG (under 50 MB; under 2 MB for the Movies category).",
  uploadTooLarge: "The image is too large for YouTube (the limit is 50 MB).",
  quotaExceeded: "YouTube's daily limit for this app is used up. Try again tomorrow.",
};

export async function setYouTubeThumbnail(tenantId: string, videoId: string, image: { url: string; pathname: string }): Promise<ThumbnailResult> {
  if (!isVideoId(videoId)) return { ok: false, error: "video_id is not a YouTube video id (11 characters, as in youtu.be/ID)." };
  const type = imageTypeOf(image.pathname);
  if (!type) return { ok: false, error: "A YouTube thumbnail must be a JPEG or PNG picture." };
  if (!/^https:\/\//i.test(image.url)) return { ok: false, error: "The picture must be an https address on Gituas storage." };
  const token = await validYouTubeToken(tenantId);
  if (!token) return { ok: false, error: "YouTube is not connected (or the token refresh failed). Ask for a connect link." };

  try {
    const pic = await fetch(image.url, { signal: AbortSignal.timeout(30_000) });
    if (!pic.ok) return { ok: false, error: `Could not read the picture (${pic.status}).` };
    const bytes = new Uint8Array(await pic.arrayBuffer());
    if (bytes.byteLength < 4) return { ok: false, error: "The picture is empty." };
    if (bytes.byteLength > MAX_BYTES) return { ok: false, error: REASONS.uploadTooLarge };

    // The video is looked up first: it must be on this channel, and a Short has to be processed before it takes a thumbnail.
    let status = "";
    for (let look = 1; look <= thumbnailTiming.looks; look++) {
      const r = await fetch(`${API}/videos?part=processingDetails&id=${encodeURIComponent(videoId)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const j = await r.json().catch(() => null);
      if (!r.ok) return { ok: false, error: plainReason(`YouTube ${r.status}: ${String(j?.error?.message ?? "").slice(0, 160)}`, "YouTube") };
      const item = j?.items?.[0];
      if (!item) return { ok: false, error: REASONS.videoNotFound };
      status = String(item.processingDetails?.processingStatus ?? "succeeded");
      if (status !== "processing") break;
      if (look < thumbnailTiming.looks) await thumbnailTiming.sleep(thumbnailTiming.pauseMs);
    }
    if (status === "processing") return { ok: false, retryable: true, error: "YouTube is still processing this video, and a thumbnail is only taken once it has finished (a Short needs this). Nothing was changed. Try again in a minute or two." };
    if (status === "failed" || status === "terminated") return { ok: false, error: "YouTube could not process this video, so it cannot take a thumbnail." };

    const up = await fetch(`${SET_URL}?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": type, "Content-Length": String(bytes.byteLength) },
      body: bytes as unknown as BodyInit,
      signal: AbortSignal.timeout(60_000),
    });
    const j = await up.json().catch(() => null);
    if (!up.ok) {
      const reason = String(j?.error?.errors?.[0]?.reason ?? "");
      console.warn(`youtube thumbnail refused: ${up.status} ${reason || "no reason"}`);
      return { ok: false, error: REASONS[reason] ?? plainReason(`YouTube ${up.status}: ${String(j?.error?.message ?? reason).slice(0, 200)}`, "YouTube") };
    }
    const thumbs = j?.items?.[0] as Record<string, { url?: string }> | undefined;
    return { ok: true, units: THUMBNAIL_QUOTA_UNITS, url: thumbs?.maxres?.url ?? thumbs?.high?.url ?? thumbs?.medium?.url ?? thumbs?.default?.url };
  } catch {
    return { ok: false, error: "The thumbnail could not be sent right now. Try again in a moment." };
  }
}
