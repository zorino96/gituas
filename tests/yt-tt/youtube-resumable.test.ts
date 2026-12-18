import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, update } = vi.hoisted(() => ({ findFirst: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst, update } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));

import { publishToYouTube, youTubeMetadata } from "@/lib/publishers/youtube";
import { resumableTiming } from "@/lib/publishers/youtube-resumable";
import { mp4Header } from "../publishers/mp4-fixture";

const VIDEO_URL = "https://media.example.test/clip.mp4";
const INIT = "https://www.googleapis.com/upload/youtube/v3/videos";
const SESSION = "https://upload.example.test/session1";
const BLOCK = 256 * 1024;

interface Put {
  range: string;
  length: number;
}

/** A storage host that honours Range requests, and a YouTube that runs a resumable session. `script` decides each PUT's answer. */
function world(video: Uint8Array, script: (n: number, put: Put) => Response | Error | null = () => null, opts: { ranges?: boolean } = {}) {
  const ranges = opts.ranges !== false;
  const inits: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  const puts: Put[] = [];
  const reads: string[] = [];
  let received = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (url.startsWith(INIT)) {
      inits.push({ url, body: JSON.parse(String(init?.body)), headers });
      return new Response("{}", { status: 200, headers: { location: SESSION } });
    }
    if (url === SESSION) {
      const cr = headers["Content-Range"];
      if (cr.startsWith("bytes */")) {
        return new Response(null, { status: 308, headers: received ? { range: `bytes=0-${received - 1}` } : {} });
      }
      const put = { range: cr, length: (init?.body as Uint8Array).byteLength };
      puts.push(put);
      const scripted = script(puts.length, put);
      if (scripted instanceof Error) throw scripted;
      if (scripted) {
        const m = /bytes (\d+)-(\d+)\//.exec(cr)!;
        if (scripted.status === 308) received = Number(m[2]) + 1;
        return scripted;
      }
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(cr)!;
      received = Number(m[2]) + 1;
      if (received >= Number(m[3])) return new Response(JSON.stringify({ id: "vid123" }), { status: 200 });
      return new Response(null, { status: 308, headers: { range: `bytes=0-${received - 1}` } });
    }
    if (url === VIDEO_URL) {
      const r = headers.Range;
      if (!ranges || !r) return new Response(video as unknown as BodyInit, { status: 200 });
      const m = /bytes=(\d+)-(\d+)/.exec(r)!;
      const a = Number(m[1]);
      const b = Math.min(Number(m[2]), video.byteLength - 1);
      reads.push(r);
      return new Response(video.slice(a, b + 1) as unknown as BodyInit, { status: 206, headers: { "content-range": `bytes ${a}-${b}/${video.byteLength}` } });
    }
    return new Response("unexpected", { status: 500 });
  });
  return { inits, puts, reads };
}

/** An MP4 header followed by filler, so the file has a size in the megabytes. */
function bigVideo(width: number, height: number, sec: number, bytes: number): Uint8Array {
  const head = mp4Header(width, height, sec);
  const out = new Uint8Array(bytes);
  out.set(head, 0);
  return out;
}

const content = { title: "Cardigan", description: "Summer", videoUrl: VIDEO_URL, privacy: "private" as const, madeForKids: false };

beforeEach(() => {
  findFirst.mockReset();
  update.mockReset();
  update.mockResolvedValue({});
  findFirst.mockResolvedValue({ id: "cred1", tokenEncrypted: "sealed", refreshTokenEncrypted: null, expiresAt: new Date(Date.now() + 3_600_000), providerAccountId: "UCabc" });
  resumableTiming.chunkBytes = 2 * BLOCK;
  resumableTiming.sleep = async () => undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  resumableTiming.chunkBytes = 32 * BLOCK;
});

