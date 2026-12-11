import { beforeEach, describe, expect, it, vi } from "vitest";

// An ad made FROM one of the shop's own posts (src/lib/advideo/source-post.ts): the words of the idea (a trailing "with voice" is not part of it),
// the post that best matches an idea, the posts that may be used (the connected accounts' own), the picture copied into the workspace's storage,
// and what the script writer is told. The Graph API, the storage and the network are replaced.

const fb = vi.hoisted(() => ({ fetchPagePosts: vi.fn() }));
const ig = vi.hoisted(() => ({ fetchMedia: vi.fn() }));
const store = vi.hoisted(() => ({ put: vi.fn(async (pathname: string) => ({ url: `https://media.gituas.com/${pathname}`, pathname })) }));
vi.mock("@/lib/publishers/facebook-engage", () => fb);
vi.mock("@/lib/publishers/instagram-engage", () => ig);
vi.mock("@/lib/storage", () => store);

import sharp from "sharp";
import {
  forgetOwnPosts,
  importPostPhoto,
  loadOwnPosts,
  matchPost,
  meaningfulWords,
  normalizeWords,
  resolveVideoPost,
  sameId,
  sourcePostStubOf,
  stripVoicePhrase,
  stubOfPost,
  type SourcePost,
} from "@/lib/advideo/source-post";
import { directorUser, fallbackSpec, isHandleName } from "@/lib/advideo/write";
import type { AdBrief } from "@/lib/advideo/brief";

const QURAN = "ماڵەکەت بە دەنگی قورئان بڕازێنەرەوە 🌙 تابلۆی کارەبایی کە دەنگی قورئانی پیرۆز دەخوێنێتەوە، گەیاندن بۆ هەموو عێراق";
const post = (id: string, caption: string, createdAt: string, over: Partial<SourcePost> = {}): SourcePost => ({ id, platform: "FB", caption, createdAt, ...over });
const POSTS = [
  post("1_100", "کرێمی دەموچاو و سەوزەی سروشتی بۆ پێستی ناسک", "2026-12-10T10:00:00Z"),
  post("1_90", QURAN, "2026-12-05T10:00:00Z", { imageUrl: "https://scontent.xx.fbcdn.net/q.jpg" }),
  post("17890", "Summer sale on perfumes, order now", "2026-12-08T10:00:00Z", { platform: "IG" }),
];

beforeEach(() => {
  vi.clearAllMocks();
  forgetOwnPosts();
});

describe("the idea names the subject only: a trailing voice phrase is cut", () => {
  it("cuts Sorani, Arabic and English voice phrases at the end of an ad's idea", () => {
    expect(stripVoicePhrase("تابلۆی بۆردی کارەبایی، بە دەنگەوە")).toBe("تابلۆی بۆردی کارەبایی");
    expect(stripVoicePhrase("تابلۆی بۆردی کارەبایی بە دەنگ")).toBe("تابلۆی بۆردی کارەبایی");
    expect(stripVoicePhrase("تابلۆی کارەبایی بەدەنگەوە.")).toBe("تابلۆی کارەبایی");
    expect(stripVoicePhrase("the electric frame, with voice")).toBe("the electric frame");
    expect(stripVoicePhrase("the electric frame with a voiceover")).toBe("the electric frame");
    expect(stripVoicePhrase("لوحة كهربائية بالصوت")).toBe("لوحة كهربائية");
    expect(stripVoicePhrase("لوحة كهربائية، مع صوت")).toBe("لوحة كهربائية");
  });

  it("leaves an idea that has no voice phrase, a product named after sound, and a bare one-word idea as they are", () => {
    expect(stripVoicePhrase("تابلۆی بۆردی کارەبایی")).toBe("تابلۆی بۆردی کارەبایی");
    expect(stripVoicePhrase("مكبر صوت")).toBe("مكبر صوت");
    expect(stripVoicePhrase("a voice recorder for your desk")).toBe("a voice recorder for your desk");
    expect(stripVoicePhrase("with voice")).toBe("with voice");
  });
});

