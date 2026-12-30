import { beforeEach, describe, expect, it, vi } from "vitest";

// Carousel / multi-media posts in the publishing core (CAR-1): the list reaches each publisher in order, the refusals are sentences in
// the viewer's language and publish nothing at all, and a single post (or a list of one) behaves exactly as before.

const create = vi.fn(async (_a: unknown) => ({}));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: (a: unknown) => create(a) } } }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] })) }));
const fbPublish = vi.fn();
vi.mock("@/lib/publishers/facebook", () => ({ publishToFacebookPage: (...a: unknown[]) => fbPublish(...a) }));
const igPublish = vi.fn();
vi.mock("@/lib/publishers/instagram", () => ({ publishToInstagram: (...a: unknown[]) => igPublish(...a) }));
const ytPublish = vi.fn();
vi.mock("@/lib/merchant/ig-fit", () => ({ igFeedUrl: async (f: { url: string }) => f.url }));
vi.mock("@/lib/publishers/youtube", () => ({ publishToYouTube: (...a: unknown[]) => ytPublish(...a) }));
const ttContext = vi.fn();
const ttVideo = vi.fn();
const ttPhoto = vi.fn();
vi.mock("@/lib/publishers/tiktok", () => ({ getTikTokPostContext: (...a: unknown[]) => ttContext(...a), publishPhotoToTikTok: (...a: unknown[]) => ttPhoto(...a), publishToTikTok: (...a: unknown[]) => ttVideo(...a) }));
const tag = vi.fn();
vi.mock("@/lib/shop/state", () => ({ tagPublishedPost: (...a: unknown[]) => tag(...a) }));
const park = vi.fn();
vi.mock("@/lib/publishers/instagram-finish", () => ({ parkInstagramContainer: (...a: unknown[]) => park(...a) }));

import { publishForWorkspace, type PublishInput } from "@/lib/merchant/publish-core";
import { carouselProblem, mediaOfPost } from "@/lib/merchant/carousel";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const ws = { id: "t1", kind: "MERCHANT" as const, role: "OWNER" as never };
const photo = (n: number) => ({ url: `https://media.gituas.com/merchant/t1/p${n}.jpg`, pathname: `merchant/t1/p${n}.jpg`, type: "IMAGE" as const });
const video = (n: number) => ({ url: `https://media.gituas.com/merchant/t1/v${n}.mp4`, pathname: `merchant/t1/v${n}.mp4`, type: "VIDEO" as const });
const post = (over: Partial<PublishInput> = {}): PublishInput => ({ caption: "New collection", targets: ["FB", "IG"], mediaList: [photo(1), photo(2), photo(3)], ...over });
const m = en.actions.publish;
const none = () => {
  for (const f of [fbPublish, igPublish, ytPublish, ttPhoto, ttVideo]) expect(f).not.toHaveBeenCalled();
};

beforeEach(() => {
  for (const f of [create, fbPublish, igPublish, ytPublish, ttContext, ttVideo, ttPhoto, tag, park]) f.mockReset();
  create.mockResolvedValue({});
  tag.mockResolvedValue(undefined);
  fbPublish.mockResolvedValue({ ok: true, externalId: "fb1", permalinkUrl: "https://fb/1" });
  igPublish.mockResolvedValue({ ok: true, externalId: "ig1", permalinkUrl: "https://ig/1" });
  ttContext.mockResolvedValue({ privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: 600 });
  ttPhoto.mockResolvedValue({ ok: true, externalId: "pub1" });
});

