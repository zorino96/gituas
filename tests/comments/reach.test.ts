import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Comments are read far enough, page by page; what is not read is said, never called "none"; a buyer's follow-up waits; and a comment
// is opened by its id however old its post is, but only for the account it belongs to. The loaders, publishers and tools are real; the
// platform is a small stand-in for Graph.

const h = vi.hoisted(() => ({
  db: {
    membership: { findMany: vi.fn() },
    oAuthCredential: { findMany: vi.fn(), findFirst: vi.fn() },
    order: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    product: { findMany: vi.fn(async () => []) },
    conversationMessage: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    auditLog: { count: vi.fn(async () => 0) },
  },
  igCred: vi.fn(),
  fbCred: vi.fn(),
  reply: vi.fn(async (..._a: unknown[]) => ({ ok: true as const })),
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })), ensureWorkspace: vi.fn() }));
vi.mock("@/lib/workspace/pick", () => ({ pickWorkspace: vi.fn(() => ({ id: "t1" })) }));
vi.mock("@/lib/workspace/team-active", () => ({ touchActive: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/publishers/instagram", () => ({ getIgCred: h.igCred, V: "https://ig.example/v1", HOST: "https://ig.example" }));
vi.mock("@/lib/publishers/facebook", () => ({ loadFbCred: h.fbCred, FB_V: "https://fb.example/v1" }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/lib/shop/state", () => ({ loadCommentOutcomes: vi.fn(async () => ({})) }));
vi.mock("@/app/app/actions", () => ({ publishAction: vi.fn(), saveWhatsAppAction: vi.fn(), replyToCommentAction: h.reply, setCommentHiddenAction: vi.fn(async () => ({ ok: true })), sendMessageAction: vi.fn() }));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: vi.fn(), saveProductAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: vi.fn() }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: vi.fn(), cancelScheduledAction: vi.fn(), updateScheduledAction: vi.fn() }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: vi.fn(), saveVideoAutoAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ setOrderStatusAction: vi.fn() }));

import { loadConnections, loadPosts } from "@/app/app/data";
import { olderCommentsAction } from "@/app/app/comments/older-action";
import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import { findComment } from "@/lib/chat/tools/writes-new";
import { commentState } from "@/lib/merchant/state";
import { scopedAccount } from "@/lib/oauth/account-scope";
import { fetchComments, fetchCommentById } from "@/lib/publishers/instagram-engage";
import type { ToolCtx } from "@/lib/chat/types";
import type { MComment } from "@/lib/merchant/types";

const FB = "https://fb.example/v1";
const IG = "https://ig.example/v1";
const PAGE = "111";

interface FakeComment { id: string; message: string; from?: { id: string; name: string }; created_time: string; replies?: FakeComment[] }
interface FakePost { id: string; page: string; created_time: string; comments: FakeComment[] }

