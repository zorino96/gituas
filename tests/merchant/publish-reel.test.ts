import { beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/lib/publishers/instagram-finish", () => ({ parkInstagramContainer: vi.fn() }));

import { publishForWorkspace, type PublishInput } from "@/lib/merchant/publish-core";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const ws = { id: "t1", kind: "MERCHANT" as const, role: "OWNER" as never };
const photo = { url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", type: "IMAGE" as const };
const video = { url: "https://media.gituas.com/merchant/t1/a.mp4", pathname: "merchant/t1/a.mp4", type: "VIDEO" as const };

const base = (over: Partial<PublishInput> = {}): PublishInput => ({ caption: "Look", targets: ["FB"], media: video, ...over });

beforeEach(() => {
  for (const f of [create, fbPublish, igPublish, ytPublish, ttContext, ttVideo, ttPhoto, tag]) f.mockReset();
  create.mockResolvedValue({});
  tag.mockResolvedValue(undefined);
  fbPublish.mockResolvedValue({ ok: true, externalId: "v1", permalinkUrl: "https://fb/1", reel: "page9" });
});

describe("publishForWorkspace: Facebook Reels", () => {
  it("asks for AUTO on a single feed video, so a vertical video becomes a Reel and the outcome and audit say so", async () => {
    const r = await publishForWorkspace(ws, base(), en);
    expect(fbPublish.mock.calls[0][1]).toMatchObject({ mediaType: "VIDEO", videoFormat: "AUTO", aiGenerated: false });
    expect(r).toMatchObject([{ target: "FB", ok: true, reel: "page9" }]);
    expect((create.mock.calls[0][0] as { data: { action: string; metadata: { reel?: string } } }).data).toMatchObject({ action: "app.publish", metadata: { reel: "page9" } });
  });

  it("passes the person's choice and the AI label", async () => {
    await publishForWorkspace(ws, base({ fbVideo: "REEL", aiGenerated: true }), en);
    expect(fbPublish.mock.calls[0][1]).toMatchObject({ videoFormat: "REEL", aiGenerated: true });
    await publishForWorkspace(ws, base({ fbVideo: "VIDEO" }), en);
    expect(fbPublish.mock.calls[1][1]).toMatchObject({ videoFormat: "VIDEO" });
  });

  it("a plain video result leaves no reel mark in the audit row", async () => {
    fbPublish.mockResolvedValue({ ok: true, externalId: "v2" });
    const r = await publishForWorkspace(ws, base(), en);
    expect(r).toMatchObject([{ ok: true }]);
    expect((r as { reel?: string }[])[0].reel).toBeUndefined();
    expect((create.mock.calls[0][0] as { data: { metadata: Record<string, unknown> } }).data.metadata).not.toHaveProperty("reel");
  });

  it("photos and stories never ask for a video format", async () => {
    await publishForWorkspace(ws, base({ media: photo }), en);
    expect(fbPublish.mock.calls[0][1]).not.toHaveProperty("videoFormat");
    await publishForWorkspace(ws, base({ surface: "STORY", caption: "" }), en);
    expect(fbPublish.mock.calls[1][1]).not.toHaveProperty("videoFormat");
  });

  it("refuses an unknown format value before anything is sent", async () => {
    const r = await publishForWorkspace(ws, base({ fbVideo: "SHORTS" as never }), en);
    expect(r).toEqual({ error: en.actions.publish.unknownTarget });
    expect(fbPublish).not.toHaveBeenCalled();
  });
});
