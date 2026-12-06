// ---------------------------------------------------------------------------
//  Size and length of an MP4 video, read from its header without downloading the file
// ---------------------------------------------------------------------------
//
//  Needed to tell a vertical 9:16 video (a Facebook Reel) from a landscape one when the video came from a place that did not
//  record it (the chat assistant, the MCP tools, the library). The browser composer knows the length only; the server never
//  trusts it, so it reads the file's own `moov` box: a few small HTTP Range requests (the file's box list is walked from the
//  start, jumping over the big `mdat`), never the whole video. Any failure answers null: "unknown" is always a safe answer
//  (the caller then keeps the old behaviour).

export interface VideoInfo {
  /** Display width in pixels (after the video's own rotation is applied). */
  width: number;
  /** Display height in pixels (after the video's own rotation is applied). */
  height: number;
  durationSec?: number;
}

const MAX_MOOV_BYTES = 4 * 1024 * 1024;
const MAX_HOPS = 12;
const PROBE_TIMEOUT_MS = 6_000;

const be32 = (d: DataView, o: number) => d.getUint32(o, false);
const type4 = (d: DataView, o: number) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));

/** The child boxes of `parent[from, to)`: their type, where their payload starts and where they end. */
function* boxes(d: DataView, from: number, to: number): Generator<{ type: string; start: number; end: number }> {
  let p = from;
  while (p + 8 <= to) {
    let size = be32(d, p);
    const type = type4(d, p + 4);
    let header = 8;
    if (size === 1) {
      if (p + 16 > to) return;
      size = Number(d.getBigUint64(p + 8, false));
      header = 16;
    } else if (size === 0) {
      size = to - p;
    }
    if (size < header || p + size > to) return;
    yield { type, start: p + header, end: p + size };
    p += size;
  }
}

/** Reads the video track's size and the movie length out of a `moov` box (its payload: the bytes after the 8-byte header). */
export function readMoov(bytes: Uint8Array): VideoInfo | null {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let durationSec: number | undefined;
  let found: { width: number; height: number } | null = null;
  for (const b of boxes(d, 0, d.byteLength)) {
    if (b.type === "mvhd" && b.end - b.start >= 20) {
      const v1 = d.getUint8(b.start) === 1;
      if (v1 && b.end - b.start < 32) continue;
      const timescale = be32(d, b.start + (v1 ? 20 : 12));
      const duration = v1 ? Number(d.getBigUint64(b.start + 24, false)) : be32(d, b.start + 16);
      if (timescale > 0 && duration > 0) durationSec = duration / timescale;
    }
    if (b.type !== "trak" || found) continue;
    for (const c of boxes(d, b.start, b.end)) {
      if (c.type !== "tkhd") continue;
      const v1 = d.getUint8(c.start) === 1;
      const matrix = c.start + (v1 ? 52 : 40);
      if (c.end < matrix + 44) continue;
      let w = be32(d, matrix + 36) / 65536;
      let h = be32(d, matrix + 40) / 65536;
      if (!(w > 0 && h > 0)) continue; // the audio track has no size
      // A phone video is often stored landscape with a 90 / 270 degree rotation in the matrix: the picture shown is turned.
      const a = d.getInt32(matrix, false);
      const bb = d.getInt32(matrix + 4, false);
      if (a === 0 && bb !== 0) [w, h] = [h, w];
      found = { width: Math.round(w), height: Math.round(h) };
    }
  }
  return found ? { ...found, ...(durationSec !== undefined ? { durationSec } : {}) } : null;
}

type Fetch = typeof fetch;

/** `bytes` of the file from `start`, or null when the host did not honour the Range request. */
async function range(url: string, start: number, length: number, doFetch: Fetch): Promise<{ bytes: Uint8Array; total: number } | null> {
  const res = await doFetch(url, { headers: { Range: `bytes=${start}-${start + length - 1}` }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (res.status !== 206) return null;
  const total = Number(/\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "")?.[1]);
  if (!Number.isFinite(total) || total <= 0) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.byteLength > length ? null : { bytes, total };
}

/** Width, height and length of the MP4 at a public URL, or null when it cannot be told (not an MP4, no Range support, a timeout). */
export async function probeMp4(url: string, doFetch: Fetch = fetch): Promise<VideoInfo | null> {
  try {
    let p = 0;
    let total = Infinity;
    for (let hop = 0; hop < MAX_HOPS && p < total; hop++) {
      const head = await range(url, p, 16, doFetch);
      if (!head || head.bytes.byteLength < 8) return null;
      total = head.total;
      const d = new DataView(head.bytes.buffer, head.bytes.byteOffset, head.bytes.byteLength);
      let size = be32(d, 0);
      const type = type4(d, 4);
      let header = 8;
      if (size === 1) {
        if (head.bytes.byteLength < 16) return null;
        size = Number(d.getBigUint64(8, false));
        header = 16;
      } else if (size === 0) {
        size = total - p;
      }
      if (size < header) return null;
      if (type === "moov") {
        if (size > MAX_MOOV_BYTES) return null;
        const body = await range(url, p + header, size - header, doFetch);
        return body ? readMoov(body.bytes) : null;
      }
      p += size;
    }
    return null;
  } catch {
    return null;
  }
}