describe("YouTube resumable upload (G-61)", () => {
  it("sends a large file in chunks read by range, never whole", async () => {
    const video = bigVideo(1920, 1080, 90, BLOCK * 5 + 123);
    const w = world(video);
    const r = await publishToYouTube("ws1", content);
    expect(r).toMatchObject({ ok: true, externalId: "vid123", permalinkUrl: "https://youtu.be/vid123" });
    // 2 + 2 + 1 blocks and the 123-byte tail: three chunks, in order, each a multiple of 256 KiB except the last.
    expect(w.puts.map((p) => p.range)).toEqual([`bytes 0-${2 * BLOCK - 1}/${video.byteLength}`, `bytes ${2 * BLOCK}-${4 * BLOCK - 1}/${video.byteLength}`, `bytes ${4 * BLOCK}-${video.byteLength - 1}/${video.byteLength}`]);
    expect(w.puts[0].length).toBe(2 * BLOCK);
    // No read of the video asked for the whole file at once (apart from the Shorts probe's small header reads).
    expect(w.reads.some((x) => x === `bytes=0-${video.byteLength - 1}`)).toBe(false);
    expect(w.inits[0].headers["X-Upload-Content-Length"]).toBe(String(video.byteLength));
    expect(w.inits[0].url).toContain("uploadType=resumable");
  });

  it("asks YouTube where it is after a dropped connection and goes on from there", async () => {
    const video = bigVideo(1920, 1080, 90, BLOCK * 4);
    const w = world(video, (n) => (n === 2 ? new Error("socket hang up") : null));
    const r = await publishToYouTube("ws1", content);
    expect(r.ok).toBe(true);
    // The second chunk was lost; YouTube had 2 blocks, so the next PUT starts at 2 blocks again.
    expect(w.puts.map((p) => p.range.split("/")[0])).toEqual([`bytes 0-${2 * BLOCK - 1}`, `bytes ${2 * BLOCK}-${4 * BLOCK - 1}`, `bytes ${2 * BLOCK}-${4 * BLOCK - 1}`]);
  });

  it("retries a 503 and gives up with a sentence after the tries are used", async () => {
    const video = bigVideo(1920, 1080, 90, BLOCK * 2);
    world(video, () => new Response("{}", { status: 503 }));
    const r = await publishToYouTube("ws1", content);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/kept failing/);
  });

  it("stops at a permanent 4xx with YouTube's own words", async () => {
    const video = bigVideo(1920, 1080, 90, BLOCK * 2);
    const w = world(video, () => new Response(JSON.stringify({ error: { message: "quotaExceeded" } }), { status: 403 }));
    const r = await publishToYouTube("ws1", content);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("403");
    expect(w.puts).toHaveLength(1);
  });

  it("reads the file once when its host does not answer Range, and still sends the same chunks", async () => {
    const video = bigVideo(1920, 1080, 90, BLOCK * 3);
    const w = world(video, () => null, { ranges: false });
    const r = await publishToYouTube("ws1", content);
    expect(r.ok).toBe(true);
    expect(w.puts).toHaveLength(2);
  });

  it("finds out a Short from a ranged probe of a big file", async () => {
    const video = bigVideo(1080, 1920, 45, BLOCK * 3);
    const w = world(video);
    const r = await publishToYouTube("ws1", { ...content, description: "Sale" });
    expect(r.short).toBe(true);
    expect(JSON.stringify(w.inits[0].body)).toContain("#Shorts");
  });
});

describe("what an upload declares (G-57, G-58)", () => {
  it("always sends the paid product placement answer, false unless chosen", () => {
    const plain = youTubeMetadata({ title: "T", description: "D", privacy: "private", madeForKids: false });
    expect(plain.part).toBe("snippet,status,paidProductPlacementDetails");
    expect(plain.resource).toMatchObject({ paidProductPlacementDetails: { hasPaidProductPlacement: false }, status: { privacyStatus: "private", selfDeclaredMadeForKids: false } });
    const paid = youTubeMetadata({ title: "T", description: "D", privacy: "private", madeForKids: false, paidPromotion: true });
    expect(paid.resource).toMatchObject({ paidProductPlacementDetails: { hasPaidProductPlacement: true } });
  });

  it("sends tags, category and languages only when chosen", () => {
    const plain = youTubeMetadata({ title: "T", description: "D", privacy: "private", madeForKids: false });
    expect(plain.resource.snippet).toEqual({ title: "T", description: "D" });
    const rich = youTubeMetadata({ title: "T", description: "D", privacy: "public", madeForKids: false, tags: ["shoes", "erbil"], categoryId: "26", defaultLanguage: "ckb", defaultAudioLanguage: "ar" });
    // YouTube has no Kurdish code ("ckb" failed the whole upload): it is left out, a language YouTube has is kept.
    expect(rich.resource.snippet).toEqual({ title: "T", description: "D", tags: ["shoes", "erbil"], categoryId: "26", defaultAudioLanguage: "ar" });
  });

  it("carries the choices into the real upload call", async () => {
    const video = bigVideo(1920, 1080, 90, BLOCK);
    const w = world(video);
    await publishToYouTube("ws1", { ...content, tags: ["a b"], categoryId: "22", paidPromotion: true });
    expect(w.inits[0].url).toContain(encodeURIComponent("snippet,status,paidProductPlacementDetails"));
    expect(w.inits[0].body).toMatchObject({ snippet: { tags: ["a b"], categoryId: "22" }, paidProductPlacementDetails: { hasPaidProductPlacement: true } });
  });
});
