import { beforeEach, describe, expect, it, vi } from "vitest";

// The Instagram Batch 2 tools (G-34 to G-45) as chat tools and as /mcp tools. The platform calls (fetch) are mocked; what is tested is ours: what the
// card shows, what each run sends, what is refused, and the /mcp list. The app's own actions are replaced.

const h = vi.hoisted(() => ({
  lists: { META_INSTAGRAM: [{ id: "ig1", name: "My Shop" }] } as { META_INSTAGRAM: { id: string; name: string }[] },
  publishAction: vi.fn(),
  deleteCommentAction: vi.fn(),
  media: [] as { id: string; tenantId: string; url: string; kind: string }[],
}));

vi.mock("@/lib/db", () => ({
  db: { auditLog: { create: vi.fn(async () => ({})) }, mcpMedia: { findFirst: async (a: { where: { id: string; tenantId: string } }) => h.media.find((m) => m.id === a.where.id && m.tenantId === a.where.tenantId) ?? null } },
}));
vi.mock("@/app/app/data", () => ({ loadAccountLists: async () => h.lists, loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/app/app/actions", () => ({ publishAction: h.publishAction, deleteCommentAction: h.deleteCommentAction }));
vi.mock("@/lib/chat/tools/writes-common", () => ({ attachmentsOf: (ctx: { attachments: unknown[] }) => ctx.attachments }));
vi.mock("@/lib/chat/tools/writes-new", () => ({ findComment: async () => ({ comment: { author: "Ali", text: "how much?" } }) }));
vi.mock("@/lib/publishers/instagram", () => ({ V: "https://graph.test/v1", getIgCred: vi.fn(async () => ({ token: "IG_TOKEN", igUserId: "IG_USER" })) }));

import { MORE_IG_TOOLS, commentOnInstagramPost, deleteInstagramComment, getInstagramBestTime, getInstagramProfile, listInstagramMentions, postInstagram, setInstagramComments } from "@/lib/chat/tools/more-ig";
import { isWriteTool, type ToolCtx } from "@/lib/chat/types";
import { moreIgTools } from "@/lib/mcp/tools/more-ig";
import { withAccounts } from "@/lib/oauth/account-scope";

const photo = { id: "a1", url: "https://media.gituas.com/merchant/t1/bag.jpg", pathname: "merchant/t1/bag.jpg", kind: "image" as const, name: "bag.jpg" };
const video = { id: "a2", url: "https://media.gituas.com/merchant/t1/clip.mp4", pathname: "merchant/t1/clip.mp4", kind: "video" as const, name: "clip.mp4" };
const png = { ...photo, id: "a3", pathname: "merchant/t1/bag.png", url: "https://media.gituas.com/merchant/t1/bag.png" };
const cover = { ...photo, id: "a4", pathname: "merchant/t1/cover.jpg", url: "https://media.gituas.com/merchant/t1/cover.jpg" };
const ctx = (o: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [photo, video, png, cover], review: false, deadline: Date.now() + 30_000, ...o });
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });
let calls: { url: string; body: URLSearchParams }[];
let answer: (path: string) => unknown;

beforeEach(() => {
  h.lists = { META_INSTAGRAM: [{ id: "ig1", name: "My Shop" }] };
  h.publishAction.mockReset();
  h.deleteCommentAction.mockReset();
  h.media = [];
  calls = [];
  answer = () => json({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: new URLSearchParams(typeof init?.body === "string" ? init.body : "") });
      return answer(new URL(url).pathname.replace("/v1/", ""));
    }),
  );
});

const parsed = (t: { schema: { parse(x: unknown): unknown } }, a: unknown) => t.schema.parse(a) as never;

