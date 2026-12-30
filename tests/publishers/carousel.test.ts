import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Carousel / multi-media posts at the platform layer, with a mocked fetch: Instagram carousel (children, polling, CAROUSEL container,
// pending), Facebook post with several photos (unpublished photos, then one /feed with attached_media), TikTok photo post with
// several photos. The single-media paths are covered by graph-timeouts.test.ts and stories.test.ts and must keep passing.

vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst: vi.fn(), update: vi.fn() } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));
vi.mock("@/lib/oauth/account-scope", () => ({ accountWhere: () => ({}) }));

import { db } from "@/lib/db";
import { publishToFacebookPage, watchInDoubt, type DoubtBox } from "@/lib/publishers/facebook";
import { publishToInstagram } from "@/lib/publishers/instagram";
import { publishPhotoToTikTok } from "@/lib/publishers/tiktok";

const m = db as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });

type Call = { url: string; init: RequestInit | undefined; body: URLSearchParams };
let calls: Call[];
/** What each call answers, picked by the end of its path; a function may throw to simulate a timeout. Several answers are used in order. */
let answers: Record<string, (n: number, call: Call) => unknown>;
const counts: Record<string, number> = {};

const img = (n: number) => `https://media.example/p${n}.jpg`;
const vid = (n: number) => `https://media.example/v${n}.mp4`;
const paths = () => calls.map((c) => new URL(c.url).pathname.replace(/^\/v[\d.]+\//, "").replace(/^\d+\//, ""));
const timeoutError = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  calls = [];
  answers = {};
  for (const k of Object.keys(counts)) delete counts[k];
  m.oAuthCredential.findFirst.mockResolvedValue({ id: "cred1", providerAccountId: "123", tokenEncrypted: "sealed", expiresAt: null, scopes: [] });
  m.oAuthCredential.update.mockResolvedValue({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { url, init, body: new URLSearchParams(typeof init?.body === "string" ? init.body : "") };
      calls.push(call);
      const path = new URL(url).pathname;
      const key = Object.keys(answers).find((k) => path.endsWith(k));
      if (key) {
        counts[key] = (counts[key] ?? 0) + 1;
        return answers[key](counts[key], call);
      }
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

describe("Instagram carousel", () => {
  /** Children get ids c1, c2, ...; the carousel container is "car1". */
  function wireMedia(childStatus: (id: string, n: number) => string = () => "FINISHED") {
    let child = 0;
    answers["/123/media"] = (_n, call) => (call.body.get("media_type") === "CAROUSEL" ? json({ id: "car1" }) : json({ id: `c${++child}` }));
    for (let i = 1; i <= 10; i++) answers[`/c${i}`] = (n) => json({ status_code: childStatus(`c${i}`, n) });
    answers["/car1"] = () => json({ status_code: "FINISHED" });
    answers["/123/media_publish"] = () => json({ id: "ig1" });
    answers["/ig1"] = () => json({ permalink: "https://www.instagram.com/p/ig1/" });
  }

  it("pictures: a child per picture, then one CAROUSEL container with the caption, then publish; returns the post URL", async () => {
    wireMedia();
    const items = [1, 2, 3].map((n) => ({ mediaUrl: img(n), mediaType: "IMAGE" as const }));
    const r = await timed(() => publishToInstagram("t1", { caption: "Summer sale", mediaUrl: img(1), mediaType: "IMAGE", items }));
    expect(r).toEqual({ ok: true, externalId: "ig1", permalinkUrl: "https://www.instagram.com/p/ig1/" });
    const media = calls.filter((c) => new URL(c.url).pathname.endsWith("/123/media"));
    expect(media).toHaveLength(4);
    // The children: carousel items, in order, no caption.
    expect(media.slice(0, 3).map((c) => c.body.get("image_url"))).toEqual([img(1), img(2), img(3)]);
    for (const c of media.slice(0, 3)) {
      expect(c.body.get("is_carousel_item")).toBe("true");
      expect(c.body.has("caption")).toBe(false);
      expect(c.body.has("media_type")).toBe(false);
    }
    // The carousel container holds the children in order, with the caption.
    const carousel = media[3].body;
    expect(carousel.get("media_type")).toBe("CAROUSEL");
    expect(carousel.get("children")).toBe("c1,c2,c3");
    expect(carousel.get("caption")).toBe("Summer sale");
    expect(carousel.has("share_to_feed")).toBe(false);
    expect(carousel.has("image_url")).toBe(false);
    // Published with the carousel container, not a child.
    const publish = calls.find((c) => new URL(c.url).pathname.endsWith("/media_publish"))!;
    expect(publish.body.get("creation_id")).toBe("car1");
    // Every call has a timeout.
    for (const c of calls) expect(c.init?.signal ?? (c.url.includes("content_publishing_limit") ? true : null)).toBeTruthy();
  });

  it("mixed pictures and videos: a video child has media_type VIDEO and is polled until FINISHED before the carousel is made", async () => {
    wireMedia((id, n) => (id === "c2" && n < 3 ? "IN_PROGRESS" : "FINISHED"));
    const items = [
      { mediaUrl: img(1), mediaType: "IMAGE" as const },
      { mediaUrl: vid(2), mediaType: "VIDEO" as const },
    ];
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: img(1), mediaType: "IMAGE", items }));
    expect(r).toMatchObject({ ok: true, externalId: "ig1" });
    const media = calls.filter((c) => new URL(c.url).pathname.endsWith("/123/media"));
    expect(media[1].body.get("video_url")).toBe(vid(2));
    expect(media[1].body.get("media_type")).toBe("VIDEO");
    expect(media[1].body.get("is_carousel_item")).toBe("true");
    // Only the video child is polled (a picture child is ready at once), and the carousel container comes after the last poll.
    const order = paths();
    expect(order.filter((p) => p === "c1")).toHaveLength(0);
    expect(order.filter((p) => p === "c2")).toHaveLength(3);
    expect(order.lastIndexOf("c2")).toBeLessThan(order.lastIndexOf("media"));
    expect(media[2].body.get("media_type")).toBe("CAROUSEL");
  });

  it("a child that fails is reported with its position, and nothing is published", async () => {
    wireMedia((id) => (id === "c2" ? "ERROR" : "FINISHED"));
    const items = [
      { mediaUrl: vid(1), mediaType: "VIDEO" as const },
      { mediaUrl: vid(2), mediaType: "VIDEO" as const },
    ];
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: vid(1), mediaType: "VIDEO", items }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("item 2 status: ERROR") });
    expect(paths()).not.toContain("media_publish");
  });

  it("a child container that Instagram refuses is an error naming the item", async () => {
    let child = 0;
    answers["/123/media"] = () => (++child === 2 ? json({ error: { message: "bad image" } }, false) : json({ id: `c${child}` }));
    const items = [1, 2].map((n) => ({ mediaUrl: img(n), mediaType: "IMAGE" as const }));
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: img(1), mediaType: "IMAGE", items }));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/carousel item 2 400.*bad image/) });
    expect(paths()).not.toContain("media_publish");
  });

  it("a carousel container still processing is parked: the result carries the CAROUSEL container id for the pending row", async () => {
    wireMedia();
    answers["/car1"] = () => json({ status_code: "IN_PROGRESS" });
    const items = [1, 2].map((n) => ({ mediaUrl: img(n), mediaType: "IMAGE" as const }));
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: img(1), mediaType: "IMAGE", items }));
    expect(r).toMatchObject({ ok: false, pending: { containerId: "car1", accountId: "123" } });
    expect(paths()).not.toContain("media_publish");
  });

  it("video children still processing when the polls run out: the items are parked, and no carousel is made from an unfinished video (Instagram fails it)", async () => {
    wireMedia((id) => (id === "c1" ? "IN_PROGRESS" : "FINISHED"));
    answers["/car1"] = () => json({ status_code: "IN_PROGRESS" });
    const items = [
      { mediaUrl: vid(1), mediaType: "VIDEO" as const },
      { mediaUrl: img(2), mediaType: "IMAGE" as const },
    ];
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: vid(1), mediaType: "VIDEO", items }));
    expect(r).toMatchObject({ ok: false, pending: { containerId: "c1", accountId: "123", carousel: { children: ["c1", "c2"], caption: "c" } } });
    expect(calls.filter((c) => c.body.get("media_type") === "CAROUSEL")).toHaveLength(0);
    // The whole publish stays inside the single poll budget (children and container together).
    expect(paths().filter((p) => /^c\d|^car/.test(p)).length).toBeLessThanOrEqual(9 + 1);
  });

  it("a timeout while the children are made is a plain failure with no publish call", async () => {
    answers["/123/media"] = () => {
      throw timeoutError();
    };
    const items = [1, 2].map((n) => ({ mediaUrl: img(n), mediaType: "IMAGE" as const }));
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: img(1), mediaType: "IMAGE", items }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("did not answer while preparing") });
    expect(paths()).not.toContain("media_publish");
  });

  it("a carousel is never a story, and a list of one is the single post it always was", async () => {
    const one = [{ mediaUrl: img(1), mediaType: "IMAGE" as const }];
    const refused = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: img(1), mediaType: "IMAGE", surface: "STORY", items: [...one, ...one] }));
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("story") });
    expect(calls.filter((c) => new URL(c.url).pathname.endsWith("/media"))).toHaveLength(0);

    answers["/123/media"] = () => json({ id: "single1" });
    answers["/single1"] = () => json({ status_code: "FINISHED" });
    answers["/123/media_publish"] = () => json({ id: "ig9" });
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: img(1), mediaType: "IMAGE", items: one }));
    expect(r).toMatchObject({ ok: true, externalId: "ig9" });
    const created = calls.find((c) => new URL(c.url).pathname.endsWith("/123/media"))!;
    expect(created.body.get("image_url")).toBe(img(1));
    expect(created.body.has("is_carousel_item")).toBe(false);
    expect(created.body.get("caption")).toBe("c");
  });

  it("refuses more than 10 items before any call", async () => {
    const items = Array.from({ length: 11 }, (_, n) => ({ mediaUrl: img(n), mediaType: "IMAGE" as const }));
    const r = await timed(() => publishToInstagram("t1", { caption: "c", mediaUrl: img(0), mediaType: "IMAGE", items }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("at most 10") });
    expect(calls.filter((c) => new URL(c.url).pathname.endsWith("/media"))).toHaveLength(0);
  });
});

