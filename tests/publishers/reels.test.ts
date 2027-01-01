import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst: vi.fn(), update: vi.fn() }, auditLog: { count: vi.fn() } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));

import { db } from "@/lib/db";
import { publishToFacebookPage, watchInDoubt, type DoubtBox } from "@/lib/publishers/facebook";

const m = db as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });

type Call = { url: string; init: RequestInit | undefined; body: URLSearchParams };
let calls: Call[];
let answers: Record<string, () => unknown>;

const videoUrl = "https://media.example/reel.mp4";
const vertical = { width: 1080, height: 1920, durationSec: 30 };
const paths = () => calls.map((c) => new URL(c.url).pathname.replace(/^\/v[\d.]+\//, "").replace(/^\d+\//, ""));
const timeoutError = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  calls = [];
  answers = {};
  delete process.env.FB_REELS;
  m.oAuthCredential.findFirst.mockResolvedValue({ id: "cred1", providerAccountId: "123", tokenEncrypted: "sealed", expiresAt: null });
  m.oAuthCredential.update.mockResolvedValue({});
  m.auditLog.count.mockResolvedValue(0);
  answers["/123/video_reels"] = (() => {
    let n = 0;
    return () => (n++ === 0 ? json({ video_id: "v7", upload_url: "https://rupload.facebook.com/video-upload/v7" }) : json({ success: true }));
  })();
  answers["/video-upload/v7"] = () => json({ success: true });
  answers["/v7"] = () => json({ status: { video_status: "ready", publishing_phase: { publish_status: "published" } }, permalink_url: "/reel/7" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init, body: new URLSearchParams(typeof init?.body === "string" ? init.body : "") });
      const path = new URL(url).pathname;
      const key = Object.keys(answers).find((k) => path.endsWith(k));
      return key ? answers[key]() : json({});
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function timed<T>(work: () => Promise<T>): Promise<T> {
  const running = work();
  await vi.runAllTimersAsync();
  return running;
}

describe("Facebook Reel", () => {
  it("a vertical video in AUTO goes through start, upload by file_url, finish, then a status check", async () => {
    const r = await timed(() => publishToFacebookPage("t1", { message: "Hello #reel", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "AUTO", videoInfo: vertical }));
    expect(r).toMatchObject({ ok: true, externalId: "v7", reel: "123", permalinkUrl: "https://www.facebook.com/reel/7" });
    expect(paths().slice(0, 3)).toEqual(["video_reels", "/video-upload/v7", "video_reels"]);
    expect(calls[0].body.get("upload_phase")).toBe("start");
    expect((calls[1].init?.headers as Record<string, string>).file_url).toBe(videoUrl);
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe("OAuth token");
    expect(calls[2].body.get("upload_phase")).toBe("finish");
    expect(calls[2].body.get("video_id")).toBe("v7");
    expect(calls[2].body.get("video_state")).toBe("PUBLISHED");
    expect(calls[2].body.get("description")).toBe("Hello #reel");
    expect(calls[2].body.has("is_ai_generated")).toBe(false);
    expect(paths().some((p) => p === "videos")).toBe(false);
  });

  it("sends is_ai_generated when the video was made by AI", async () => {
    await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical, aiGenerated: true }));
    expect(calls[2].body.get("is_ai_generated")).toBe("true");
  });

  it("a landscape video in AUTO stays a plain /videos post", async () => {
    answers["/123/videos"] = () => json({ id: "plain1" });
    const r = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "AUTO", videoInfo: { width: 1920, height: 1080, durationSec: 20 } }));
    expect(r).toMatchObject({ ok: true, externalId: "plain1" });
    expect(r.reel).toBeUndefined();
    expect(paths()[0]).toBe("videos");
  });

  it("with no videoFormat (every older caller) the video is posted exactly as before", async () => {
    answers["/123/videos"] = () => json({ id: "plain2" });
    await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO" }));
    expect(paths()[0]).toBe("videos");
    expect(m.auditLog.count).not.toHaveBeenCalled();
  });

  it("an unknown shape in AUTO stays a plain video; a chosen REEL goes ahead and lets Facebook judge", async () => {
    answers["/123/videos"] = () => json({ id: "plain3" });
    await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "AUTO", videoInfo: null }));
    expect(paths()[0]).toBe("videos");
    calls = [];
    const r = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: null }));
    expect(r).toMatchObject({ ok: true, reel: "123" });
  });

  it("a chosen REEL that cannot be one is refused in words, with no Graph call", async () => {
    const r = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: { width: 1920, height: 1080, durationSec: 20 } }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("vertical 9:16") });
    expect(calls).toHaveLength(0);
  });

  it("enforces 30 Reels per Page per 24 hours: AUTO falls back to a plain video, REEL says so", async () => {
    m.auditLog.count.mockResolvedValue(30);
    answers["/123/videos"] = () => json({ id: "plain4" });
    const auto = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "AUTO", videoInfo: vertical }));
    expect(auto).toMatchObject({ ok: true, externalId: "plain4" });
    expect(m.auditLog.count.mock.calls[0][0].where).toMatchObject({ tenantId: "t1", action: "app.publish", metadata: { path: ["reel"], equals: "123" } });
    calls = [];
    const reel = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical }));
    expect(reel).toMatchObject({ ok: false, error: expect.stringContaining("30 Reels") });
    expect(calls).toHaveLength(0);
  });

  it("FB_REELS=0 switches the feature off", async () => {
    process.env.FB_REELS = "0";
    answers["/123/videos"] = () => json({ id: "plain5" });
    await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "AUTO", videoInfo: vertical }));
    expect(paths()[0]).toBe("videos");
  });

  it("a processing error found while polling is a failure", async () => {
    answers["/v7"] = () => json({ status: { video_status: "error", processing_phase: { status: "error", error: { message: "bad codec" } } } });
    const r = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "AUTO", videoInfo: vertical }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("could not process") });
  });

  it("an unreadable status never turns an accepted Reel into a failure", async () => {
    answers["/v7"] = () => {
      throw new Error("network");
    };
    const r = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "AUTO", videoInfo: vertical }));
    expect(r).toMatchObject({ ok: true, externalId: "v7", reel: "123" });
  });

  it("a draft and a scheduled Reel send video_state (and the time as unix seconds)", async () => {
    await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical, reelState: "DRAFT" }));
    expect(calls[2].body.get("video_state")).toBe("DRAFT");
    calls = [];
    answers["/123/video_reels"] = (() => {
      let n = 0;
      return () => (n++ === 0 ? json({ video_id: "v7", upload_url: "https://rupload.facebook.com/video-upload/v7" }) : json({ success: true }));
    })();
    const at = new Date(Date.now() + 3 * 3_600_000);
    await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical, reelState: "SCHEDULED", scheduledAt: at }));
    expect(calls[2].body.get("video_state")).toBe("SCHEDULED");
    expect(calls[2].body.get("scheduled_publish_time")).toBe(String(Math.floor(at.getTime() / 1000)));
    calls = [];
    const soon = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical, reelState: "SCHEDULED", scheduledAt: new Date(Date.now() + 60_000) }));
    expect(soon.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("a timeout while uploading is a plain failure; a cut-off finish call sets the doubt box", async () => {
    answers["/video-upload/v7"] = () => {
      throw timeoutError();
    };
    const early = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical }));
    expect(early).toMatchObject({ ok: false, error: expect.stringContaining("while preparing") });

    answers["/video-upload/v7"] = () => json({ success: true });
    let n = 0;
    answers["/123/video_reels"] = () => {
      if (n++ === 0) return json({ video_id: "v7", upload_url: "https://rupload.facebook.com/video-upload/v7" });
      throw timeoutError();
    };
    const box: DoubtBox = { inDoubt: false };
    const late = await timed(() => watchInDoubt(box, () => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical })));
    expect(late).toMatchObject({ ok: false, error: expect.stringContaining("may still have gone through") });
    expect(box.inDoubt).toBe(true);
  });

  it("after a slow upload the accepted Reel is not looked at again and again: the answer comes in time", async () => {
    answers["/video-upload/v7"] = () => new Promise((r) => setTimeout(() => r(json({ success: true })), 34_000));
    answers["/v7"] = () => json({ status: { video_status: "processing" }, permalink_url: "/reel/7" });
    const t0 = Date.now();
    const r = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: videoUrl, mediaType: "VIDEO", videoFormat: "REEL", videoInfo: vertical }));
    expect(r).toMatchObject({ ok: true, externalId: "v7" });
    expect(calls.filter((c) => c.url.includes("fields=status"))).toHaveLength(0);
    expect(Date.now() - t0).toBeLessThan(45_000);
  });

  it("a story or photo never becomes a Reel", async () => {
    answers["/123/photos"] = () => json({ id: "p1", post_id: "123_p1" });
    await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: "https://media.example/a.jpg", mediaType: "IMAGE", videoFormat: "AUTO" }));
    expect(paths()[0]).toBe("photos");
  });
});