describe("the tools are complete", () => {
  it("every tool has a permission, a real description and labels in three languages; the writes a risk", () => {
    for (const t of MORE_IG_TOOLS) {
      expect(t.permission, t.name).toBeTruthy();
      expect(t.description.length, t.name).toBeGreaterThan(60);
      for (const lang of ["ckb", "ar", "en"] as const) expect(t.label(lang).length, `${t.name} ${lang}`).toBeGreaterThan(0);
    }
    expect(MORE_IG_TOOLS.filter(isWriteTool).map((t) => t.name)).toEqual(["post_instagram", "comment_on_instagram_post", "set_instagram_comments", "delete_instagram_comment", "reply_to_instagram_mention"]);
    expect(deleteInstagramComment.risk).toBe("destructive");
    expect(postInstagram.risk).toBe("public");
    expect(postInstagram.textFields).toEqual(["caption", "first_comment"]);
  });
});

describe("post_instagram card", () => {
  it("shows the file, the caption and every option that will be sent", async () => {
    const args = parsed(postInstagram, { media: "a2", caption: "New reel", cover: "a4", collaborators: ["@Ali"], user_tags: [{ username: "brand" }], ai_generated: true, trial: "manual", audio_name: "Our song", first_comment: "#erbil 20,000 IQD" });
    const c = await postInstagram.card(ctx(), args);
    const lines = Object.fromEntries(c.lines.map((l) => [l.label, l.value]));
    expect(lines.Platform).toBe("Instagram · My Shop");
    expect(lines.Type).toBe("Reel");
    expect(lines.Caption).toBe("New reel");
    expect(lines.Cover).toBe("Yes");
    expect(lines.Collaborators).toBe("@ali");
    expect(lines["AI-generated label"]).toBe("Yes");
    expect(lines["Trial Reel"]).toMatch(/non-followers/);
    expect(lines["Audio name"]).toBe("Our song");
    expect(lines["First comment"]).toBe("#erbil 20,000 IQD");
  });

  it("says in plain Sorani what it shows (labels in the person's language)", async () => {
    const c = await postInstagram.card(ctx({ lang: "ckb" }), parsed(postInstagram, { media: "a1", caption: "x" }));
    expect(c.title).toMatch(/ئینستاگرام/);
  });

  it("a Story: the options that do not fit are listed as not sent", async () => {
    const c = await postInstagram.card(ctx(), parsed(postInstagram, { media: "a1", surface: "story", caption: "never", collaborators: ["ali"], alt_text: "x" }));
    const note = c.lines.find((l) => l.label === "Note")?.value ?? "";
    expect(note).toMatch(/collaborators/);
    expect(note).toMatch(/alt text/);
    expect(c.lines.some((l) => l.label === "Caption")).toBe(false);
  });

  it("refuses a missing file, a PNG, a tag with no position on a photo, several accounts with none chosen, and no account", async () => {
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a9" }))).rejects.toThrow(/no attached file/);
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a3" }))).rejects.toThrow(/JPEG/);
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a1", user_tags: [{ username: "brand" }] }))).rejects.toThrow(/needs a position/);
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a1", cover: "a4" }))).resolves.toBeTruthy();
    h.lists = { META_INSTAGRAM: [{ id: "ig1", name: "A" }, { id: "ig2", name: "B" }] };
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a1" }))).rejects.toThrow(/several Instagram accounts/);
    await withAccounts({ META_INSTAGRAM: "ig2" }, () => expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a1" }))).resolves.toBeTruthy());
    h.lists = { META_INSTAGRAM: [] };
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a1" }))).rejects.toThrow(/not connected/);
  });

  it("refuses a cover that is not an attached JPEG and a cover_url that is not this workspace's", async () => {
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a2", cover: "a3" }))).rejects.toThrow(/JPEG/);
    await expect(postInstagram.card(ctx(), parsed(postInstagram, { media: "a2", cover_url: "https://evil.example/c.jpg" }))).rejects.toThrow(/uploaded to this workspace/);
  });
});

describe("post_instagram run", () => {
  it("publishes through the app's own publish action with the options, then writes the first comment under the new post", async () => {
    h.publishAction.mockResolvedValue({ ok: true, results: [{ target: "IG", ok: true, url: "https://www.instagram.com/p/x/", externalId: "m77" }] });
    answer = () => json({ id: "c1" });
    const r = await postInstagram.execute(ctx(), parsed(postInstagram, { media: "a1", caption: "Bag", alt_text: "A red bag", ai_generated: true, collaborators: ["ali"], first_comment: "#bags 25,000 IQD" }));
    expect(r.ok).toBe(true);
    const sent = h.publishAction.mock.calls[0][0];
    expect(sent).toMatchObject({ caption: "Bag", targets: ["IG"], media: { type: "IMAGE", pathname: "merchant/t1/bag.jpg" } });
    expect(sent.igOptions).toEqual({ altText: "A red bag", aiGenerated: true, collaborators: ["ali"] });
    expect(sent.accounts).toBeUndefined();
    expect(calls[0].url).toContain("/m77/comments");
    expect(calls[0].body.get("message")).toBe("#bags 25,000 IQD");
    expect(r.text).toContain("https://www.instagram.com/p/x/");
    expect(r.data).toMatchObject({ post_id: "m77", first_comment: "added", posts: [{ platform: "Instagram", ok: true }] });
  });

  it("sends a chosen account along, makes a Story with no caption, and does not comment on a Story", async () => {
    h.publishAction.mockResolvedValue({ ok: true, results: [{ target: "IG", ok: true, externalId: "s1" }] });
    await withAccounts({ META_INSTAGRAM: "ig1" }, () => postInstagram.execute(ctx(), parsed(postInstagram, { media: "a1", surface: "story", caption: "x", first_comment: "y" })));
    const sent = h.publishAction.mock.calls[0][0];
    expect(sent).toMatchObject({ caption: "", surface: "STORY", accounts: { IG: ["ig1"] } });
    expect(calls).toHaveLength(0);
  });

  it("a Reel still processing is reported as such and the first comment waits", async () => {
    h.publishAction.mockResolvedValue({ ok: true, results: [{ target: "IG", ok: false, pending: true, error: "Instagram is still preparing the video." }] });
    const r = await postInstagram.execute(ctx(), parsed(postInstagram, { media: "a2", first_comment: "later" }));
    expect(r.ok).toBe(true);
    expect(r.text).toContain("still preparing");
    expect(r.data).toMatchObject({ first_comment: "waiting" });
    expect(calls).toHaveLength(0);
  });

  it("a first comment Instagram does not answer never holds up a live post", async () => {
    h.publishAction.mockResolvedValue({ ok: true, results: [{ target: "IG", ok: true, externalId: "m6" }] });
    answer = () => new Promise(() => undefined);
    const r = await postInstagram.execute(ctx({ deadline: Date.now() + 3_500 }), parsed(postInstagram, { media: "a1", first_comment: "x" }));
    expect(r).toMatchObject({ ok: true, data: { first_comment: "unknown" } });
    expect(r.text).toContain("The post is live. Instagram did not answer about the first comment");
  });

  it("a failed post is a failure with the reason; a failed first comment does not undo the post", async () => {
    h.publishAction.mockResolvedValue({ ok: true, results: [{ target: "IG", ok: false, error: "Instagram container 400" }] });
    expect(await postInstagram.execute(ctx(), parsed(postInstagram, { media: "a1" }))).toMatchObject({ ok: false, text: "Instagram container 400" });
    h.publishAction.mockResolvedValue({ ok: true, results: [{ target: "IG", ok: true, externalId: "m5" }] });
    answer = () => json({ error: { code: 100, message: "no" } }, false);
    const r = await postInstagram.execute(ctx(), parsed(postInstagram, { media: "a1", first_comment: "x" }));
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/first comment could not be added/);
  });
});

