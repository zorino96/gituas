import { beforeEach, describe, expect, it, vi } from "vitest";

// Naming ONE post: a pasted link or id is understood (pure), and its comments are read page by page following Graph's paging.

vi.mock("@/lib/publishers/instagram", () => ({ HOST: "https://graph.instagram.com", V: "https://graph.instagram.com/v21.0", getIgCred: vi.fn(async () => ({ token: "TOK", igUserId: "ig1" })) }));
vi.mock("@/lib/publishers/facebook", () => ({ FB_V: "https://graph.facebook.com/v21.0", loadFbCred: vi.fn(async () => ({ token: "TOK", pageId: "page1" })) }));

import { parsePostRef, readFacebookPost, readInstagramPost } from "@/lib/publishers/post-comments";

describe("parsePostRef", () => {
  it("reads the shortcode of an Instagram reel, reels, post or tv link, however it is pasted", () => {
    for (const url of [
      "https://www.instagram.com/reel/DAbCdEfGh12/",
      "https://instagram.com/reels/DAbCdEfGh12/?igsh=abc",
      "instagram.com/p/DAbCdEfGh12",
      "<https://www.instagram.com/someshop/p/DAbCdEfGh12/>",
      "https://www.instagram.com/tv/DAbCdEfGh12/",
      "  https://m.instagram.com/reel/DAbCdEfGh12/  ",
    ]) {
      expect(parsePostRef(url), url).toEqual({ platform: "IG", shortcode: "DAbCdEfGh12", ids: [], tokens: [] });
    }
  });

  it("reads Facebook post, video, reel and permalink links", () => {
    expect(parsePostRef("https://www.facebook.com/myshop/posts/1234567890123")).toEqual({ platform: "FB", ids: ["1234567890123"], tokens: [] });
    expect(parsePostRef("https://www.facebook.com/myshop/videos/9876543210")).toEqual({ platform: "FB", ids: ["9876543210"], tokens: [] });
    expect(parsePostRef("https://www.facebook.com/reel/5555555555")).toEqual({ platform: "FB", ids: ["5555555555"], tokens: [] });
    expect(parsePostRef("https://www.facebook.com/permalink.php?story_fbid=1112223334&id=7778889990")).toEqual({ platform: "FB", ids: ["1112223334", "7778889990_1112223334"], tokens: [] });
    expect(parsePostRef("https://www.facebook.com/watch/?v=4443332221")).toEqual({ platform: "FB", ids: ["4443332221"], tokens: [] });
    const pfbid = parsePostRef("https://www.facebook.com/myshop/posts/pfbid02AbCdEf123");
    expect(pfbid).toEqual({ platform: "FB", ids: [], tokens: ["pfbid02AbCdEf123"] });
  });

  it("takes a bare id (a media id, a post id, pageid_postid) and leaves the platform to the caller", () => {
    expect(parsePostRef("17895695668004550")).toEqual({ platform: null, ids: ["17895695668004550"], tokens: [] });
    expect(parsePostRef("123456789_987654321")).toEqual({ platform: null, ids: ["123456789_987654321"], tokens: [] });
  });

  it("answers null for what is not a post: junk, another site, an Instagram profile, a Facebook page with no post", () => {
    for (const bad of ["", "   ", "hello world", "https://example.com/reel/DAbCdEfGh12", "https://www.instagram.com/someshop/", "https://www.facebook.com/myshop", "12"]) {
      expect(parsePostRef(bad), bad).toBeNull();
    }
  });
});

