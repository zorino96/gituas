import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, update } = vi.hoisted(() => ({ findFirst: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst, update } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));

import { imageTypeOf, isVideoId, setYouTubeThumbnail, thumbnailTiming } from "@/lib/publishers/youtube-thumbnail";
import { fetchVideoStats } from "@/lib/publishers/youtube-engage";

const IMG = "https://media.example.test/merchant/ws1/thumb.png";
const SET = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
}

function serve(handlers: { processing?: string[]; thumb?: Response; image?: Response }) {
  const calls: Call[] = [];
  const processing = [...(handlers.processing ?? ["succeeded"])];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string> });
    if (url === IMG) return handlers.image ?? new Response(new Uint8Array([1, 2, 3, 4, 5, 6]) as unknown as BodyInit, { status: 200 });
    if (url.includes("part=processingDetails")) {
      const st = processing.length > 1 ? processing.shift()! : processing[0];
      if (st === "none") return new Response(JSON.stringify({ items: [] }), { status: 200 });
      return new Response(JSON.stringify({ items: [{ id: "abcdefghijk", processingDetails: { processingStatus: st } }] }), { status: 200 });
    }
    if (url.startsWith(SET)) return handlers.thumb ?? new Response(JSON.stringify({ items: [{ default: { url: "https://i.ytimg.com/d.jpg" }, high: { url: "https://i.ytimg.com/h.jpg" } }] }), { status: 200 });
    return new Response("unexpected", { status: 500 });
  });
  return calls;
}

beforeEach(() => {
  findFirst.mockReset();
  findFirst.mockResolvedValue({ id: "c1", tokenEncrypted: "sealed", refreshTokenEncrypted: null, expiresAt: new Date(Date.now() + 3_600_000), providerAccountId: "UCabc" });
  thumbnailTiming.sleep = async () => undefined;
});
afterEach(() => vi.restoreAllMocks());

describe("YouTube thumbnail (G-60)", () => {
  it("knows a video id and an image type", () => {
    expect(isVideoId("abcdefghijk")).toBe(true);
    expect(isVideoId("short")).toBe(false);
    expect(imageTypeOf("merchant/x/a.JPG")).toBe("image/jpeg");
    expect(imageTypeOf("merchant/x/a.png")).toBe("image/png");
    expect(imageTypeOf("merchant/x/a.webp")).toBeNull();
  });

  it("sets the thumbnail once the video is processed and reports the 50 units", async () => {
    const calls = serve({});
    const r = await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.png" });
    expect(r).toMatchObject({ ok: true, units: 50, url: "https://i.ytimg.com/h.jpg" });
    const set = calls.find((c) => c.url.startsWith(SET))!;
    expect(set.method).toBe("POST");
    expect(set.url).toContain("videoId=abcdefghijk");
    expect(set.headers["Content-Type"]).toBe("image/png");
  });

  it("waits for a Short that is still processing, then sets it", async () => {
    const calls = serve({ processing: ["processing", "processing", "succeeded"] });
    const r = await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.png" });
    expect(r.ok).toBe(true);
    expect(calls.filter((c) => c.url.includes("processingDetails"))).toHaveLength(3);
  });

  it("waits about half a minute for a video uploaded a moment ago", async () => {
    serve({ processing: [...Array(8).fill("processing"), "succeeded"] });
    expect((await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.png" })).ok).toBe(true);
    const waited = (thumbnailTiming.looks - 1) * thumbnailTiming.pauseMs;
    expect(waited).toBeGreaterThanOrEqual(30_000);
    expect(waited).toBeLessThanOrEqual(40_000);
  });

  it("changes nothing and says so when the video is still processing after the waits", async () => {
    const calls = serve({ processing: ["processing"] });
    const r = await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.png" });
    expect(r).toMatchObject({ ok: false, retryable: true });
    expect(calls.some((c) => c.url.startsWith(SET))).toBe(false);
  });

  it("refuses a video that is not on the channel, a wrong id and a wrong picture type, without calling YouTube", async () => {
    const calls = serve({ processing: ["none"] });
    expect(await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.png" })).toMatchObject({ ok: false, error: expect.stringContaining("not found") });
    expect(await setYouTubeThumbnail("ws1", "bad", { url: IMG, pathname: "merchant/ws1/thumb.png" })).toMatchObject({ ok: false });
    expect(await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.webp" })).toMatchObject({ ok: false, error: expect.stringContaining("JPEG or PNG") });
    expect(calls.some((c) => c.url.startsWith(SET))).toBe(false);
  });

  it("turns YouTube's forbidden into words about verifying the channel", async () => {
    serve({ thumb: new Response(JSON.stringify({ error: { errors: [{ reason: "forbidden" }], message: "x" } }), { status: 403 }) });
    const r = await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.png" });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("verify") });
  });

  it("is not connected when there is no credential", async () => {
    findFirst.mockResolvedValue(null);
    serve({});
    expect(await setYouTubeThumbnail("ws1", "abcdefghijk", { url: IMG, pathname: "merchant/ws1/thumb.png" })).toMatchObject({ ok: false, error: expect.stringContaining("not connected") });
  });
});

describe("YouTube video stats (G-62)", () => {
  function stats(videoChannel: string) {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/channels?part=id")) return new Response(JSON.stringify({ items: [{ id: "UCmine" }] }), { status: 200 });
      if (url.includes("/videos?")) {
        return new Response(
          JSON.stringify({ items: [{ id: "abcdefghijk", snippet: { channelId: videoChannel, title: "Cardigan", publishedAt: "2026-11-20T10:00:00Z" }, statistics: { viewCount: "1200", likeCount: "80" }, status: { privacyStatus: "public" } }] }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    });
  }

  it("reads one video of the channel with its lifetime counts", async () => {
    stats("UCmine");
    const r = await fetchVideoStats("ws1", "abcdefghijk");
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ id: "abcdefghijk", title: "Cardigan", views: 1200, likes: 80, privacy: "public", permalinkUrl: "https://youtu.be/abcdefghijk" });
  });

  it("answers 'not found' for a video of another channel", async () => {
    stats("UCother");
    const r = await fetchVideoStats("ws1", "abcdefghijk");
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("not found") });
  });

  it("refuses a malformed id before any call", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect((await fetchVideoStats("ws1", "nope")).ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});