describe("post_instagram waits no longer than its caller", () => {
  const wait = async (left: number) => {
    h.publishAction.mockReset();
    h.publishAction.mockResolvedValue({ ok: true, results: [{ target: "IG", ok: false, pending: true, error: "Instagram is still preparing the video." }] });
    const r = await postInstagram.execute(ctx({ deadline: Date.now() + left }), parsed(postInstagram, { media: "a2", caption: "New reel" }));
    return { r, ms: (h.publishAction.mock.calls[0][0] as { igDeadlineMs: number }).igDeadlineMs };
  };

  it("gives the publisher a time limit inside the caller's own, so a slow video is parked and not cut off", async () => {
    const full = await wait(48_000);
    expect(full.ms).toBeGreaterThan(35_000);
    expect(full.ms).toBeLessThanOrEqual(36_000);
    const late = await wait(35_000);
    expect(late.ms).toBeLessThanOrEqual(23_000);
    expect((await wait(5_000)).ms).toBe(15_000);
    // parked is not a failure, and is never called live
    expect(full.r).toMatchObject({ ok: true, data: { posts: [{ ok: false, pending: true }] } });
  });
});

describe("comments", () => {
  it("writes the account's own comment and says it cannot be pinned", async () => {
    answer = () => json({ id: "c2" });
    const c = await commentOnInstagramPost.card(ctx(), parsed(commentOnInstagramPost, { post: "m1", text: "price 10,000" }));
    expect(c.lines.map((l) => l.value).join(" ")).toMatch(/pin/);
    expect(await commentOnInstagramPost.execute(ctx(), parsed(commentOnInstagramPost, { post: "m1", text: "price 10,000" }))).toMatchObject({ ok: true, data: { comment_id: "c2" } });
    expect(calls[0].url).toContain("/m1/comments");
  });

  it("turns comments off and on", async () => {
    answer = () => json({ success: true });
    expect((await setInstagramComments.execute(ctx(), parsed(setInstagramComments, { post: "m1", enabled: false }))).text).toMatch(/off/);
    expect(calls[0].body.get("comment_enabled")).toBe("false");
    expect(setInstagramComments.risk).toBe("low");
  });

  it("a failed Graph call is a plain failure without the token", async () => {
    answer = () => json({ error: { code: 10, message: "permission" } }, false);
    const r = await setInstagramComments.execute(ctx(), parsed(setInstagramComments, { post: "m1", enabled: true }));
    expect(r.ok).toBe(false);
    expect(r.text).not.toContain("IG_TOKEN");
  });

  it("delete: a card in the chat; over /mcp nothing is deleted until the confirm_token comes back", async () => {
    const card = await deleteInstagramComment.card(ctx(), parsed(deleteInstagramComment, { comment: "c9" }));
    expect(card.lines.map((l) => l.value).join(" ")).toMatch(/Ali: how much\?/);
    process.env.AUTH_SECRET = "test-secret-for-confirm-tokens";
    const first = (await deleteInstagramComment.card(ctx({ threadId: "mcp" }), parsed(deleteInstagramComment, { comment: "c9" })).catch((e: unknown) => e)) as { message: string };
    expect(first.message).toMatch(/Nothing was done yet/);
    const token = /confirm_token "([^"]+)"/.exec(first.message)?.[1] ?? "";
    expect(token).not.toBe("");
    // the old confirm flag is no longer an argument at all
    expect(() => parsed(deleteInstagramComment, { comment: "c9", confirm: true })).toThrow();
    await expect(deleteInstagramComment.card(ctx({ threadId: "mcp" }), parsed(deleteInstagramComment, { comment: "other", confirm_token: token }))).rejects.toThrow();
    await expect(deleteInstagramComment.card(ctx({ threadId: "mcp" }), parsed(deleteInstagramComment, { comment: "c9", confirm_token: token }))).resolves.toBeTruthy();
    h.deleteCommentAction.mockResolvedValue({ ok: true });
    expect(await deleteInstagramComment.execute(ctx(), parsed(deleteInstagramComment, { comment: "c9" }))).toMatchObject({ ok: true });
    expect(h.deleteCommentAction).toHaveBeenCalledWith("IG", "c9", undefined);
  });
});