describe("Facebook post with several photos", () => {
  const items = [1, 2, 3].map((n) => ({ mediaUrl: img(n), mediaType: "IMAGE" as const }));
  let photo = 0;
  beforeEach(() => {
    photo = 0;
    answers["/123/photos"] = () => json({ id: `ph${++photo}` });
    answers["/123/feed"] = () => json({ id: "123_post1" });
    answers["/123_post1"] = () => json({ permalink_url: "/123/posts/1" });
  });

  it("uploads every photo unpublished, then one /feed post attaches them in order with the caption", async () => {
    const r = await timed(() => publishToFacebookPage("t1", { message: "Three shoes", mediaUrl: img(1), mediaType: "IMAGE", items }));
    expect(r).toEqual({ ok: true, externalId: "123_post1", permalinkUrl: "https://www.facebook.com/123/posts/1" });
    const uploads = calls.filter((c) => new URL(c.url).pathname.endsWith("/photos"));
    expect(uploads.map((c) => c.body.get("url"))).toEqual([img(1), img(2), img(3)]);
    for (const c of uploads) {
      expect(c.body.get("published")).toBe("false");
      expect(c.init?.signal).toBeInstanceOf(AbortSignal);
    }
    const feed = calls.find((c) => new URL(c.url).pathname.endsWith("/feed"))!;
    expect(feed.body.get("message")).toBe("Three shoes");
    expect(JSON.parse(feed.body.get("attached_media")!)).toEqual([{ media_fbid: "ph1" }, { media_fbid: "ph2" }, { media_fbid: "ph3" }]);
    expect(feed.init?.signal).toBeInstanceOf(AbortSignal);
    // The feed call comes after every upload.
    expect(paths().indexOf("feed")).toBeGreaterThan(paths().lastIndexOf("photos"));
  });

  it("refuses a video in the list before any call (a Page post cannot mix them), and more than 10 photos", async () => {
    const withVideo = [...items, { mediaUrl: vid(4), mediaType: "VIDEO" as const }];
    const r = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: img(1), mediaType: "IMAGE", items: withVideo }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("photos only") });
    const many = Array.from({ length: 11 }, (_, n) => ({ mediaUrl: img(n), mediaType: "IMAGE" as const }));
    const r2 = await timed(() => publishToFacebookPage("t1", { message: "x", mediaUrl: img(0), mediaType: "IMAGE", items: many }));
    expect(r2).toMatchObject({ ok: false, error: expect.stringContaining("at most 10") });
    expect(calls).toHaveLength(0);
  });

  it("a photo upload that fails stops the post: nothing is published and the doubt box stays clear", async () => {
    answers["/123/photos"] = () => json({ error: { message: "cannot fetch image" } }, false);
    const box: DoubtBox = { inDoubt: false };
    const r = await timed(() => watchInDoubt(box, () => publishToFacebookPage("t1", { message: "x", mediaUrl: img(1), mediaType: "IMAGE", items })));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Facebook post photo \d 400.*cannot fetch image/) });
    expect(paths()).not.toContain("feed");
    expect(box.inDoubt).toBe(false);
  });

  it("a timeout while uploading is a plain failure; a timeout of the /feed call may be live and sets the doubt box", async () => {
    answers["/123/photos"] = (n) => {
      if (n === 2) throw timeoutError();
      return json({ id: `ph${n}` });
    };
    const box1: DoubtBox = { inDoubt: false };
    const r1 = await timed(() => watchInDoubt(box1, () => publishToFacebookPage("t1", { message: "x", mediaUrl: img(1), mediaType: "IMAGE", items })));
    expect(r1).toMatchObject({ ok: false, error: expect.stringContaining("while uploading") });
    expect(box1.inDoubt).toBe(false);
    expect(paths()).not.toContain("feed");

    calls = [];
    for (const k of Object.keys(counts)) delete counts[k];
    answers["/123/photos"] = () => json({ id: `ph${++photo}` });
    answers["/123/feed"] = () => {
      throw timeoutError();
    };
    const box2: DoubtBox = { inDoubt: false };
    const r2 = await timed(() => watchInDoubt(box2, () => publishToFacebookPage("t1", { message: "x", mediaUrl: img(1), mediaType: "IMAGE", items })));
    expect(r2).toMatchObject({ ok: false, error: expect.stringContaining("may still have gone through") });
    expect(box2.inDoubt).toBe(true);
  });

  it("a list of one photo is the ordinary single-photo post", async () => {
    answers["/123/photos"] = () => json({ id: "ph1", post_id: "123_1" });
    answers["/123_1"] = () => json({});
    const r = await timed(() => publishToFacebookPage("t1", { message: "one", mediaUrl: img(1), mediaType: "IMAGE", items: [items[0]] }));
    expect(r).toMatchObject({ ok: true, externalId: "123_1" });
    expect(calls[0].body.get("published")).toBe("true");
    expect(calls[0].body.get("caption")).toBe("one");
    expect(paths()).not.toContain("feed");
  });
});

