import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn(async (_a: unknown) => ({}));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: (a: unknown) => create(a) } } }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] })) }));
const fbPublish = vi.fn();
vi.mock("@/lib/publishers/facebook", () => ({ publishToFacebookPage: (...a: unknown[]) => fbPublish(...a) }));
const igPublish = vi.fn();
vi.mock("@/lib/publishers/instagram", () => ({ publishToInstagram: (...a: unknown[]) => igPublish(...a) }));
const ytPublish = vi.fn();
vi.mock("@/lib/publishers/youtube", () => ({ publishToYouTube: (...a: unknown[]) => ytPublish(...a) }));
const ttContext = vi.fn();
const ttVideo = vi.fn();
const ttPhoto = vi.fn();
vi.mock("@/lib/publishers/tiktok", () => ({ getTikTokPostContext: (...a: unknown[]) => ttContext(...a), publishPhotoToTikTok: (...a: unknown[]) => ttPhoto(...a), publishToTikTok: (...a: unknown[]) => ttVideo(...a) }));
const tag = vi.fn();
vi.mock("@/lib/shop/state", () => ({ tagPublishedPost: (...a: unknown[]) => tag(...a) }));
vi.mock("@/lib/news/publish-record", () => ({ recordNewsPublish: vi.fn() }));
vi.mock("@/lib/publishers/instagram-finish", () => ({ parkInstagramContainer: vi.fn() }));