describe("reads", () => {
  it("mentions are untrusted data; no mention is an honest empty answer", async () => {
    expect(listInstagramMentions.untrusted).toBe(true);
    answer = () => json({ data: [] });
    const r = await listInstagramMentions.run(ctx(), parsed(listInstagramMentions, {}));
    expect(r.data).toEqual({ count: 0, tagged_in: [] });
    expect(r.note).toMatch(/Story mentions/);
  });

  it("best time: not available is said, never invented", async () => {
    answer = () => json({ error: { code: 100, message: "unsupported metric" } }, false);
    const r = await getInstagramBestTime.run(ctx(), parsed(getInstagramBestTime, {}));
    expect(r.data).toEqual({ available: false });
    expect(r.note).toMatch(/get_post_insights/);
  });

  it("profile: warns when a buyer cannot tell how to order", async () => {
    answer = () => json({ username: "shop", biography: "Bags from Erbil", followers_count: 300 });
    const r = await getInstagramProfile.run(ctx(), parsed(getInstagramProfile, {}));
    expect(r.data).toMatchObject({ username: "shop", followers: 300, bio_has_phone: false, bio_has_order_link: false });
    expect(r.note).toMatch(/no phone number and no order link/);
  });

  it("a read with no Instagram account refuses plainly", async () => {
    h.lists = { META_INSTAGRAM: [] };
    await expect(getInstagramProfile.run(ctx(), parsed(getInstagramProfile, {}))).rejects.toThrow(/not connected/);
  });
});

