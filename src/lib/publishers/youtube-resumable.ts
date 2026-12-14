// ---------------------------------------------------------------------------
//  YouTube resumable upload (uploadType=resumable), G-61
// ---------------------------------------------------------------------------
//
//  https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
//
//  The old upload put the whole video into one multipart body in memory. This one asks YouTube for a session, then sends the file in chunks
//  (a multiple of 256 KiB, except the last), one at a time, so a large video is never held whole in memory when the file's host answers
//  Range requests (our own storage does). A dropped connection or a 500/502/503/504 asks YouTube how much it has and goes on from there,
//  with a growing pause between tries. A host that does not answer Range requests is read once and sent from memory (the same chunks).
//
//  Nothing here touches the database. Pure fetch, so it is tested with a mocked fetch.

import { videoInfoFromFile } from "./youtube-shorts";
import { apiErrorText } from "./failure";
import { probeMp4, type VideoInfo } from "./mp4-probe";

const INIT_URL = "https://www.googleapis.com/upload/youtube/v3/videos";
const BLOCK = 256 * 1024;

/** Tunables that tests change (never the code paths): the chunk size (a multiple of 256 KiB), the pause between tries and how many tries. */
export const resumableTiming = {
  chunkBytes: 32 * BLOCK, // 8 MiB
  tries: 6,
  sleep: (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)),
};

/** The bytes of the video, read by range. `info` is what the file says about itself (a Short is vertical or square and up to 3 minutes). */
export interface ByteSource {
  size: number;
  read(start: number, endExclusive: number): Promise<Uint8Array>;
  info(): Promise<VideoInfo | null>;
  /** Whether the whole file sits in memory (the host did not answer Range requests). */
  buffered: boolean;
}

/**
 * Opens the video at `url`: one 1-byte Range request tells the size and whether Range works. When it does the file is read chunk by chunk;
 * when the host answers 200 with the whole file, that body is the source (the old behaviour).
 */
export async function openSource(url: string): Promise<{ ok: true; source: ByteSource } | { ok: false; error: string }> {
  const first = await fetch(url, { headers: { Range: "bytes=0-0" }, signal: AbortSignal.timeout(30_000) });
  if (first.status === 206) {
    const total = Number(/\/(\d+)\s*$/.exec(first.headers.get("content-range") ?? "")?.[1]);
    if (Number.isFinite(total) && total > 0) {
      return {
        ok: true,
        source: {
          size: total,
          buffered: false,
          info: () => probeMp4(url),
          async read(start, endExclusive) {
            const r = await fetch(url, { headers: { Range: `bytes=${start}-${endExclusive - 1}` }, signal: AbortSignal.timeout(60_000) });
            if (r.status !== 206) throw new Error(`Could not read the video (${r.status}).`);
            const bytes = new Uint8Array(await r.arrayBuffer());
            if (bytes.byteLength !== endExclusive - start) throw new Error("The video host sent a different length than asked.");
            return bytes;
          },
        },
      };
    }
  }
  if (!first.ok) return { ok: false, error: `Could not fetch video (${first.status}).` };
  const whole = new Uint8Array(await first.arrayBuffer());
  return {
    ok: true,
    source: { size: whole.byteLength, buffered: true, info: async () => videoInfoFromFile(whole), read: async (s, e) => whole.subarray(s, e) },
  };
}

export type UploadOutcome = { ok: true; json: { id?: string } & Record<string, unknown> } | { ok: false; error: string };

const errText = (j: unknown, status: number): string => `YouTube upload ${status}: ${apiErrorText(j)}`;
const UNCONFIRMED = "YouTube did not confirm the upload. Check YouTube Studio before trying again.";
const EXPIRED = "The YouTube upload session expired. Start the upload again.";
const RETRYABLE = new Set([500, 502, 503, 504]);

