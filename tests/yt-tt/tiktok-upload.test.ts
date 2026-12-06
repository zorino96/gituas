import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst: vi.fn(async () => ({ tokenEncrypted: "enc:T", expiresAt: null })) } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s.replace(/^enc:/, ""), vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/oauth/account-scope", () => ({ accountWhere: () => ({}) }));

import { chunkRange, isUnverifiedUrl, planChunks, tiktokUploadTiming } from "@/lib/publishers/tiktok-upload";
import { publishPhotoToTikTok, publishToTikTok } from "@/lib/publishers/tiktok";

const MIB = 1024 * 1024;
const VIDEO = "https://media.example.test/m/merchant/ws1/clip.mp4";
const BASE = "https://open.tiktokapis.com/v2";
const UPLOAD = "https://upload.tiktok.example/u1";

const OPTIONS = { privacyLevel: "SELF_ONLY", disableComment: false, disableDuet: false, disableStitch: false, brandOrganicToggle: false, brandContentToggle: false };
const CREATOR = { data: { privacy_level_options: ["SELF_ONLY"], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 }, error: { code: "ok" } };

beforeEach(() => {
  tiktokUploadTiming.sleep = async () => undefined;
});
afterEach(() => vi.restoreAllMocks());

describe("chunk plan (G-55)", () => {
  it("sends a small file whole and cuts a big one into 10 MiB chunks, the last taking the rest", () => {
    expect(planChunks(3 * MIB)).toEqual({ chunkSize: 3 * MIB, total: 1 });
    expect(planChunks(10 * MIB - 1)).toEqual({ chunkSize: 10 * MIB - 1, total: 1 });
    const size = 50 * MIB + 123;
    const plan = planChunks(size) as { chunkSize: number; total: number };
    expect(plan).toEqual({ chunkSize: 10 * MIB, total: 5 });
    expect(chunkRange(size, plan, 0)).toEqual([0, 10 * MIB]);
    expect(chunkRange(size, plan, 4)).toEqual([40 * MIB, size]);
    // Always inside TikTok's rules: chunks 5 to 64 MB, the last at most 128 MB, 1 to 1000 chunks.
    for (const s of [5 * MIB, 11 * MIB, 64 * MIB, 700 * MIB, 4000 * MIB]) {
      const p = planChunks(s) as { chunkSize: number; total: number };
      const last = chunkRange(s, p, p.total - 1);
      expect(p.total).toBeGreaterThanOrEqual(1);
      expect(p.total).toBeLessThanOrEqual(1000);
      expect(last[1] - last[0]).toBeLessThanOrEqual(128 * MIB);
    }
    expect("error" in planChunks(0)).toBe(true);
    expect("error" in planChunks(5 * 1024 * MIB)).toBe(true);
  });

  it("falls back only for an unverified address", () => {
    expect(isUnverifiedUrl("url_ownership_unverified")).toBe(true);
    expect(isUnverifiedUrl("invalid_param")).toBe(false);
    expect(isUnverifiedUrl(undefined)).toBe(false);
  });
});

/** TikTok where the pull is refused as unverified, and storage that honours Range. */
function world(size: number, opts: { putStatus?: (n: number, last: boolean) => number | "drop" } = {}) {
  const inits: any[] = [];
  const puts: { range: string; length: number; type: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (url === `${BASE}/post/publish/creator_info/query/`) return new Response(JSON.stringify(CREATOR), { status: 200 });
    if (url === `${BASE}/post/publish/video/init/`) {
      const body = JSON.parse(String(init?.body));
      inits.push(body);
      if (body.source_info.source === "PULL_FROM_URL") return new Response(JSON.stringify({ error: { code: "url_ownership_unverified" } }), { status: 403 });
      return new Response(JSON.stringify({ data: { publish_id: "v_pub_1", upload_url: UPLOAD }, error: { code: "ok" } }), { status: 200 });
    }
    if (url === VIDEO) {
      const m = /bytes=(\d+)-(\d+)/.exec(headers.Range)!;
      const a = Number(m[1]);
      const b = Math.min(Number(m[2]), size - 1);
      return new Response(new Uint8Array(b - a + 1) as unknown as BodyInit, { status: 206, headers: { "content-range": `bytes ${a}-${b}/${size}` } });
    }
    if (url === UPLOAD) {
      puts.push({ range: headers["Content-Range"], length: (init?.body as Uint8Array).byteLength, type: headers["Content-Type"] });
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(headers["Content-Range"])!;
      const last = Number(m[2]) + 1 >= Number(m[3]);
      const s = opts.putStatus?.(puts.length, last) ?? (last ? 201 : 206);
      if (s === "drop") throw new Error("reset");
      return new Response(null, { status: s });
    }
    return new Response("unexpected", { status: 500 });
  });
  return { inits, puts };
}

