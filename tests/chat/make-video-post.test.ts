import { beforeEach, describe, expect, it, vi } from "vitest";

// make_video of an ad about a product that is not in the catalog (owner order 2026-12-11, Barham's electric Quran frame): the video must be about the
// REAL product, which is on the shop's own Facebook / Instagram post. The tool takes `post` (the id of one of the connected accounts' posts), finds the
// post by itself when the model forgets (an ad with no product and no attached picture), refuses a post that is not the workspace's, and cuts a
// trailing "with voice" from the idea. The database, the Graph API and the video action are replaced; the real tool, card and runner are used.

const shop = vi.hoisted(() => ({ chatModel: "deepseek/deepseek-v4.1-flash" as string | undefined }));
const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), findUnique: vi.fn() },
  product: { findMany: vi.fn(), findFirst: vi.fn() },
  order: { findFirst: vi.fn() },
  scheduledPost: { findFirst: vi.fn() },
  businessProfile: { findUnique: vi.fn() },
  chatMessage: { findMany: vi.fn() },
  chatRun: { findMany: vi.fn(), findFirst: vi.fn() },
  modelOverlay: { findUnique: vi.fn(), upsert: vi.fn() },
}));
const fb = vi.hoisted(() => ({ fetchPagePosts: vi.fn() }));
const ig = vi.hoisted(() => ({ fetchMedia: vi.fn() }));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/publishers/facebook-engage", () => fb);
vi.mock("@/lib/publishers/instagram-engage", () => ig);
vi.mock("@/lib/chat/jobs", async (orig) => ({ ...(await orig<typeof import("@/lib/chat/jobs")>()), linkChatJob: vi.fn(async () => true) }));
vi.mock("@/lib/chat/model-choice", async (orig) => ({
  ...(await orig<typeof import("@/lib/chat/model-choice")>()),
  modelAccessOf: vi.fn(async () => ({ plan: null, hasCredit: true })),
  videoModelFor: vi.fn(async () => shop.chatModel),
}));
vi.mock("@/app/app/data", () => ({
  loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [{}], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] })),
  loadConnections: vi.fn(async () => ({ META_FACEBOOK: { connected: true, accountId: "fb1", name: "Page" }, META_INSTAGRAM: { connected: false }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } })),
  loadPosts: vi.fn(),
  loadConversations: vi.fn(),
}));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (lang: string) => (lang === "ar" ? ar : lang === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: vi.fn(async () => ({ aiUsd: 2, videos: { LITE: 16, PRO: 0 } })) }));
vi.mock("@/lib/ai/image", () => ({ imageEnabled: vi.fn(() => true) }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: vi.fn(() => true) }));
vi.mock("@/app/app/actions", () => ({ publishAction: vi.fn(), saveWhatsAppAction: vi.fn(), replyToCommentAction: vi.fn(), setCommentHiddenAction: vi.fn(), sendMessageAction: vi.fn() }));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: vi.fn(), saveProductAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: vi.fn(), editAiImageAction: vi.fn() }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: vi.fn(), cancelScheduledAction: vi.fn() }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: vi.fn(), saveVideoAutoAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ setOrderStatusAction: vi.fn() }));

import { createVideoAction } from "@/app/app/video/actions";
import { excerptOf, forgetOwnPosts } from "@/lib/advideo/source-post";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import { en } from "@/lib/i18n/en";
import type { Card, ToolCtx, WriteTool } from "@/lib/chat/types";

const ctxOf = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 60_000, ...over });
const tool = (): WriteTool => WRITE_TOOLS.find((x) => x.name === "make_video")!;
const parse = (args: unknown) => tool().schema.parse(args);
const cardOf = (args: unknown, ctx = ctxOf()): Promise<Card> => tool().card(ctx, parse(args));
/** What the owner's Confirm runs: the model's arguments with the card's pin over them, as the chat loop stores and runs them. */
async function confirm(args: unknown, ctx = ctxOf()) {
  const card = await cardOf(args, ctx);
  return { card, result: await tool().execute(ctx, parse({ ...(args as object), ...card.pin })) };
}
const sent = () => vi.mocked(createVideoAction).mock.calls.at(-1)![1] as unknown as Record<string, unknown>;

const FRAME = "ماڵەکەت بە دەنگی قورئان بڕازێنەرەوە 🌙 تابلۆی کارەبایی کە دەنگی قورئانی پیرۆز دەخوێنێتەوە";
const FBPOSTS = [
  { id: "1_100", message: "کرێمی دەموچاو و سەوزەی سروشتی بۆ پێستی ناسک", permalink_url: "https://fb.com/p/100", created_time: "2026-12-10T10:00:00Z" },
  { id: "1_90", message: FRAME, permalink_url: "https://fb.com/p/90", created_time: "2026-12-05T10:00:00Z", full_picture: "https://scontent.xx.fbcdn.net/q.jpg" },
];
const IDEA = "تابلۆی بۆردی کارەبایی، بە دەنگەوە";

beforeEach(() => {
  vi.clearAllMocks();
  forgetOwnPosts();
  shop.chatModel = "deepseek/deepseek-v4.1-flash";
  db.chatMessage.findMany.mockResolvedValue([]);
  db.chatRun.findMany.mockResolvedValue([]);
  db.modelOverlay.findUnique.mockResolvedValue(null);
  db.businessProfile.findUnique.mockResolvedValue(null);
  db.store.findMany.mockResolvedValue([{ id: "s2", name: "Shop two", igUsername: null, fbPageId: "fb1", igUserId: null }]);
  db.store.findUnique.mockResolvedValue({ videoAutoHour: 21, videoAutoTier: "LITE" });
  db.product.findMany.mockResolvedValue([]);
  fb.fetchPagePosts.mockResolvedValue({ ok: true, data: FBPOSTS });
  ig.fetchMedia.mockResolvedValue({ ok: false, error: "Instagram is not connected" });
  vi.mocked(createVideoAction).mockResolvedValue({
    ok: true,
    id: "job1",
    facts: { lang: "ckb", kind: "ad", format: "vertical", post: { platform: "FB", text: FRAME, picture: true } },
  });
});