const buyer = { id: "9000", name: "Sara" };
const shop = { id: PAGE, name: "Shop" };
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
/** `n` posts of one Page, newest first; `comments` on the posts named (1 = newest). */
const posts = (n: number, comments: Record<number, FakeComment[]> = {}, page = PAGE): FakePost[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${page}_${5000 + i + 1}`, page, created_time: day(i), comments: comments[i + 1] ?? [] }));
const comment = (post: number, n: number, over: Partial<FakeComment> = {}): FakeComment => ({ id: `${5000 + post}_${n}`, message: `question ${n}`, from: buyer, created_time: day(0), ...over });

let world: { posts: FakePost[]; fail: (path: string) => { status: number; code: number } | null; calls: string[] };

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
function pageOf<T>(all: T[], url: URL, size: number) {
  const at = Number(url.searchParams.get("after") ?? 0);
  const next = at + size < all.length ? new URL(url) : null;
  next?.searchParams.set("after", String(at + size));
  return { data: all.slice(at, at + size), ...(next ? { paging: { cursors: { after: String(at + size) }, next: next.toString() } } : {}) };
}
const thread = (c: FakeComment, id: string) => {
  const replies = c.replies ?? [];
  const next = `${FB}/${c.id}/comments?limit=25&after=25&access_token=${id}`;
  return { id: c.id, message: c.message, from: c.from, created_time: c.created_time, ...(replies.length ? { comments: { data: replies.slice(0, 25), ...(replies.length > 25 ? { paging: { next } } : {}) } } : {}) };
};

async function graph(input: unknown): Promise<Response> {
  const url = new URL(String(input));
  const token = url.searchParams.get("access_token") ?? "";
  const path = url.pathname.replace("/v1/", "");
  world.calls.push(path);
  const bad = world.fail(path);
  if (bad) return json({ error: { code: bad.code, message: `(#${bad.code}) no` } }, bad.status);
  const all = world.posts.flatMap((p) => p.comments.map((c) => ({ c, p })));
  if (path.endsWith("/feed")) {
    const mine = world.posts.filter((p) => path === `${p.page}/feed`);
    const out = pageOf(mine, url, Number(url.searchParams.get("limit")));
    return json({ ...out, data: out.data.map((p) => ({ id: p.id, message: `post ${p.id}`, created_time: p.created_time, comments: { summary: { total_count: p.comments.length } } })) });
  }
  if (path.endsWith("/comments")) {
    const post = world.posts.find((p) => path === `${p.id}/comments`);
    if (post) {
      const out = pageOf(post.comments, url, Number(url.searchParams.get("limit") ?? 25));
      return json({ ...out, data: out.data.map((c) => thread(c, token)) });
    }
    const top = all.find((x) => path === `${x.c.id}/comments`);
    return json(pageOf(top?.c.replies ?? [], url, 25));
  }
  const one = all.find((x) => x.c.id === path);
  // Meta lets a Page token read a public comment of another Page: only can_hide says whose post it is.
  if (one) return json({ ...thread(one.c, token), can_hide: `token-${one.p.page}` === token });
  const post = world.posts.find((p) => p.id === path);
  if (post && `token-${post.page}` === token) return json({ id: post.id });
  return json({ error: { code: 100, message: "Unsupported get request" } }, 400);
}

const account = (id: string) => ({ provider: "META_FACEBOOK", providerAccountId: id, providerAccountName: id === PAGE ? "Shop" : "Second", avatarUrl: null, expiresAt: null, refreshTokenEncrypted: null });
const connect = (pages: string[]) => {
  h.db.oAuthCredential.findMany.mockResolvedValue(pages.map(account));
  h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { provider: string; providerAccountId?: string } }) => (where.provider === "META_FACEBOOK" ? account(where.providerAccountId ?? pages[0]) : null));
  h.fbCred.mockImplementation(async () => {
    const id = scopedAccount("META_FACEBOOK") ?? pages[0];
    return { id, pageId: id, token: `token-${id}`, scopes: [] };
  });
};

beforeEach(() => {
  world = { posts: [], fail: () => null, calls: [] };
  h.reply.mockClear();
  h.igCred.mockResolvedValue(null);
  h.db.membership.findMany.mockResolvedValue([{ role: "OWNER", tenant: { id: "t1", slug: "shop", kind: "MERCHANT", kindChosen: true } }]);
  connect([PAGE]);
  vi.stubGlobal("fetch", vi.fn(graph));
});
afterEach(() => vi.unstubAllGlobals());

const ctx = (): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "mcp", attachments: [], review: false, deadline: Date.now() + 30_000 }) as ToolCtx;
const read = async (name: string, args: unknown = {}) => {
  const t = READ_TOOLS.find((x) => x.name === name)!;
  const r = await t.run(ctx(), t.schema.parse(args));
  return { ...r, d: r.data as Record<string, any>, shown: JSON.stringify(r.view) };
};
const write = (name: string) => WRITE_TOOLS.find((x) => x.name === name)!;