describe("reading all the comments of a post", () => {
  const page = (data: unknown[], next?: string) => ({ ok: true, status: 200, json: async () => ({ data, ...(next ? { paging: { next } } : {}) }) }) as Response;
  const urls: string[] = [];
  const answer = (route: (u: string) => Response) => vi.stubGlobal("fetch", vi.fn(async (u: URL | string) => (urls.push(String(u)), route(String(u)))));
  const media = [
    { id: "m0", permalink: "https://www.instagram.com/p/OTHER000000/", timestamp: "2026-12-01T00:00:00+0000" },
    { id: "m1", shortcode: "DAbCdEfGh12", permalink: "https://www.instagram.com/reel/DAbCdEfGh12/", timestamp: "2026-12-02T00:00:00+0000", comments_count: 82 },
  ];
  const comments = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${from + i}`, text: `comment ${from + i}`, username: `u${from + i}`, timestamp: "2026-12-03T00:00:00+0000" }));
  const self = { id: "ig1", username: "shop" };

  beforeEach(() => {
    urls.length = 0;
    vi.unstubAllGlobals();
  });

  it("finds the reel by its shortcode among the account's own media and follows paging.next until all 82 comments are read", async () => {
    answer((u) => {
      if (u.includes("/ig1/media")) return page(media);
      if (u.includes("/m1/comments") && !u.includes("after=")) return page(comments(1, 50), "https://graph.instagram.com/v21.0/m1/comments?after=P2&access_token=TOK");
      if (u.includes("after=P2")) return page(comments(51, 32));
      return { ok: false, status: 404, json: async () => ({ error: {} }) } as Response;
    });
    const r = await readInstagramPost("t1", parsePostRef("https://www.instagram.com/reel/DAbCdEfGh12/")!, { self, max: 500, deadline: Date.now() + 30_000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.read).toBe(82);
    expect(r.more).toBe(false);
    expect(r.post.comments).toHaveLength(82);
    expect(r.post.id).toBe("m1");
  });

  it("stops at max and says more exist", async () => {
    answer((u) => {
      if (u.includes("/ig1/media")) return page(media);
      if (u.includes("after=P2")) return page(comments(51, 50), "https://graph.instagram.com/v21.0/m1/comments?after=P3&access_token=TOK");
      return page(comments(1, 50), "https://graph.instagram.com/v21.0/m1/comments?after=P2&access_token=TOK");
    });
    const r = await readInstagramPost("t1", parsePostRef("instagram.com/reel/DAbCdEfGh12")!, { self, max: 60, deadline: Date.now() + 30_000 });
    expect(r.ok && r.read).toBe(60);
    expect(r.ok && r.more).toBe(true);
  });

  it("does not follow a paging link that points to another host", async () => {
    answer((u) => {
      if (u.includes("/ig1/media")) return page(media);
      return page(comments(1, 5), "https://evil.example/steal?access_token=TOK");
    });
    const r = await readInstagramPost("t1", parsePostRef("instagram.com/p/DAbCdEfGh12")!, { self, max: 500, deadline: Date.now() + 30_000 });
    expect(r.ok && r.read).toBe(5);
    expect(urls.some((u) => u.includes("evil.example"))).toBe(false);
  });

  it("says not_found for a link that is not one of the account's own posts (a foreign post is never read)", async () => {
    answer((u) => (u.includes("/ig1/media") ? page(media) : page([])));
    const r = await readInstagramPost("t1", parsePostRef("instagram.com/reel/ZZZZZZZZZZZ")!, { self, max: 500, deadline: Date.now() + 30_000 });
    expect(r).toEqual({ ok: false, reason: "not_found" });
    expect(urls.some((u) => u.includes("/comments"))).toBe(false);
  });

  it("Facebook: reads the Page's own post by id and pages its top-level comments", async () => {
    const fbComments = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `fc${from + i}`, message: `hi ${from + i}`, from: { id: `p${from + i}`, name: `Person ${from + i}` }, created_time: "2026-12-03T00:00:00+0000" }));
    answer((u) => {
      if (u.includes("/page1_1234567890123?")) return { ok: true, status: 200, json: async () => ({ id: "page1_1234567890123", message: "New bags", permalink_url: "https://www.facebook.com/page1/posts/1234567890123", from: { id: "page1" } }) } as Response;
      if (u.includes("/comments") && !u.includes("after=")) return page(fbComments(1, 50), "https://graph.facebook.com/v21.0/page1_1234567890123/comments?after=N2&access_token=TOK");
      if (u.includes("after=N2")) return page(fbComments(51, 10));
      return { ok: false, status: 404, json: async () => ({ error: {} }) } as Response;
    });
    const r = await readFacebookPost("t1", parsePostRef("https://www.facebook.com/page1/posts/1234567890123")!, { max: 500, deadline: Date.now() + 30_000 });
    expect(r.ok && r.read).toBe(60);
    expect(r.ok && r.post.comments).toHaveLength(60);
  });

  it("Facebook: a post that is not the Page's own is refused", async () => {
    answer((u) => ({ ok: true, status: 200, json: async () => (u.includes("/feed") ? { data: [] } : { id: "9_1234567890123", from: { id: "someoneelse" }, permalink_url: "https://www.facebook.com/other/posts/1234567890123" }) }) as Response);
    const r = await readFacebookPost("t1", parsePostRef("https://www.facebook.com/other/posts/1234567890123")!, { max: 500, deadline: Date.now() + 30_000 });
    expect(r).toEqual({ ok: false, reason: "not_found" });
  });

  const link = () => parsePostRef("instagram.com/reel/DAbCdEfGh12")!;
  const refusal = (status: number, error: unknown) => ({ ok: false, status, json: async () => ({ error }) }) as Response;
  const commentCalls = () => urls.filter((u) => u.includes("/comments")).length;
  const read = (ms = 30_000) => readInstagramPost("t1", link(), { self, max: 500, deadline: Date.now() + ms });

  it("reads a post whose comment has a reply (Graph wraps replies in data), and knows the reply is ours", async () => {
    answer((u) =>
      u.includes("/ig1/media")
        ? page(media)
        : page([
            { id: "c1", text: "price?", username: "u1", replies: { data: [{ id: "r1", text: "10" }] } },
            { id: "c2", text: "hi", username: "u2" },
            { id: "r1", text: "10", username: "shop", from: { id: "ig1" } },
          ]),
    );
    const r = await read();
    expect(r.ok && r.post.comments.map((c) => [c.id, c.replies.map((x) => [x.id, x.fromUs])])).toEqual([["c1", [["r1", true]]], ["c2", []]]);
  });

  it("tries a passing failure once more, with fewer rows when it came from Meta, and logs only the codes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const fail of [() => refusal(500, { code: 1, error_subcode: 99, type: "OAuthException", message: "SECRET WORDS" }), () => refusal(400, { code: 2, is_transient: true }), () => { throw new TypeError("fetch failed https://x?access_token=TOK"); }]) {
      urls.length = 0;
      warn.mockClear();
      answer((u) => (u.includes("/ig1/media") ? page(media) : commentCalls() === 1 ? fail() : page(comments(1, 3))));
      const r = await read();
      expect(r.ok && r.read).toBe(3);
      expect(commentCalls()).toBe(2);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = warn.mock.calls[0].join(" ");
      expect(line).toContain("[post-comments] IG comments failed:");
      expect(line).not.toMatch(/TOK|SECRET|https?:|DAbCdEfGh12/);
    }
    answer((u) => (u.includes("/ig1/media") ? page(media) : refusal(500, { code: 1, error_subcode: 99, type: "OAuthException" })));
    urls.length = 0;
    warn.mockClear();
    expect(await read()).toEqual({ ok: false, reason: "failed" });
    expect(urls.filter((u) => u.includes("/comments")).map((u) => new URL(u).searchParams.get("limit"))).toEqual(["50", "20"]);
    expect(warn.mock.calls[0][0]).toBe("[post-comments] IG comments failed: status=500 code=1 subcode=99 type=OAuthException try=1 retrying");
    warn.mockRestore();
  });

  it("does not try again on a rate limit, a dead token, a plain refusal, or with no time left", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [status, error] of [[400, { code: 4, is_transient: true }], [403, { code: 17 }], [500, { code: 32 }], [400, { code: 613 }], [401, { code: 190 }], [429, {}], [400, { code: 100 }]] as const) {
      urls.length = 0;
      answer((u) => (u.includes("/ig1/media") ? page(media) : refusal(status, error)));
      expect(await read()).toEqual({ ok: false, reason: "failed" });
      expect(commentCalls(), JSON.stringify(error)).toBe(1);
    }
    urls.length = 0;
    answer((u) => (u.includes("/ig1/media") ? page(media) : refusal(500, {})));
    expect((await read(2_000)).ok).toBe(false);
    expect(commentCalls()).toBe(1);
    warn.mockRestore();
  });

  it("a post with no comment at all is an empty list even when its comments edge fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answer((u) => (u.includes("/ig1/media") ? page([{ ...media[1], comments_count: 0 }]) : refusal(400, { code: 100 })));
    expect(await read()).toMatchObject({ ok: true, read: 0, more: false, post: { id: "m1", comments: [] } });
    warn.mockRestore();
  });

  it("does not say 'not found' when the account's posts could not be read to the end", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answer((u) => (u.includes("after=") ? refusal(400, { code: 4 }) : page([media[0]], "https://graph.instagram.com/v21.0/ig1/media?after=P2&access_token=TOK")));
    expect(await read()).toEqual({ ok: false, reason: "failed" });
    warn.mockRestore();
  });
});