/** Where the session stands: the next byte YouTube wants, or the finished video (it answers the final response again). */
async function askProgress(session: string, token: string, total: number): Promise<{ done: true; json: Record<string, unknown> } | { done: false; next: number } | { error: string; gone?: boolean }> {
  let r: Response;
  try {
    r = await fetch(session, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Length": "0", "Content-Range": `bytes */${total}` }, signal: AbortSignal.timeout(30_000) });
  } catch {
    return { error: "network" };
  }
  if (r.status === 200 || r.status === 201) return { done: true, json: ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown> };
  if (r.status === 308) {
    const m = /bytes=0-(\d+)/.exec(r.headers.get("range") ?? "");
    return { done: false, next: m ? Number(m[1]) + 1 : 0 };
  }
  if (r.status === 404) return { error: "The upload session expired.", gone: true };
  if (RETRYABLE.has(r.status)) return { error: "network" };
  return { error: `YouTube upload ${r.status}` };
}

/**
 * Sends `source` to YouTube with `metadata` (a videos resource) for the given `part`. Returns the created video's JSON.
 * The same session is resumed after a drop; a session that YouTube has forgotten (404) is an error in words, never a silent restart.
 */
export async function resumableUpload(token: string, part: string, metadata: Record<string, unknown>, source: ByteSource): Promise<UploadOutcome> {
  const init = await fetch(`${INIT_URL}?uploadType=resumable&part=${encodeURIComponent(part)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(source.size),
      "X-Upload-Content-Type": "video/*",
    },
    body: JSON.stringify(metadata),
    signal: AbortSignal.timeout(30_000),
  });
  if (!init.ok) {
    const j = await init.json().catch(() => null);
    return { ok: false, error: errText(j, init.status).replace("upload", "upload start") };
  }
  const session = init.headers.get("location");
  if (!session) return { ok: false, error: "YouTube did not start an upload session." };

  const total = source.size;
  const chunk = Math.max(BLOCK, Math.floor(resumableTiming.chunkBytes / BLOCK) * BLOCK);
  let pos = 0;
  let failures = 0;
  // The last bytes were sent and no clear answer came: the video may be on the channel, so no later failure may read as "nothing went out".
  let sentAll = false;
  while (true) {
    if (pos >= total) {
      // Everything was sent but no final answer came: YouTube is asked once for it.
      const p = await askProgress(session, token, total);
      return "done" in p && p.done && p.json.id ? { ok: true, json: p.json } : { ok: false, error: UNCONFIRMED };
    }
    const end = Math.min(pos + chunk, total);
    let res: Response | null = null;
    try {
      const body = await source.read(pos, end);
      res = await fetch(session, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Length": String(body.byteLength), "Content-Type": "video/*", "Content-Range": `bytes ${pos}-${end - 1}/${total}` },
        body: body as unknown as BodyInit,
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      // A video that cannot be read from its host is not a dropped upload: it will not get better by waiting.
      if (e instanceof Error && /Could not read the video|different length/.test(e.message)) return { ok: false, error: sentAll ? UNCONFIRMED : e.message };
      res = null;
    }
    if (res && (res.status === 200 || res.status === 201)) {
      const json = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
      return json.id ? { ok: true, json } : { ok: false, error: errText(json, res.status) };
    }
    if (res && res.status === 308) {
      const m = /bytes=0-(\d+)/.exec(res.headers.get("range") ?? "");
      pos = m ? Number(m[1]) + 1 : 0;
      failures = 0;
      continue;
    }
    // A drop or a 5xx: wait, ask YouTube where it is, and go on from there.
    if (res === null || RETRYABLE.has(res.status)) {
      if (end === total) sentAll = true;
      const last = ++failures >= resumableTiming.tries;
      if (!last) await resumableTiming.sleep(Math.min(30_000, 500 * 2 ** failures));
      // Asked after the last try too: only YouTube's own "bytes are still missing" makes it certain that there is no video.
      const p = await askProgress(session, token, total);
      if ("done" in p) {
        if (p.done) return p.json.id ? { ok: true, json: p.json } : { ok: false, error: errText(p.json, 200) };
        pos = p.next;
        sentAll = pos >= total;
      } else if (p.gone) {
        return { ok: false, error: sentAll ? UNCONFIRMED : EXPIRED };
      }
      if (last) return { ok: false, error: sentAll ? UNCONFIRMED : "YouTube upload kept failing. Try again in a few minutes." };
      continue;
    }
    const j = await res.json().catch(() => null);
    return { ok: false, error: sentAll ? UNCONFIRMED : res.status === 404 ? EXPIRED : errText(j, res.status) };
  }
}