describe("list_comments reads far enough and says what it did not read", () => {
  it("finds a comment on the tenth newest post, with no more calls than the posts that have comments", async () => {
    world.posts = posts(12, { 10: [comment(10, 1)] });
    const r = await read("list_comments");
    expect(r.d.comments.map((c: { id: string }) => c.id)).toEqual(["5010_1"]);
    expect(r.d.olderPostsNotRead).toBeUndefined();
    expect(world.calls).toEqual([`${PAGE}/feed`, `${PAGE}_5010/comments`]);
  });

  it("says how many posts were read, back to when, and how to read an older one", async () => {
    world.posts = posts(30, { 28: [comment(28, 1)] });
    const r = await read("list_comments");
    expect(r.d).toMatchObject({ total: 0, postsRead: { FB: 25 }, olderPostsNotRead: true, readBackTo: { FB: expect.any(String) } });
    expect(r.note).toMatch(/25 newest Facebook posts.*post=/);
    expect(r.shown).not.toContain("No comments are waiting");
  });

  it("never says none when a post's comments were refused", async () => {
    world.posts = posts(3, { 2: [comment(2, 1)] });
    world.fail = (p) => (p.endsWith("_5002/comments") ? { status: 500, code: 1 } : null);
    const r = await read("list_comments");
    expect(r.d.problems[0]).toMatchObject({ platform: "FB" });
    expect(r.d.problems[0].problem).toMatch(/comments of 1 post\(s\) could not be read/);
    expect(JSON.stringify(r.d)).not.toContain('"code"');
    expect(r.note).toContain("do not say there are none");
    expect(r.shown).not.toContain("No comments are waiting");
  });

  it("stops asking once Meta says to slow down, and counts the rest as not read", async () => {
    world.posts = posts(20, Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, [comment(i + 1, 1)]])));
    world.fail = (p) => (p.endsWith("/comments") ? { status: 400, code: 4 } : null);
    const r = await read("list_comments");
    expect(world.calls.filter((c) => c.endsWith("/comments"))).toHaveLength(8);
    expect(r.d.problems[0].problem).toMatch(/20 post\(s\).*slow down/);
  });

  it("follows Meta's pages inside a busy post", async () => {
    world.posts = posts(1, { 1: Array.from({ length: 70 }, (_, i) => comment(1, i + 1)) });
    const r = await read("list_comments", { limit: 100 });
    expect(r.d.waitingForReply).toBe(70);
    expect(r.d.postsWithMoreComments).toBeUndefined();
  });

  it("shows a buyer's follow-up under the shop's reply as waiting, also past the first page of replies", async () => {
    const ours = Array.from({ length: 26 }, (_, i) => ({ id: `r${i}`, message: "ok", from: shop, created_time: day(2) }));
    const again = { id: "r99", message: "and delivery to Basra?", from: buyer, created_time: day(1) };
    world.posts = posts(1, { 1: [comment(1, 1, { created_time: day(3), replies: [...ours, again] })] });
    const r = await read("list_comments");
    expect(r.d.comments[0]).toMatchObject({ id: "5001_1", state: "unanswered", followUp: { id: "r99", text: "and delivery to Basra?" }, yourReply: "ok" });
    expect(r.shown).toContain("and delivery to Basra?");
  });

  it("does not take an Instagram reply with no writer's name for the buyer's", () => {
    const c = (author: string): MComment => ({ platform: "IG", id: "c", postId: "p", author: "a", text: "t", hidden: false, fromUs: false, replies: [{ id: "1", author: "shop", text: "ok", fromUs: true }, { id: "2", author, text: "?", fromUs: false }] });
    expect(commentState(c(""))).toBe("answered");
    expect(commentState(c("sara"))).toBe("unanswered");
  });
});