describe("/mcp", () => {
  it("lists the ten tools with a scope, a title and the right hints", () => {
    expect(moreIgTools.map((t) => t.name)).toEqual([
      "list_instagram_mentions", "get_instagram_story_insights", "get_instagram_best_time", "get_instagram_profile",
      "post_instagram", "comment_on_instagram_post", "set_instagram_comments", "delete_instagram_comment", "reply_to_instagram_mention", "hide_comment",
    ]);
    for (const t of moreIgTools) {
      expect(t.title.length, t.name).toBeGreaterThan(5);
      expect(t.annotations.readOnlyHint, t.name).toBe(t.name.startsWith("list_") || t.name.startsWith("get_"));
    }
    expect(moreIgTools.find((t) => t.name === "post_instagram")?.scope).toBe("post");
    expect(moreIgTools.find((t) => t.name === "delete_instagram_comment")?.annotations.destructiveHint).toBe(true);
    expect(moreIgTools.find((t) => t.name === "hide_comment")?.annotations.destructiveHint).toBe(true);
  });

  it("post_instagram takes media_id / media_url / cover_media_id and a request_id, not the chat's attachment ids", () => {
    const shape = Object.keys(moreIgTools.find((t) => t.name === "post_instagram")!.inputSchema);
    for (const k of ["media_id", "media_url", "cover_media_id", "cover_url", "cover_frame_ms", "collaborators", "user_tags", "alt_text", "ai_generated", "location_id", "trial", "audio_name", "first_comment", "request_id"]) expect(shape, k).toContain(k);
    expect(shape).not.toContain("media");
    expect(shape).not.toContain("cover");
  });

  it("post_instagram asks for a file and checks a cover media id belongs to this workspace", async () => {
    const auth = { kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["post"] } as never;
    const tool = moreIgTools.find((t) => t.name === "post_instagram")!;
    expect(await tool.run({ caption: "x" }, { auth })).toMatchObject({ isError: true, text: expect.stringMatching(/needs a file/) });
    h.media = [{ id: "other", tenantId: "t2", url: "https://media.gituas.com/merchant/t2/c.jpg", kind: "image" }];
    expect(await tool.run({ media_id: "m1", cover_media_id: "other" }, { auth })).toMatchObject({ isError: true, text: expect.stringMatching(/cover_media_id must be a picture/) });
    expect(await tool.run({ media_id: "m1", cover_media_id: "x", cover_url: "https://a.b/c.jpg" }, { auth })).toMatchObject({ isError: true, text: expect.stringMatching(/not both/) });
  });
});