describe("meaningful words", () => {
  it("folds the letters people type either way, drops diacritics, the tatweel and short or common words", () => {
    expect(normalizeWords("كارەبايي")).toBe(normalizeWords("کارەبایی"));
    expect(normalizeWords("کــارەبا")).toBe(normalizeWords("کارەبا"));
    expect(normalizeWords("قُرآن")).toBe(normalizeWords("قران"));
    expect(meaningfulWords("Electric BOARD")).toEqual(["electric", "board"]);
    const words = meaningfulWords("بۆ ئەم تابلۆی بۆردی کارەبایی بە دەنگەوە");
    expect(words).toEqual(expect.arrayContaining([normalizeWords("تابلۆی"), normalizeWords("بۆردی"), normalizeWords("کارەبایی")]));
    for (const common of ["بۆ", "ئەم", "بە", "دەنگەوە"]) expect(words).not.toContain(normalizeWords(common));
  });
});

describe("the post that best matches the idea", () => {
  it("picks the post that shows the product, whatever the Arabic-letter variants and the Sorani suffixes", () => {
    expect(matchPost("تابلۆی بۆردی کارەبایی", POSTS)?.id).toBe("1_90");
    expect(matchPost("كارەبايي قورئان", POSTS)?.id).toBe("1_90");
    expect(matchPost("perfumes", POSTS)?.id).toBe("17890");
    expect(matchPost("کرێمی دەموچاو", POSTS)?.id).toBe("1_100");
  });

  it("ignores unrelated posts: nothing shared (or only common words) matches nothing", () => {
    expect(matchPost("کاڵای ئەلیکترۆنی", POSTS)).toBeNull();
    expect(matchPost("ئەم بۆ لە بە", POSTS)).toBeNull();
    expect(matchPost("سەعاتی دیوار", POSTS)).toBeNull();
    expect(matchPost("anything", [])).toBeNull();
  });

  it("takes the most shared words, and the newest post on a tie", () => {
    const older = post("a", "قاوەی ئەسپرێسۆ و کێک", "2026-12-01T00:00:00Z");
    const newer = post("b", "قاوەی ئەسپرێسۆ", "2026-12-09T00:00:00Z");
    expect(matchPost("قاوەی ئەسپرێسۆ", [older, newer])?.id).toBe("b");
    expect(matchPost("قاوەی ئەسپرێسۆ", [newer, older])?.id).toBe("b");
    expect(matchPost("قاوەی ئەسپرێسۆ و کێک", [newer, older])?.id).toBe("a");
  });
});

