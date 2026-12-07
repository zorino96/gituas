import { beforeEach, describe, expect, it, vi } from "vitest";


// list_comments with `post`: the link or id is understood, the platform is checked, ALL the comments of that post come back in the short form
// (not capped at 25), a post that is not the account's own is a note, and the comment text stays wrapped as untrusted data.

const db = vi.hoisted(() => ({
  order: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  product: { findMany: vi.fn(), count: vi.fn() },
  scheduledPost: { findMany: vi.fn() },
  adVideo: { findMany: vi.fn() },
  // findFirst: the WhatsApp number's store (list_conversations looks for WhatsApp chats next to Meta's); no WhatsApp number here, so it answers nothing.
  store: { findMany: vi.fn(), findFirst: vi.fn() },
  tenant: { findUnique: vi.fn() },
  postAutomation: { count: vi.fn() },
  outboxJob: { count: vi.fn() },
  conversationMessage: { count: vi.fn(), findMany: vi.fn() },
  auditLog: { count: vi.fn() },
}));
const data = vi.hoisted(() => ({
  loadAccountLists: vi.fn(),
  loadConnections: vi.fn(),
  loadPosts: vi.fn(),
  loadConversations: vi.fn(),
  loadInsights: vi.fn(),
  loadYouTube: vi.fn(),
}));
const post = vi.hoisted(() => ({ ig: vi.fn(), fb: vi.fn() }));
const advideo = vi.hoisted(() => ({ enabled: vi.fn(() => true) }));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/publishers/post-comments", async (orig) => ({ ...(await orig<typeof import("@/lib/publishers/post-comments")>()), readInstagramPost: post.ig, readFacebookPost: post.fb }));
vi.mock("@/app/app/data", () => data);
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/assistant/state", () => ({ loadAssistantState: vi.fn(async () => ({ today: "2026-10-19", shops: [], connectedAccounts: {}, aiAllowance: null, messagesWaitingForOwnerThisWeek: 0, productNames: [] })) }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: advideo.enabled }));
vi.mock("@/lib/advideo/limits", () => ({
  workspaceVideos: vi.fn(async () => ({ LITE: { limit: 16, used: 4, left: 12 }, PRO: { limit: 0, used: 0, left: 0 }, today: { used: 0, max: 1 } })),
}));
vi.mock("@/lib/ai/image-left", () => ({ imagesLeft: vi.fn(async () => ({ month: 5, day: 2 })) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 31 })), OPTIONAL_SHARE: 0.7 }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 3), smartUsed: vi.fn(async () => 7) }));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: vi.fn(async () => ({ aiUsd: 1.25, images: 6 })), aiPlanOf: vi.fn(async () => null) }));
vi.mock("@/lib/shop/state", () => ({ loadCommentOutcomes: vi.fn(async () => ({})) }));
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";
import { READ_TOOLS } from "@/lib/chat/tools/reads";

const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 50_000, ...over });
const tool = READ_TOOLS.find((x) => x.name === "list_comments")!;
const call = (args: unknown = {}, c: ToolCtx = ctx()) => tool.run(c, tool.schema.parse(args));
const REEL = "https://www.instagram.com/reel/DAbCdEfGh12/?igsh=x";

const mpost = (n: number, over: Record<string, unknown> = {}) => ({
  platform: "IG",
  id: "m1",
  caption: "Summer bags",
  permalink: "https://www.instagram.com/reel/DAbCdEfGh12/",
  createdAt: "2026-12-02T00:00:00+0000",
  commentCount: n,
  comments: Array.from({ length: n }, (_, i) => ({ platform: "IG", id: `c${i + 1}`, postId: "m1", author: `user${i + 1}`, text: `link please ${i + 1}`, createdAt: "2026-12-03T00:00:00+0000", hidden: false, fromUs: false, replies: [] })),
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  data.loadConnections.mockResolvedValue({ META_FACEBOOK: { connected: true, accountId: "fb1", name: "Page" }, META_INSTAGRAM: { connected: true, accountId: "ig1", name: "shop" }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } });
  data.loadAccountLists.mockResolvedValue({ META_FACEBOOK: [{ id: "fb1", name: "Page" }], META_INSTAGRAM: [{ id: "ig1", name: "shop" }], TIKTOK: [], YOUTUBE: [] });
  post.ig.mockResolvedValue({ ok: true, post: mpost(82), read: 82, more: false });
  post.fb.mockResolvedValue({ ok: false, reason: "not_found" });
});