describe("a comment opened by its id", () => {
  it("is found on a post far down the list", async () => {
    world.posts = posts(40, { 33: [comment(33, 1)] });
    const r = await findComment(ctx(), "FB", "5033_1");
    expect(r).toMatchObject({ accountId: PAGE, comment: { id: "5033_1", text: "question 1" } });
  });

  it("is not taken from another Page's post", async () => {
    world.posts = [...posts(1), ...posts(2, { 2: [comment(2, 7)] }, "999")];
    await expect(findComment(ctx(), "FB", "5002_7")).rejects.toThrow(/was not found in the connected Facebook account/);
  });

  it("is answered from the Page it belongs to, never from the one in use", async () => {
    connect([PAGE, "112"]);
    world.posts = [...posts(1), ...posts(20, { 15: [comment(15, 1)] }, "112")];
    const args = { platform: "FB" as const, comment: "5015_1", text: "Yes" };
    const card = await write("reply_to_comment").card(ctx(), args);
    expect(JSON.stringify(card)).toContain("Second");
    await write("reply_to_comment").execute(ctx(), args);
    expect(h.reply).toHaveBeenCalledWith("FB", "5015_1", "Yes", "112");
  });

  it("says that Meta did not answer, not that the comment is unknown", async () => {
    world.fail = () => ({ status: 500, code: 2 });
    await expect(findComment(ctx(), "FB", "5001_1")).rejects.toThrow(/did not answer/);
  });

  it("on Instagram only when the post is the account's own", async () => {
    h.igCred.mockResolvedValue({ igUserId: "ig1", token: "t" });
    const serve = (owner: string) =>
      vi.stubGlobal("fetch", vi.fn(async (u: unknown) => (String(u).startsWith(`${IG}/m1?`) ? json({ id: "m1", username: owner }) : json({ id: "c9", text: "?", media: { id: "m1" } }))));
    serve("shop");
    expect((await fetchCommentById("t1", "c9", "@shop")).ok).toBe(true);
    serve("someone");
    expect(await fetchCommentById("t1", "c9", "@shop")).toEqual({ ok: false, miss: "gone" });
  });

  it("Instagram's next pages are followed, and only on Instagram's own host", async () => {
    h.igCred.mockResolvedValue({ igUserId: "ig1", token: "t" });
    const fetcher = vi.fn(async (u: unknown) =>
      String(u).includes("after=1") ? json({ data: [{ id: "b" }], paging: { next: "https://elsewhere.example/x" } }) : json({ data: [{ id: "a" }], paging: { next: `${IG}/m1/comments?after=1` } }),
    );
    vi.stubGlobal("fetch", fetcher);
    const r = await fetchComments("t1", "m1", { max: 200 });
    expect(r).toMatchObject({ data: [{ id: "a" }, { id: "b" }], more: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("older posts", () => {
  it("the screen's button brings them from where the read stopped, for the same account only", async () => {
    world.posts = posts(30, { 28: [comment(28, 1)] });
    const first = await loadPosts("t1", await loadConnections("t1"), 25);
    expect(first.coverage?.FB?.next).toBe("after=25");
    const r = await olderCommentsAction({ FB: "after=25&access_token=x" }, { FB: PAGE });
    if (!r.ok) throw new Error("refused");
    expect(r.posts).toHaveLength(5);
    expect(r.posts.flatMap((p) => p.comments.map((c) => c.id))).toEqual(["5028_1"]);
    expect(r.coverage?.FB?.next).toBeUndefined();
    expect(await olderCommentsAction({ FB: "after=25" }, { FB: "gone-page" })).toEqual({ ok: false });
  });
});

describe("get_insights", () => {
  it("ranks only posts of the days asked about, from more than the newest 8, without reading comments", async () => {
    world.posts = posts(40, { 12: [comment(12, 1)], 35: [comment(35, 1)] });
    const r = await read("get_insights", { days: 30 });
    expect(r.d.topPostsByComments).toEqual([expect.objectContaining({ comments: 1, caption: `post ${PAGE}_5012` })]);
    expect(world.calls.some((c) => c.endsWith("/comments"))).toBe(false);
  });

  it("names the numbers and the post list Meta refused instead of leaving them out", async () => {
    world.fail = (p) => (p === PAGE || p === `${PAGE}/feed` ? { status: 400, code: 190 } : null);
    const r = await read("get_insights");
    expect(r.d.notAvailable).toEqual(expect.arrayContaining(["top_posts", "facebook_followers"]));
    expect(r.d.topPostsByComments).toBeUndefined();
    expect(r.d.problems.map((p: { about: string }) => p.about)).toEqual(["Page followers", "posts"]);
  });
});
