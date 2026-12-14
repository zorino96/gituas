import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst: vi.fn(), update: vi.fn() } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));

import { db } from "@/lib/db";
import { publishToFacebookPage, watchInDoubt, type DoubtBox } from "@/lib/publishers/facebook";
import { publishToInstagram } from "@/lib/publishers/instagram";

const m = db as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });

type Call = { url: string; init: RequestInit | undefined; body: URLSearchParams };
let calls: Call[];
/** What each Graph call answers, picked by the end of its path; a function may throw to simulate a timeout. */
let answers: Record<string, () => unknown>;

const photoUrl = "https://media.example/story.jpg";
const videoUrl = "https://media.example/story.mp4";
const paths = () => calls.map((c) => new URL(c.url).pathname.replace(/^\/v[\d.]+\//, "").replace(/^\d+\//, ""));
const timeoutError = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  calls = [];
  answers = {};
  m.oAuthCredential.findFirst.mockResolvedValue({ id: "cred1", providerAccountId: "123", tokenEncrypted: "sealed", expiresAt: null });
  m.oAuthCredential.update.mockResolvedValue({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init, body: new URLSearchParams(typeof init?.body === "string" ? init.body : "") });
      const path = new URL(url).pathname;
      const key = Object.keys(answers).find((k) => path.endsWith(k));
      if (key) return answers[key]();
      return json({});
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

describe("Facebook Page story", () => {
  it("photo: uploads it unpublished, then turns it into a story, with no caption", async () => {
    answers["/123/photos"] = () => json({ id: "ph9" });
    answers["/123/photo_stories"] = () => json({ success: true, post_id: "123_story1" });
    answers["/123_story1"] = () => json({ permalink_url: "/stories/123/1" });
    const r = await timed(() => publishToFacebookPage("t1", { message: "never sent", mediaUrl: photoUrl, mediaType: "IMAGE", surface: "STORY" }));
    expect(r).toEqual({ ok: true, externalId: "123_story1", permalinkUrl: "https://www.facebook.com/stories/123/1" });
    expect(paths().slice(0, 2)).toEqual(["photos", "photo_stories"]);
    expect(calls[0].body.get("url")).toBe(photoUrl);
    expect(calls[0].body.get("published")).toBe("false");
    expect(calls[0].body.has("caption")).toBe(false);
    expect(calls[1].body.get("photo_id")).toBe("ph9");
    for (const c of calls.slice(0, 2)) {
      expect(c.body.has("message")).toBe(false);
      expect(c.body.has("caption")).toBe(false);
      expect(c.init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("video: start, upload by file_url header, finish", async () => {
    answers["/123/video_stories"] = (() => {
      let n = 0;
      return () => (n++ === 0 ? json({ video_id: "v7", upload_url: "https://rupload.facebook.com/video-upload/v7" }) : json({ success: true, post_id: "123_story2" }));
    })();
    answers["/video-upload/v7"] = () => json({ success: true });
    const r = await timed(() => publishToFacebookPage("t1", { message: "never sent", mediaUrl: videoUrl, mediaType: "VIDEO", surface: "STORY" }));
    expect(r).toMatchObject({ ok: true, externalId: "123_story2" });
    expect(calls[0].body.get("upload_phase")).toBe("start");
    expect(calls[1].url).toBe("https://rupload.facebook.com/video-upload/v7");
    expect(calls[1].init?.headers).toEqual({ Authorization: "OAuth token", file_url: videoUrl });
    expect(calls[2].body.get("upload_phase")).toBe("finish");
    expect(calls[2].body.get("video_id")).toBe("v7");
    expect(calls.slice(0, 3).every((c) => c.init?.signal instanceof AbortSignal)).toBe(true);
  });

  it("refuses a story with no usable media, without calling Facebook", async () => {
    const r = await publishToFacebookPage("t1", { message: "x", surface: "STORY" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/story needs a photo or video/);
    expect(calls).toHaveLength(0);
  });

  it("reports a Graph error from a story step in the usual words", async () => {
    answers["/123/photos"] = () => json({ id: "ph9" });
    answers["/123/photo_stories"] = () => json({ error: { message: "bad ratio" } }, false);
    const r = await timed(() => publishToFacebookPage("t1", { message: "", mediaUrl: photoUrl, mediaType: "IMAGE", surface: "STORY" }));
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toMatch(/^Facebook story photo_stories 400: .*bad ratio/);
  });

  it("a cut-off first step is a plain failure; a cut-off last step is in doubt", async () => {
    answers["/123/photos"] = () => {
      throw timeoutError();
    };
    const early: DoubtBox = { inDoubt: false };
    const r1 = await watchInDoubt(early, () => timed(() => publishToFacebookPage("t1", { message: "", mediaUrl: photoUrl, mediaType: "IMAGE", surface: "STORY" })));
    expect(r1.ok).toBe(false);
    expect(early.inDoubt).toBe(false);

    answers["/123/photos"] = () => json({ id: "ph9" });
    answers["/123/photo_stories"] = () => {
      throw timeoutError();
    };
    const late: DoubtBox = { inDoubt: false };
    const r2 = await watchInDoubt(late, () => timed(() => publishToFacebookPage("t1", { message: "", mediaUrl: photoUrl, mediaType: "IMAGE", surface: "STORY" })));
    expect(r2.ok).toBe(false);
    expect(r2.error).toMatch(/may still have gone through/);
    expect(late.inDoubt).toBe(true);
  });

  it("a feed post is unchanged: one call to /photos, with its caption", async () => {
    answers["/123/photos"] = () => json({ id: "ph1", post_id: "123_9" });
    const r = await timed(() => publishToFacebookPage("t1", { message: "caption", mediaUrl: photoUrl, mediaType: "IMAGE" }));
    expect(r).toMatchObject({ ok: true, externalId: "123_9" });
    expect(paths()[0]).toBe("photos");
    expect(calls[0].body.get("caption")).toBe("caption");
    expect(calls[0].body.get("published")).toBe("true");
    expect(paths()).not.toContain("photo_stories");
  });
});

describe("Instagram story", () => {
  it("makes a STORIES container with no caption and no share_to_feed, then publishes it", async () => {
    answers["content_publishing_limit"] = () => json({ data: [{ quota_usage: 1, config: { quota_total: 100 } }] });
    answers["/123/media"] = () => json({ id: "c1" });
    answers["/c1"] = () => json({ status_code: "FINISHED" });
    answers["/123/media_publish"] = () => json({ id: "p1" });
    answers["/p1"] = () => json({ permalink: "https://instagram.example/stories/p1" });
    const r = await timed(() => publishToInstagram("t1", { caption: "never sent", mediaUrl: photoUrl, mediaType: "IMAGE", surface: "STORY" }));
    expect(r).toMatchObject({ ok: true, externalId: "p1" });
    const container = calls.find((c) => new URL(c.url).pathname.endsWith("/123/media"))!;
    expect(container.body.get("media_type")).toBe("STORIES");
    expect(container.body.get("image_url")).toBe(photoUrl);
    expect(container.body.has("caption")).toBe(false);
    expect(container.body.has("share_to_feed")).toBe(false);
  });

  it("a story video waits for processing like a Reel, and is parked as pending when it is not ready", async () => {
    answers["content_publishing_limit"] = () => json({ data: [] });
    answers["/123/media"] = () => json({ id: "c2" });
    answers["/c2"] = () => json({ status_code: "IN_PROGRESS" });
    const r = await timed(() => publishToInstagram("t1", { caption: "", mediaUrl: videoUrl, mediaType: "VIDEO", surface: "STORY" }));
    const container = calls.find((c) => new URL(c.url).pathname.endsWith("/123/media"))!;
    expect(container.body.get("media_type")).toBe("STORIES");
    expect(container.body.get("video_url")).toBe(videoUrl);
    expect(r.ok).toBe(false);
    expect(r.pending).toMatchObject({ containerId: "c2" });
    expect(calls.filter((c) => c.url.includes("status_code"))).toHaveLength(9);
  });

  it("a feed photo is unchanged: no media_type, with its caption", async () => {
    answers["content_publishing_limit"] = () => json({ data: [] });
    answers["/123/media"] = () => json({ id: "c3" });
    answers["/c3"] = () => json({ status_code: "FINISHED" });
    answers["/123/media_publish"] = () => json({ id: "p3" });
    await timed(() => publishToInstagram("t1", { caption: "hello", mediaUrl: photoUrl, mediaType: "IMAGE" }));
    const container = calls.find((c) => new URL(c.url).pathname.endsWith("/123/media"))!;
    expect(container.body.has("media_type")).toBe(false);
    expect(container.body.get("caption")).toBe("hello");
  });

  describe("Instagram says FINISHED, then 'Media ID is not available' (9007)", () => {
    const notReady = () => json({ error: { code: 9007, error_subcode: 2207027, message: "Media ID is not available" } }, false);
    beforeEach(() => {
      answers["content_publishing_limit"] = () => json({ data: [] });
      answers["/123/media"] = () => json({ id: "c4" });
      answers["/c4"] = () => json({ status_code: "FINISHED" });
    });
    const publish = () => timed(() => publishToInstagram("t1", { caption: "", mediaUrl: photoUrl, mediaType: "IMAGE", surface: "STORY" }));
    const sent = () => calls.filter((c) => c.url.endsWith("/media_publish")).length;

    it("asks again and publishes once it is ready", async () => {
      let n = 0;
      answers["/123/media_publish"] = () => (++n === 1 ? notReady() : json({ id: "p4" }));
      expect(await publish()).toMatchObject({ ok: true, externalId: "p4" });
      expect(sent()).toBe(2);
    });

    it("is parked, not failed, when it stays that way", async () => {
      answers["/123/media_publish"] = notReady;
      expect(await publish()).toMatchObject({ ok: false, pending: { containerId: "c4", accountId: "123" } });
      expect(sent()).toBe(3);
    });

    it("never repeats any other refusal", async () => {
      answers["/123/media_publish"] = () => json({ error: { code: 190, message: "token" } }, false);
      const r = await publish();
      expect(r.ok).toBe(false);
      expect(r.pending).toBeUndefined();
      expect(sent()).toBe(1);
    });
  });
});