import { publishForWorkspace, type PublishInput } from "@/lib/merchant/publish-core";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const ws = { id: "t1", kind: "MERCHANT" as const, role: "OWNER" as never };
const photo = { url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", type: "IMAGE" as const };
const video = { url: "https://media.gituas.com/merchant/t1/a.mp4", pathname: "merchant/t1/a.mp4", type: "VIDEO" as const };
const story = (over: Partial<PublishInput> = {}): PublishInput => ({ caption: "", targets: ["FB", "IG"], media: photo, surface: "STORY", ...over });

beforeEach(() => {
  for (const f of [create, fbPublish, igPublish, ytPublish, ttContext, ttVideo, ttPhoto, tag]) f.mockReset();
  create.mockResolvedValue({});
  tag.mockResolvedValue(undefined);
  fbPublish.mockResolvedValue({ ok: true, externalId: "fb1", permalinkUrl: "https://fb/1" });
  igPublish.mockResolvedValue({ ok: true, externalId: "ig1" });
});

describe("publishForWorkspace with surface STORY", () => {
  it("sends a story to Facebook and Instagram, with the surface and without the caption, and says it was a story", async () => {
    const r = await publishForWorkspace(ws, story({ caption: "ignored text", productId: "prod1" }), en);
    expect(r).toMatchObject([
      { target: "FB", ok: true, surface: "STORY" },
      { target: "IG", ok: true, surface: "STORY" },
    ]);
    expect(fbPublish.mock.calls[0][1]).toMatchObject({ mediaUrl: photo.url, mediaType: "IMAGE", surface: "STORY" });
    expect(igPublish.mock.calls[0][1]).toMatchObject({ mediaUrl: photo.url, mediaType: "IMAGE", surface: "STORY" });
    expect(create.mock.calls.map((c) => (c[0] as { data: { metadata: { surface?: string } } }).data.metadata.surface)).toEqual(["STORY", "STORY"]);
    // A story is never tagged with a product.
    expect(tag).not.toHaveBeenCalled();
  });

  it("accepts a story video", async () => {
    const r = await publishForWorkspace(ws, story({ targets: ["FB"], media: video }), en);
    expect(r).toMatchObject([{ target: "FB", ok: true }]);
    expect(fbPublish.mock.calls[0][1]).toMatchObject({ mediaType: "VIDEO", surface: "STORY" });
  });

  it("does not need a caption, and a very long one does not block it", async () => {
    const r = await publishForWorkspace(ws, story({ caption: "x".repeat(5000) }), en);
    expect(Array.isArray(r)).toBe(true);
  });

  it.each([
    ["TikTok", "TT" as const, en.actions.publish.storyNoTiktok],
    ["YouTube", "YT" as const, en.actions.publish.storyNoYoutube],
  ])("refuses %s with a clear sentence and publishes nothing, not even on Facebook", async (_n, target, sentence) => {
    const r = await publishForWorkspace(ws, story({ targets: ["FB", target] }), en);
    expect(r).toEqual({ error: sentence });
    expect(sentence).toMatch(/does not allow apps to post stories; post it as a normal video instead\?/);
    expect(fbPublish).not.toHaveBeenCalled();
    expect(ttVideo).not.toHaveBeenCalled();
    expect(ytPublish).not.toHaveBeenCalled();
  });

  it("refuses WhatsApp (not a publish target) with its own sentence", async () => {
    const r = await publishForWorkspace(ws, story({ targets: ["WHATSAPP" as never] }), en);
    expect(r).toEqual({ error: en.actions.publish.storyNoWhatsapp });
  });

  it("answers in the viewer's language (ckb, ar, en all have the sentences, and they differ)", async () => {
    const sentences = [ckb, ar, en].map((d) => d.actions.publish.storyNoTiktok);
    expect(new Set(sentences).size).toBe(3);
    const r = await publishForWorkspace(ws, story({ targets: ["TT"] }), ckb);
    expect(r).toEqual({ error: ckb.actions.publish.storyNoTiktok });
  });

  it("refuses two pictures or videos", async () => {
    const r = await publishForWorkspace(ws, story({ media: [photo, video] as never }), en);
    expect(r).toEqual({ error: en.actions.publish.storyOneMedia });
    expect(fbPublish).not.toHaveBeenCalled();
    expect(igPublish).not.toHaveBeenCalled();
  });

  it("refuses a story with no media, even for Facebook alone", async () => {
    const r = await publishForWorkspace(ws, story({ media: undefined, caption: "text only", targets: ["FB"] }), en);
    expect(r).toEqual({ error: en.actions.publish.storyNeedsMedia });
    expect(fbPublish).not.toHaveBeenCalled();
  });

  it("refuses a story for a news draft, and an unknown surface", async () => {
    expect(await publishForWorkspace(ws, story({ newsDraftId: "d1" }), en)).toEqual({ error: en.actions.publish.storyNoNews });
    expect(await publishForWorkspace(ws, story({ surface: "REEL" as never }), en)).toEqual({ error: en.actions.publish.unknownTarget });
    expect(fbPublish).not.toHaveBeenCalled();
  });
});

describe("publishForWorkspace without a surface (FEED)", () => {
  it("is unchanged: caption sent, no surface passed on, no surface in the results or the audit, product tagged", async () => {
    const r = await publishForWorkspace(ws, { caption: "hello", targets: ["FB", "IG"], media: photo, productId: "prod1" }, en);
    expect(r).toEqual([
      { target: "FB", ok: true, url: "https://fb/1", externalId: "fb1", error: undefined },
      { target: "IG", ok: true, url: undefined, externalId: "ig1", error: undefined },
    ]);
    expect(fbPublish.mock.calls[0][1]).toEqual({ message: "hello", mediaUrl: photo.url, mediaType: "IMAGE" });
    expect(igPublish.mock.calls[0][1]).toEqual({ caption: "hello", mediaUrl: photo.url, mediaType: "IMAGE" });
    expect(create.mock.calls.every((c) => !("surface" in (c[0] as { data: { metadata: object } }).data.metadata))).toBe(true);
    expect(tag).toHaveBeenCalledTimes(2);
  });

  it("an explicit FEED behaves the same, and TikTok is not refused", async () => {
    await publishForWorkspace(ws, { caption: "hello", targets: ["FB"], media: photo, surface: "FEED" }, en);
    expect(fbPublish.mock.calls[0][1]).toEqual({ message: "hello", mediaUrl: photo.url, mediaType: "IMAGE" });
    const r = await publishForWorkspace(ws, { caption: "hi", targets: ["TT"], media: video, surface: "FEED" }, en);
    expect(r).toMatchObject([{ target: "TT", ok: false, error: en.actions.publish.ttNoSettings }]);
  });
});