describe("a carousel reaches every platform in order", () => {
  it("Instagram gets the whole list (pictures and videos mixed), Facebook the pictures, both with the caption and the post URL back", async () => {
    const r = await publishForWorkspace(ws, post({ targets: ["IG"], mediaList: [photo(1), video(2), photo(3)] }), en);
    expect(r).toMatchObject([{ target: "IG", ok: true, url: "https://ig/1", externalId: "ig1" }]);
    expect(igPublish.mock.calls[0][1]).toEqual({
      caption: "New collection",
      mediaUrl: photo(1).url,
      mediaType: "IMAGE",
      items: [
        { mediaUrl: photo(1).url, mediaType: "IMAGE" },
        { mediaUrl: video(2).url, mediaType: "VIDEO" },
        { mediaUrl: photo(3).url, mediaType: "IMAGE" },
      ],
    });

    const both = await publishForWorkspace(ws, post(), en);
    expect(both).toMatchObject([
      { target: "FB", ok: true, url: "https://fb/1" },
      { target: "IG", ok: true, url: "https://ig/1" },
    ]);
    expect(fbPublish.mock.calls[0][1]).toEqual({
      message: "New collection",
      mediaUrl: photo(1).url,
      mediaType: "IMAGE",
      items: [photo(1), photo(2), photo(3)].map((p) => ({ mediaUrl: p.url, mediaType: "IMAGE" })),
    });
    // The audit rows say how many files the post had.
    expect(create.mock.calls.map((c) => (c[0] as { data: { metadata: { items?: number } } }).data.metadata.items)).toEqual([3, 3, 3]);
  });

  it("an Instagram carousel still processing is parked with the carousel container the publisher returned", async () => {
    igPublish.mockResolvedValue({ ok: false, error: "still processing", pending: { containerId: "car1", accountId: "ig-acc" } });
    park.mockResolvedValue(true);
    const r = await publishForWorkspace(ws, post({ targets: ["IG"] }), en);
    expect(park).toHaveBeenCalledWith({ tenantId: "t1", igUserId: "ig-acc", containerId: "car1", draftId: undefined });
    expect(r).toMatchObject([{ target: "IG", ok: false, pending: true, error: m.igProcessing }]);
  });

  it("the items of a carousel whose videos are not ready are parked with their caption", async () => {
    const carousel = { children: ["c1", "c2"], caption: "New collection" };
    igPublish.mockResolvedValue({ ok: false, error: "still processing", pending: { containerId: "c1", accountId: "ig-acc", carousel } });
    park.mockResolvedValue(true);
    expect(await publishForWorkspace(ws, post({ targets: ["IG"] }), en)).toMatchObject([{ target: "IG", pending: true, containerId: "c1" }]);
    expect(park).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "t1", igUserId: "ig-acc", containerId: "c1", carousel }));
  });

  it("TikTok gets every photo from the verified media origin, in order, as one photo post", async () => {
    const tt = { privacy: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false, commercial: false, yourBrand: false, branded: false };
    const r = await publishForWorkspace(ws, post({ targets: ["TT"], tiktok: tt }), en);
    expect(r).toMatchObject([{ target: "TT", ok: true, publishId: "pub1" }]);
    expect(ttVideo).not.toHaveBeenCalled();
    const [tenant, content, options] = ttPhoto.mock.calls[0];
    expect(tenant).toBe("t1");
    expect(content.caption).toBe("New collection");
    expect(content.imageUrl).toBeUndefined();
    expect(content.imageUrls).toHaveLength(3);
    expect(content.imageUrls.map((u: string) => u.replace(/^https:\/\/[^/]+/, ""))).toEqual(["/m/merchant/t1/p1.jpg", "/m/merchant/t1/p2.jpg", "/m/merchant/t1/p3.jpg"]);
    expect(new Set(content.imageUrls.map((u: string) => new URL(u).origin)).size).toBe(1);
    expect(options).toMatchObject({ privacyLevel: "SELF_ONLY", disableComment: false });
  });

  it("a stored post keeps working: the list wins over the single media, and both together are fine", async () => {
    await publishForWorkspace(ws, post({ targets: ["IG"], media: photo(1), mediaList: [photo(1), photo(2)] }), en);
    expect(igPublish.mock.calls[0][1].items).toHaveLength(2);
  });
});

describe("single posts are unchanged", () => {
  it("no list: exactly the arguments of today, with no items", async () => {
    await publishForWorkspace(ws, { caption: "hello", targets: ["FB", "IG"], media: photo(1) }, en);
    expect(fbPublish.mock.calls[0][1]).toEqual({ message: "hello", mediaUrl: photo(1).url, mediaType: "IMAGE" });
    expect(igPublish.mock.calls[0][1]).toEqual({ caption: "hello", mediaUrl: photo(1).url, mediaType: "IMAGE" });
  });

  it("a list of one is the single post (no items), and an empty list means the single media", async () => {
    await publishForWorkspace(ws, post({ mediaList: [photo(2)] }), en);
    expect(fbPublish.mock.calls[0][1]).toEqual({ message: "New collection", mediaUrl: photo(2).url, mediaType: "IMAGE" });
    expect(igPublish.mock.calls[0][1]).toEqual({ caption: "New collection", mediaUrl: photo(2).url, mediaType: "IMAGE" });
    fbPublish.mockClear();
    await publishForWorkspace(ws, post({ targets: ["FB"], media: photo(1), mediaList: [] }), en);
    expect(fbPublish.mock.calls[0][1]).toEqual({ message: "New collection", mediaUrl: photo(1).url, mediaType: "IMAGE" });
    expect(create.mock.calls.every((c) => !("items" in (c[0] as { data: { metadata: object } }).data.metadata))).toBe(true);
  });

  it("a text-only post is still a text-only post", async () => {
    await publishForWorkspace(ws, { caption: "words", targets: ["FB"] }, en);
    expect(fbPublish.mock.calls[0][1]).toEqual({ message: "words", mediaUrl: undefined, mediaType: undefined });
  });
});