describe("reading the shop's own posts", () => {
  const FBPOST = { id: "1_90", message: QURAN, permalink_url: "https://fb.com/p/90", created_time: "2026-12-05T10:00:00Z", full_picture: "https://scontent.xx.fbcdn.net/q.jpg" };
  const IGMEDIA = { id: "17890", caption: "Summer sale on perfumes", media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/i.jpg", timestamp: "2026-12-08T10:00:00Z", permalink: "https://instagram.com/p/x" };

  it("reads Facebook and Instagram together, newest first, with the picture of each (a video's cover for a video)", async () => {
    fb.fetchPagePosts.mockResolvedValue({ ok: true, data: [FBPOST] });
    ig.fetchMedia.mockResolvedValue({ ok: true, data: [IGMEDIA, { id: "v1", caption: "clip", media_type: "VIDEO", media_url: "https://x/video.mp4", thumbnail_url: "https://scontent.cdninstagram.com/t.jpg", timestamp: "2026-12-09T10:00:00Z" }] });
    const r = await loadOwnPosts("t1", 20, 5_000);
    expect(r.failed).toBe(false);
    expect(r.posts.map((p) => p.id)).toEqual(["v1", "17890", "1_90"]);
    expect(r.posts[0].imageUrl).toBe("https://scontent.cdninstagram.com/t.jpg");
    expect(r.posts[2]).toMatchObject({ platform: "FB", caption: QURAN, imageUrl: "https://scontent.xx.fbcdn.net/q.jpg" });
    expect(fb.fetchPagePosts).toHaveBeenCalledWith("t1", 20);
  });

  it("is failed (not 'no posts') when every connected platform fails, and fine with a shop that has only one of them", async () => {
    fb.fetchPagePosts.mockResolvedValue({ ok: false, error: "FB posts 500" });
    ig.fetchMedia.mockResolvedValue({ ok: false, error: "IG media 500" });
    expect((await loadOwnPosts("t1", 20, 5_000)).failed).toBe(true);
    forgetOwnPosts();
    fb.fetchPagePosts.mockResolvedValue({ ok: true, data: [FBPOST] });
    ig.fetchMedia.mockResolvedValue({ ok: false, error: "Instagram is not connected" });
    expect((await loadOwnPosts("t1", 20, 5_000)).failed).toBe(false);
    forgetOwnPosts();
    fb.fetchPagePosts.mockResolvedValue({ ok: false, error: "Facebook is not connected" });
    ig.fetchMedia.mockResolvedValue({ ok: false, error: "Instagram is not connected" });
    expect((await loadOwnPosts("t1", 20, 5_000)).failed).toBe(false);
  });

  it("gives up on a read that is slower than its budget", async () => {
    fb.fetchPagePosts.mockReturnValue(new Promise(() => undefined));
    ig.fetchMedia.mockReturnValue(new Promise(() => undefined));
    const r = await loadOwnPosts("t1", 20, 30);
    expect(r).toEqual({ posts: [], failed: true });
  });

  it("accepts a Facebook post by its whole id or by the part after the underscore", () => {
    expect(sameId("1_90", "1_90")).toBe(true);
    expect(sameId("90", "1_90")).toBe(true);
    expect(sameId("9", "1_90")).toBe(false);
    expect(sameId("", "1_90")).toBe(false);
  });

  describe("resolveVideoPost", () => {
    const read = () => {
      fb.fetchPagePosts.mockResolvedValue({ ok: true, data: [FBPOST] });
      ig.fetchMedia.mockResolvedValue({ ok: true, data: [IGMEDIA] });
    };
    const ad = { tenantId: "t1", idea: "تابلۆی بۆردی کارەبایی", kind: "ad" as const, hasProduct: false, hasPictures: false, budgetMs: 5_000 };

    it("uses the post that was named when it is one of the connected accounts' posts", async () => {
      read();
      expect(await resolveVideoPost({ ...ad, postId: "1_90" })).toMatchObject({ ok: true, auto: false, post: { id: "1_90" } });
      expect(await resolveVideoPost({ ...ad, postId: "17890" })).toMatchObject({ ok: true, post: { id: "17890", platform: "IG" } });
    });

    it("refuses a post that is not one of the workspace's own (never a stranger's post, whatever id the model made up)", async () => {
      read();
      expect(await resolveVideoPost({ ...ad, postId: "999_1" })).toEqual({ ok: false, reason: "notFound" });
      forgetOwnPosts();
      fb.fetchPagePosts.mockResolvedValue({ ok: false, error: "FB posts 500" });
      ig.fetchMedia.mockResolvedValue({ ok: false, error: "IG media 500" });
      expect(await resolveVideoPost({ ...ad, postId: "1_90" })).toEqual({ ok: false, reason: "unreadable" });
    });

    it("with no post named, matches an ad that has no product and no attached picture to the right post", async () => {
      read();
      expect(await resolveVideoPost(ad)).toMatchObject({ ok: true, auto: true, post: { id: "1_90" } });
    });

    it("does not look for a post when there is a product, an attached picture or a story, or when nothing matches (the video is made as before)", async () => {
      read();
      expect(await resolveVideoPost({ ...ad, hasProduct: true })).toEqual({ ok: true, post: null, auto: false });
      expect(await resolveVideoPost({ ...ad, hasPictures: true })).toEqual({ ok: true, post: null, auto: false });
      expect(await resolveVideoPost({ ...ad, kind: "story" })).toEqual({ ok: true, post: null, auto: false });
      expect(fb.fetchPagePosts).not.toHaveBeenCalled();
      expect(await resolveVideoPost({ ...ad, idea: "سەعاتی دیوار" })).toEqual({ ok: true, post: null, auto: false });
    });

    it("carries on with no post when the posts cannot be read for the match", async () => {
      fb.fetchPagePosts.mockRejectedValue(new Error("down"));
      ig.fetchMedia.mockRejectedValue(new Error("down"));
      expect(await resolveVideoPost(ad)).toEqual({ ok: true, post: null, auto: false });
    });
  });
});

describe("the post's picture", () => {
  const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: "#336699" } }).png().toBuffer();
  const answer = (body: Buffer, ok = true) => vi.fn(async () => new Response(new Uint8Array(body), { status: ok ? 200 : 404, headers: { "content-type": "image/png" } }));

  it("is copied into the workspace's own storage as a JPEG, under a path that is the same for the same post", async () => {
    vi.stubGlobal("fetch", answer(await png()));
    const url = await importPostPhoto("t1", post("1_90", QURAN, "2026-12-05T10:00:00Z", { imageUrl: "https://scontent.xx.fbcdn.net/q.png?x=1" }));
    expect(url).toBe("https://media.gituas.com/merchant/t1/advideo-post/FB-1_90.jpg");
    const [path, body, opts] = store.put.mock.calls[0] as unknown as [string, Buffer, { contentType: string; allowOverwrite: boolean }];
    expect(path).toBe("merchant/t1/advideo-post/FB-1_90.jpg");
    expect(opts).toMatchObject({ contentType: "image/jpeg", allowOverwrite: true });
    expect((await sharp(body).metadata()).format).toBe("jpeg");
    vi.unstubAllGlobals();
  });

  it("is skipped (the video is made from the text) for a post with no picture, an address that is not Facebook's or Instagram's, or a picture that cannot be read", async () => {
    const f = answer(await png());
    vi.stubGlobal("fetch", f);
    expect(await importPostPhoto("t1", post("1", "x", "2026-12-05T10:00:00Z"))).toBeNull();
    expect(await importPostPhoto("t1", post("1", "x", "2026-12-05T10:00:00Z", { imageUrl: "https://evil.example/a.jpg" }))).toBeNull();
    expect(await importPostPhoto("t1", post("1", "x", "2026-12-05T10:00:00Z", { imageUrl: "http://scontent.xx.fbcdn.net/a.jpg" }))).toBeNull();
    expect(f).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", answer(Buffer.from("not a picture")));
    expect(await importPostPhoto("t1", post("1", "x", "2026-12-05T10:00:00Z", { imageUrl: "https://scontent.xx.fbcdn.net/a.jpg" }))).toBeNull();
    vi.stubGlobal("fetch", answer(Buffer.alloc(0), false));
    expect(await importPostPhoto("t1", post("1", "x", "2026-12-05T10:00:00Z", { imageUrl: "https://scontent.xx.fbcdn.net/a.jpg" }))).toBeNull();
    expect(store.put).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("the stub kept in the spec", () => {
  it("keeps the tidied text (no links, cut) and the stored picture, and reads back only what is valid and the workspace's own", () => {
    const stub = stubOfPost(post("1_90", `${QURAN} https://example.com/buy?x=1\n\n\n${"ب".repeat(900)}`, "2026-12-05T10:00:00Z", { permalink: "https://fb.com/p/90" }), "https://media.gituas.com/merchant/t1/advideo-post/FB-1_90.jpg")!;
    expect(stub.text).not.toContain("https://");
    expect(Array.from(stub.text).length).toBeLessThanOrEqual(700);
    expect(stub).toMatchObject({ id: "1_90", platform: "FB", link: "https://fb.com/p/90", photo: "https://media.gituas.com/merchant/t1/advideo-post/FB-1_90.jpg" });
    expect(sourcePostStubOf(stub, "t1")).toEqual(stub);
    expect(sourcePostStubOf(stub, "t2")).not.toHaveProperty("photo");
    expect(sourcePostStubOf({ ...stub, photo: "https://evil.example/a.jpg" }, "t1")).not.toHaveProperty("photo");
    expect(sourcePostStubOf({ id: "", platform: "FB", text: "x" }, "t1")).toBeNull();
    expect(sourcePostStubOf({ id: "1", platform: "TT", text: "x" }, "t1")).toBeNull();
    expect(sourcePostStubOf(null, "t1")).toBeNull();
    expect(stubOfPost(post("1", "", "2026-12-05T10:00:00Z"))).toBeNull();
  });
});

describe("what the script writer is told", () => {
  const brief = (name: string): AdBrief => ({
    name, tagline: null, deliveryNote: null, deliveryLine: null, primary: "#000000", accent: "#E0A526", logoUrl: null, handle: "@cosmetic_online23", phone: null,
    product: null, catalog: [], photos: ["https://media.gituas.com/merchant/t1/advideo-post/FB-1_90.jpg"], refPhotos: 1, refIndices: [0], clips: [],
  });
  const factsOf = (user: string) => JSON.parse(/Facts:\n([\s\S]*?\n\})\n/.exec(user)![1]);

  it("gets the post's text as the product's facts and is told the post's picture is the first reference picture", () => {
    const user = directorUser(brief("Barham"), "تابلۆی بۆردی کارەبایی", undefined, { kind: "ad", lang: "ckb", sourcePost: { platform: "FB", text: QURAN, picture: true } });
    expect(factsOf(user).post_facts).toEqual({ from: "the shop's Facebook post", text: QURAN });
    expect(factsOf(user).owner_request).toBe("تابلۆی بۆردی کارەبایی");
    expect(user).toMatch(/post_facts is the text of the shop's OWN post/);
    expect(user).toMatch(/FIRST of reference_picture_indices/);
  });

  it("says nothing of a post when there is none, exactly as before", () => {
    const user = directorUser(brief("Barham"), "an ad", undefined, { kind: "ad", lang: "ckb" });
    expect(factsOf(user)).not.toHaveProperty("post_facts");
    expect(user).not.toMatch(/post_facts/);
  });

  it("never offers a bare @handle as the brand name: the brand is null and the writer is told no handle goes on the screen or in the voice", () => {
    expect(isHandleName("@cosmetic_online23")).toBe(true);
    expect(isHandleName("Barham Shop")).toBe(false);
    const handleOnly = directorUser(brief("@cosmetic_online23"), "an ad", undefined, { kind: "ad", lang: "ckb" });
    expect(factsOf(handleOnly).brand.name).toBeNull();
    expect(handleOnly).toMatch(/only an Instagram handle: never write the handle or any @name as on-screen text/);
    const named = directorUser(brief("Barham Shop"), "an ad", undefined, { kind: "ad", lang: "ckb" });
    expect(factsOf(named).brand.name).toBe("Barham Shop");
    expect(named).not.toMatch(/only an Instagram handle/);
  });

  it("the plain storyboard (when the model fails) does not open on the handle either", () => {
    const hook = (b: AdBrief) => fallbackSpec(b, "seed", [], null, "en").scenes[0].text;
    expect(hook(brief("@cosmetic_online23"))).toBe("Welcome");
    expect(hook(brief("Barham Shop"))).toBe("Barham Shop");
    expect(fallbackSpec(brief("@cosmetic_online23"), "seed", [], null, "en").caption).not.toContain("@cosmetic_online23");
  });
});
