// ---------------------------------------------------------------------------
//  TikTok FILE_UPLOAD (chunked PUT), G-55
// ---------------------------------------------------------------------------
//
//  https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
//
//  A Direct Post normally has TikTok PULL the video from our verified media domain (PULL_FROM_URL). When TikTok refuses that because it cannot
//  verify the address (url_ownership_unverified), the video is PUSHED instead: Gituas reads the file from its own storage and sends it in
//  chunks to the upload_url TikTok returns. Used only after a PULL_FROM_URL refusal; the creator's choices (privacy, comments, brand toggles) are
//  the same ones the pull would have sent. Photos cannot be pushed (TikTok takes photos by URL only).
//
//  Chunk rules: each chunk 5 to 64 MB, the last one may take the remainder (up to 128 MB), a file under 5 MB goes in one chunk, 1 to 1000
//  chunks, sent one after the other. 206 = go on, 201 = all received.

import { tiktokTagged } from "./tiktok-errors";
import { openSource } from "./youtube-resumable";
import type { PublishResult } from "./index";

const BASE = "https://open.tiktokapis.com/v2";
const MIB = 1024 * 1024;
/** The chunk size Gituas uses (inside TikTok's 5 to 64 MB). A file smaller than this goes whole. */
const CHUNK = 10 * MIB;
/** TikTok takes files up to 4 GB. */
const MAX_BYTES = 4 * 1024 * MIB;

export const tiktokUploadTiming = {
  tries: 3,
  sleep: (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)),
};

/** How a file of `size` bytes is cut for TikTok: the chunk size and the number of chunks (the last chunk takes the remainder). Pure. */
export function planChunks(size: number): { chunkSize: number; total: number } | { error: string } {
  if (!Number.isInteger(size) || size <= 0) return { error: "The video file is empty." };
  if (size > MAX_BYTES) return { error: "TikTok takes videos up to 4 GB." };
  if (size < CHUNK) return { chunkSize: size, total: 1 };
  return { chunkSize: CHUNK, total: Math.floor(size / CHUNK) };
}

/** The byte range [start, end) of chunk `n` (0-based). */
export function chunkRange(size: number, plan: { chunkSize: number; total: number }, n: number): [number, number] {
  const start = n * plan.chunkSize;
  return [start, n === plan.total - 1 ? size : start + plan.chunkSize];
}

/** True when a Direct Post refusal is the one the file upload can answer: TikTok could not verify our video address. */
export const isUnverifiedUrl = (code: string | undefined): boolean => code === "url_ownership_unverified";

/**
 * Init a FILE_UPLOAD Direct Post and send the file. `postInfo` is the same post_info the pull would have sent.
 * Returns the publish_id, like publishToTikTok does; the post is then followed with the status call as usual.
 */
export async function pushVideoToTikTok(token: string, videoUrl: string, postInfo: Record<string, unknown>): Promise<PublishResult> {
  const opened = await openSource(videoUrl).catch(() => null);
  if (!opened) return { ok: false, error: "TikTok upload: could not read the video from Gituas storage." };
  if (!opened.ok) return { ok: false, error: `TikTok upload: ${opened.error}` };
  const { source } = opened;
  const plan = planChunks(source.size);
  if ("error" in plan) return { ok: false, error: plan.error };

  let init: Response;
  try {
    init = await fetch(`${BASE}/post/publish/video/init/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ post_info: postInfo, source_info: { source: "FILE_UPLOAD", video_size: source.size, chunk_size: plan.chunkSize, total_chunk_count: plan.total } }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return { ok: false, error: tiktokTagged(undefined, 0) };
  }
  const j = await init.json().catch(() => null);
  if (!init.ok || j?.error?.code !== "ok" || typeof j?.data?.upload_url !== "string") return { ok: false, error: tiktokTagged(j?.error?.code, init.status) };
  const uploadUrl: string = j.data.upload_url;
  const publishId: string | undefined = j.data.publish_id;

  for (let n = 0; n < plan.total; n++) {
    const [start, end] = chunkRange(source.size, plan, n);
    let body: Uint8Array;
    try {
      body = await source.read(start, end);
    } catch {
      return { ok: false, error: "TikTok upload: could not read the video from Gituas storage." };
    }
    let done = false;
    for (let attempt = 1; !done; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "video/mp4", "Content-Length": String(body.byteLength), "Content-Range": `bytes ${start}-${end - 1}/${source.size}` },
          body: body as unknown as BodyInit,
          signal: AbortSignal.timeout(120_000),
        });
      } catch {
        res = null;
      }
      const last = n === plan.total - 1;
      if (res && ((last && res.status === 201) || (!last && res.status === 206))) {
        done = true;
      } else if (res && res.status === 201) {
        // TikTok already has everything it needs.
        return { ok: true, externalId: publishId };
      } else if ((res === null || res.status >= 500) && attempt < tiktokUploadTiming.tries) {
        await tiktokUploadTiming.sleep(500 * 2 ** attempt);
      } else {
        const why = res ? (res.status === 403 ? "the upload link expired" : res.status === 416 ? "TikTok lost track of the chunks" : `status ${res.status}`) : "the connection dropped";
        return { ok: false, error: `TikTok upload failed (${why}). Nothing was posted. Try again.` };
      }
    }
  }
  return { ok: true, externalId: publishId };
}