describe("list_comments with post", () => {
  it("reads ALL the comments of the reel (82), not 25, and offers the limit of 100", async () => {
    expect(() => tool.schema.parse({ limit: 101 })).toThrow();
    const r = await call({ post: REEL, limit: 100 });
    const d = r.data as { comments: { id: string; from: string; text: string }[]; waitingForReply: number; commentsOnPost: number; post: { platform: string } };
    expect(d.comments).toHaveLength(82);
    expect(d.waitingForReply).toBe(82);
    expect(d.commentsOnPost).toBe(82);
    expect(d.post.platform).toBe("IG");
    expect(post.ig).toHaveBeenCalledTimes(1);
    expect(post.ig.mock.calls[0][1]).toMatchObject({ shortcode: "DAbCdEfGh12" });
    // The long list gets the document room, so it is not cut at the usual size.
    expect(r.document).toBe(true);
    expect(data.loadPosts).not.toHaveBeenCalled();
  });

  it("keeps the default limit of 10 and the untrusted-data wrapping of the comment text", async () => {
    const r = await call({ post: REEL });
    expect((r.data as { comments: unknown[] }).comments).toHaveLength(10);
    expect(tool.untrusted).toBe(true);
  });

  it("only the comments that wait unless unanswered is false", async () => {
    const p = mpost(3);
    p.comments[1].fromUs = true;
    post.ig.mockResolvedValue({ ok: true, post: p, read: 3, more: false });
    const waiting = await call({ post: REEL });
    expect((waiting.data as { comments: { id: string }[] }).comments.map((c) => c.id)).toEqual(["c1", "c3"]);
  });

  it("reads a Facebook post link on Facebook and needs platform for a bare id", async () => {
    post.fb.mockResolvedValue({ ok: true, post: mpost(2, { platform: "FB" }), read: 2, more: false });
    const r = await call({ post: "https://www.facebook.com/page/posts/1234567890123" });
    expect(post.fb).toHaveBeenCalledTimes(1);
    expect((r.data as { comments: unknown[] }).comments.length).toBeGreaterThan(0);
    await expect(call({ post: "1234567890123" })).rejects.toBeInstanceOf(ToolRefusal);
    await call({ post: "1234567890123", platform: "FB" });
    expect(post.fb).toHaveBeenCalledTimes(2);
  });

  it("refuses junk and a link of the other platform, as a note the model can act on", async () => {
    await expect(call({ post: "hello there" })).rejects.toThrow(/link/);
    await expect(call({ post: REEL, platform: "FB" })).rejects.toThrow(/Instagram link/);
  });

  it("says plainly that the post was not found among the account's own posts", async () => {
    post.ig.mockResolvedValue({ ok: false, reason: "not_found" });
    const r = await call({ post: REEL });
    expect(r.data).toMatchObject({ available: false, reason: "not_found" });
  });

  it("says it could not read when Instagram does not answer, and when the account is not connected", async () => {
    post.ig.mockResolvedValue({ ok: false, reason: "failed" });
    expect((await call({ post: REEL })).data).toMatchObject({ available: false });
    data.loadConnections.mockResolvedValue({ META_FACEBOOK: { connected: false }, META_INSTAGRAM: { connected: false }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } });
    expect((await call({ post: REEL })).data).toMatchObject({ available: false });
  });
});