describe("refusals: a clear sentence, in the viewer's language, and nothing is published anywhere", () => {
  it("a video in a list for Facebook, even when Instagram alone could take it", async () => {
    const r = await publishForWorkspace(ws, post({ mediaList: [photo(1), video(2)] }), en);
    expect(r).toEqual({ error: m.carouselFbPhotosOnly });
    expect(m.carouselFbPhotosOnly).toMatch(/photos only/);
    none();
  });

  it("a video in a list for TikTok", async () => {
    const tt = { privacy: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false, commercial: false, yourBrand: false, branded: false };
    const r = await publishForWorkspace(ws, post({ targets: ["TT"], mediaList: [photo(1), video(2)], tiktok: tt }), en);
    expect(r).toEqual({ error: m.carouselTtPhotosOnly });
    none();
  });

  it("a list for YouTube (even with a video list), and more than 10, and a list for a story", async () => {
    const yt = { title: "t", description: "d", privacy: "private" as const, madeForKids: false };
    expect(await publishForWorkspace(ws, post({ targets: ["YT"], mediaList: [video(1), video(2)], youtube: yt }), en)).toEqual({ error: m.carouselNoYoutube });
    expect(await publishForWorkspace(ws, post({ mediaList: Array.from({ length: 11 }, (_, n) => photo(n)) }), en)).toEqual({ error: m.carouselTooMany });
    expect(await publishForWorkspace(ws, post({ surface: "STORY" }), en)).toEqual({ error: m.storyOneMedia });
    none();
  });

  it("10 is the limit, not 9", async () => {
    const r = await publishForWorkspace(ws, post({ targets: ["IG"], mediaList: Array.from({ length: 10 }, (_, n) => photo(n)) }), en);
    expect(r).toMatchObject([{ target: "IG", ok: true }]);
    expect(igPublish.mock.calls[0][1].items).toHaveLength(10);
  });

  it("a file of another workspace, a PNG for Instagram, a malformed item", async () => {
    const other = { url: "https://media.gituas.com/merchant/t2/x.jpg", pathname: "merchant/t2/x.jpg", type: "IMAGE" as const };
    expect(await publishForWorkspace(ws, post({ mediaList: [photo(1), other] }), en)).toEqual({ error: m.badFile });
    const png = { url: "https://media.gituas.com/merchant/t1/x.png", pathname: "merchant/t1/x.png", type: "IMAGE" as const };
    expect(await publishForWorkspace(ws, post({ mediaList: [photo(1), png] }), en)).toEqual({ error: m.jpgOnly });
    expect(await publishForWorkspace(ws, post({ mediaList: [photo(1), { url: 1 } as never] }), en)).toEqual({ error: m.badFile });
    expect(await publishForWorkspace(ws, post({ mediaList: "nope" as never }), en)).toEqual({ error: m.badFile });
    none();
  });

  it("the sentences exist, differ and read naturally in ckb, ar and en", () => {
    for (const k of ["carouselTooMany", "carouselNoYoutube", "carouselFbPhotosOnly", "carouselTtPhotosOnly"] as const) {
      expect(new Set([ckb, ar, en].map((d) => d.actions.publish[k])).size).toBe(3);
    }
    expect(carouselProblem(["FB"], [photo(1), video(2)], ckb.actions.publish)).toBe(ckb.actions.publish.carouselFbPhotosOnly);
    expect(carouselProblem(["TT"], [photo(1), video(2)], ar.actions.publish)).toBe(ar.actions.publish.carouselTtPhotosOnly);
  });
});

describe("mediaOfPost", () => {
  it("reads none, one, a list, and refuses what is not a media item or is too long", () => {
    expect(mediaOfPost(undefined, undefined)).toEqual({ ok: true, items: [] });
    expect(mediaOfPost(photo(1), undefined)).toEqual({ ok: true, items: [photo(1)] });
    expect(mediaOfPost(photo(1), [])).toEqual({ ok: true, items: [photo(1)] });
    expect(mediaOfPost(undefined, [photo(1), video(2)])).toEqual({ ok: true, items: [photo(1), video(2)] });
    expect(mediaOfPost(photo(9), [photo(1), photo(2)])).toMatchObject({ ok: true, items: [{ pathname: "merchant/t1/p1.jpg" }, { pathname: "merchant/t1/p2.jpg" }] });
    expect(mediaOfPost(undefined, Array.from({ length: 11 }, (_, n) => photo(n)))).toEqual({ ok: false, problem: "tooMany" });
    expect(mediaOfPost(undefined, [photo(1), { type: "AUDIO", url: "x", pathname: "y" }])).toEqual({ ok: false, problem: "badItem" });
    expect(mediaOfPost("file.jpg", undefined)).toEqual({ ok: false, problem: "badItem" });
  });
});