describe("TikTok photo post with several photos", () => {
  const options = { privacyLevel: "SELF_ONLY", disableComment: false, brandOrganicToggle: false, brandContentToggle: false };
  const info = { error: { code: "ok" }, data: { privacy_level_options: ["SELF_ONLY"], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 } };
  beforeEach(() => {
    m.oAuthCredential.findFirst.mockResolvedValue({ id: "cred1", providerAccountId: "tt1", tokenEncrypted: "sealed", expiresAt: null });
    answers["/creator_info/query/"] = () => json(info);
    answers["/content/init/"] = () => json({ error: { code: "ok" }, data: { publish_id: "pub42" } });
  });
  const initBody = () => JSON.parse(calls.find((c) => c.url.endsWith("/content/init/"))!.init!.body as string);

  it("sends every photo in photo_images, the first is the cover, mode PHOTO", async () => {
    const urls = [1, 2, 3, 4].map((n) => `https://media.gituas.com/m/merchant/t1/p${n}.jpg`);
    const r = await timed(() => publishPhotoToTikTok("t1", { caption: "Look 1\nsecond line", imageUrls: urls }, options));
    expect(r).toEqual({ ok: true, externalId: "pub42" });
    const body = initBody();
    expect(body.media_type).toBe("PHOTO");
    expect(body.source_info).toEqual({ source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: urls });
    expect(body.post_info).toMatchObject({ title: "Look 1", description: "Look 1\nsecond line", privacy_level: "SELF_ONLY" });
    expect(calls.find((c) => c.url.endsWith("/content/init/"))!.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("a single imageUrl still sends one photo, exactly as before", async () => {
    await timed(() => publishPhotoToTikTok("t1", { caption: "one", imageUrl: "https://media.gituas.com/m/merchant/t1/a.jpg" }, options));
    expect(initBody().source_info).toEqual({ source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: ["https://media.gituas.com/m/merchant/t1/a.jpg"] });
  });

  it("refuses no photos, more than 35 and a non-https address before any call", async () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => `https://media.gituas.com/m/merchant/t1/p${i}.jpg`);
    expect(await timed(() => publishPhotoToTikTok("t1", { caption: "x" }, options))).toMatchObject({ ok: false });
    expect(await timed(() => publishPhotoToTikTok("t1", { caption: "x", imageUrls: some(36) }, options))).toMatchObject({ ok: false, error: expect.stringContaining("at most 35") });
    expect(await timed(() => publishPhotoToTikTok("t1", { caption: "x", imageUrls: [...some(2), "http://x/y.jpg"] }, options))).toMatchObject({ ok: false, error: expect.stringContaining("https") });
    expect(calls).toHaveLength(0);
  });
});