describe("make_video: the post the ad is made from", () => {
  it("passes the named post to the video, shows it on the card and says in the result which post was used", async () => {
    const { card, result } = await confirm({ idea: IDEA, kind: "ad", post: "1_90" });
    expect(card.pin).toMatchObject({ post: "1_90", idea: "تابلۆی بۆردی کارەبایی" });
    expect(card.lines).toContainEqual({ label: "Made from your post", value: expect.stringContaining("Facebook · «ماڵەکەت بە دەنگی قورئان") });
    expect(sent()).toMatchObject({ postId: "1_90", topic: "تابلۆی بۆردی کارەبایی" });
    expect(result.ok).toBe(true);
    expect(result.ok && result.text).toContain(en.assistant.done.videoFromPost("Facebook", excerptOf(FRAME), true, false));
  });

  it("refuses a post that is not one of the workspace's own posts: nothing is asked of the video maker", async () => {
    await expect(cardOf({ idea: IDEA, kind: "ad", post: "999_1" })).rejects.toThrow(/not one of the latest posts of the connected Facebook Page or Instagram account/);
    expect(createVideoAction).not.toHaveBeenCalled();
    // A post that cannot be checked is not guessed at either.
    forgetOwnPosts();
    fb.fetchPagePosts.mockResolvedValue({ ok: false, error: "FB posts 500" });
    await expect(cardOf({ idea: IDEA, kind: "ad", post: "1_90" })).rejects.toThrow(/could not be checked right now/);
  });

  it("when the model forgets the post, the post that matches the idea is found, shown (and said to be matched by Gituas) and used", async () => {
    const { card, result } = await confirm({ idea: IDEA });
    expect(card.pin).toMatchObject({ post: "1_90" });
    expect(card.lines).toContainEqual({ label: "Made from your post", value: expect.stringContaining("Gituas matched it to your idea itself") });
    expect(sent()).toMatchObject({ postId: "1_90" });
    expect(result.ok).toBe(true);
  });

  it("the run itself also finds the post (the classic assistant has no card pin), ignoring posts that share nothing with the idea", async () => {
    const run = await tool().execute(ctxOf(), parse({ idea: "تابلۆی کارەبایی بە دەنگ", kind: "ad" }));
    expect(run.ok).toBe(true);
    expect(sent()).toMatchObject({ postId: "1_90" });
    await tool().execute(ctxOf(), parse({ idea: "کرێمی دەموچاو", kind: "ad" }));
    expect(sent()).toMatchObject({ postId: "1_100" });
  });

  it("nothing matched: the video is made exactly as before (no post, the idea as given, no extra card line)", async () => {
    const { card } = await confirm({ idea: "سەعاتی دیواری ئەلیکترۆنی", kind: "ad" });
    expect(card.pin?.post).toBeUndefined();
    expect(card.lines.some((l) => l.label === "Made from your post")).toBe(false);
    expect(sent()).not.toHaveProperty("postId");
    expect(sent().topic).toBe("سەعاتی دیواری ئەلیکترۆنی");
  });

  it("looks for no post when a catalog product is named, or when the owner attached a picture", async () => {
    db.product.findFirst.mockResolvedValue({ id: "p1", name: "Frame", active: true });
    db.product.findMany.mockResolvedValue([{ id: "p1", name: "Frame", active: true }]);
    const withProduct = await cardOf({ idea: IDEA, kind: "ad", product: "Frame" });
    expect(withProduct.pin?.post).toBeUndefined();
    expect(fb.fetchPagePosts).not.toHaveBeenCalled();
  });

  it("looks for no post when the owner attached a picture to this request", async () => {
    const attached = ctxOf({ attachments: [{ id: "a1", url: "https://media.gituas.com/merchant/t1/chat/1.jpg", pathname: "merchant/t1/chat/1.jpg", kind: "image", name: "frame.jpg" }], latestAttachments: ["a1"] });
    const c = await cardOf({ idea: IDEA, kind: "ad" }, attached);
    expect(c.pin?.post).toBeUndefined();
    expect(fb.fetchPagePosts).not.toHaveBeenCalled();
  });

  it("a story takes no post: the tool says so and the idea is not searched against posts", async () => {
    await expect(cardOf({ idea: "one of the historical mystery stories, crime", kind: "story", post: "1_90" })).rejects.toThrow(/post is for ads only/);
    const story = await cardOf({ idea: "one of the historical mystery stories, crime", kind: "story" });
    expect(story.pin?.post).toBeUndefined();
    expect(fb.fetchPagePosts).not.toHaveBeenCalled();
  });

  it("cuts a trailing voice phrase from an ad's idea on the card, and leaves a story's words alone", async () => {
    const ad = await cardOf({ idea: "the electric frame, with voice", kind: "ad" });
    expect(ad.pin).toMatchObject({ idea: "the electric frame" });
    expect(ad.lines).toContainEqual({ label: expect.any(String), value: "the electric frame" });
    const story = await cardOf({ idea: "a ghost story with voice", kind: "story" });
    expect(story.pin?.idea).toBeUndefined();
  });

  it("tells the model in its description: no delivery words in the idea, and to pass post for a product that is not in the catalog", () => {
    expect(tool().description).toMatch(/names the product or the subject ONLY/);
    expect(tool().description).toMatch(/not in list_products/);
    expect(tool().description).toMatch(/pass its id as post/);
  });
});