describe("TikTok video: pull refused, so the file is pushed (G-55)", () => {
  it("tries PULL_FROM_URL first, then FILE_UPLOAD with the same post_info and the chunk plan", async () => {
    const size = 25 * MIB + 7;
    const w = world(size);
    const r = await publishToTikTok("ws1", { title: "hello", videoUrl: VIDEO }, { ...OPTIONS, coverMs: 1500 });
    expect(r).toEqual({ ok: true, externalId: "v_pub_1" });
    expect(w.inits.map((i) => i.source_info.source)).toEqual(["PULL_FROM_URL", "FILE_UPLOAD"]);
    expect(w.inits[1].source_info).toEqual({ source: "FILE_UPLOAD", video_size: size, chunk_size: 10 * MIB, total_chunk_count: 2 });
    expect(w.inits[1].post_info).toEqual(w.inits[0].post_info);
    expect(w.inits[0].post_info.video_cover_timestamp_ms).toBe(1500);
    expect(w.puts.map((p) => p.range)).toEqual([`bytes 0-${10 * MIB - 1}/${size}`, `bytes ${10 * MIB}-${size - 1}/${size}`]);
    expect(w.puts[0].type).toBe("video/mp4");
    expect(w.puts[1].length).toBe(size - 10 * MIB);
  });

  it("retries a chunk after a 5xx or a dropped connection", async () => {
    const w = world(3 * MIB, { putStatus: (n) => (n === 1 ? 502 : n === 2 ? "drop" : 201) });
    const r = await publishToTikTok("ws1", { title: "hello", videoUrl: VIDEO }, OPTIONS);
    expect(r.ok).toBe(true);
    expect(w.puts).toHaveLength(3);
  });

  it("says what went wrong when TikTok refuses a chunk (an expired upload link)", async () => {
    world(3 * MIB, { putStatus: () => 403 });
    const r = await publishToTikTok("ws1", { title: "hello", videoUrl: VIDEO }, OPTIONS);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("expired") });
  });

  it("does not push for any other refusal", async () => {
    const inits: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("creator_info/query/")) return new Response(JSON.stringify(CREATOR), { status: 200 });
      inits.push(JSON.parse(String(init?.body)).source_info.source);
      return new Response(JSON.stringify({ error: { code: "invalid_param" } }), { status: 400 });
    });
    const r = await publishToTikTok("ws1", { title: "hello", videoUrl: VIDEO }, OPTIONS);
    expect(r.ok).toBe(false);
    expect(inits).toEqual(["PULL_FROM_URL"]);
  });

  it("sends no cover time when none was chosen", async () => {
    const w = world(1 * MIB);
    await publishToTikTok("ws1", { title: "hello", videoUrl: VIDEO }, OPTIONS);
    expect("video_cover_timestamp_ms" in w.inits[0].post_info).toBe(false);
  });
});

describe("TikTok photo music (G-53)", () => {
  function photo() {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("creator_info/query/")) return new Response(JSON.stringify(CREATOR), { status: 200 });
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ data: { publish_id: "p1" }, error: { code: "ok" } }), { status: 200 });
    });
    return bodies;
  }

  it("sends auto_add_music exactly as chosen, and nothing when not chosen", async () => {
    const bodies = photo();
    await publishPhotoToTikTok("ws1", { caption: "x", imageUrl: "https://m.example.test/a.jpg" }, { ...OPTIONS, autoAddMusic: true });
    await publishPhotoToTikTok("ws1", { caption: "x", imageUrl: "https://m.example.test/a.jpg" }, { ...OPTIONS, autoAddMusic: false });
    await publishPhotoToTikTok("ws1", { caption: "x", imageUrl: "https://m.example.test/a.jpg" }, OPTIONS);
    expect(bodies[0].post_info.auto_add_music).toBe(true);
    expect(bodies[1].post_info.auto_add_music).toBe(false);
    expect("auto_add_music" in bodies[2].post_info).toBe(false);
    expect(bodies[0].post_mode).toBe("DIRECT_POST");
  });
});
