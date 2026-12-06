import { beforeEach, describe, expect, it, vi } from "vitest";

// The YouTube and TikTok Batch 2 tools (G-53 to G-62): one definition for the chat and /mcp. The platform cores are replaced (they have their own
// tests); what is tested here: the tools are in both lists, the arguments are checked, the cards show the choices in three languages, the extra
// settings reach the core, and the /mcp face maps files the way writes.ts expects.

const h = vi.hoisted(() => ({
  lists: { YOUTUBE: [{ id: "UC1", name: "Shop channel" }] as { id: string; name: string }[] },
  thumb: vi.fn(),
  stats: vi.fn(),
  recent: vi.fn(),
  link: { payload: null as Record<string, unknown> | null },
  room: 5,
}));

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: h.lists.YOUTUBE })) }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountUsage: async () => ({ cap: 2, have: { TIKTOK: 1 } }) }));
vi.mock("@/lib/mcp/links", () => ({
  linkRoom: async () => h.room,
  LINK_TTL_MS: 15 * 60_000,
  createLink: async (a: { payload: Record<string, unknown> }) => {
    h.link.payload = a.payload;
    return { url: "https://gituas.com/mcp-link/tiktok?t=abc" };
  },
}));
vi.mock("@/lib/publishers/youtube-thumbnail", async (orig) => ({ ...(await orig<typeof import("@/lib/publishers/youtube-thumbnail")>()), setYouTubeThumbnail: h.thumb }));
vi.mock("@/lib/publishers/youtube-engage", () => ({ fetchVideoStats: h.stats, fetchRecentVideos: h.recent }));

import { ALL_TOOLS } from "@/lib/chat/tools";
import { getYoutubeVideoStats, setYoutubeThumbnail } from "@/lib/chat/tools/more-yt-tt";
import { post_tiktok, post_youtube } from "@/lib/chat/tools/writes-extra";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";
import { readTikTokLink } from "@/lib/mcp/tiktok-link";
import { mcpTools } from "@/lib/mcp/tools";
import { prepareTikTok, tiktokLink, youtubeExtras } from "@/lib/tools/publish-extra";
import { ownerCorpus } from "@/lib/chat/guard";

const img = { id: "a1", url: "https://media.gituas.com/merchant/t1/chat/1.png", pathname: "merchant/t1/chat/1.png", kind: "image" as const, name: "cover.png" };
const jpg = { id: "a2", url: "https://media.gituas.com/merchant/t1/chat/2.jpg", pathname: "merchant/t1/chat/2.jpg", kind: "image" as const, name: "p.jpg" };
const vid = { id: "a3", url: "https://media.gituas.com/merchant/t1/chat/3.mp4", pathname: "merchant/t1/chat/3.mp4", kind: "video" as const, name: "clip.mp4" };
const ctxOf = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [img, jpg, vid], review: true, deadline: Date.now() + 60_000, ...over });
const corpus = ownerCorpus(["hello"]);

beforeEach(() => {
  vi.clearAllMocks();
  h.lists.YOUTUBE = [{ id: "UC1", name: "Shop channel" }];
  h.room = 5;
  h.link.payload = null;
});

describe("the registry and /mcp", () => {
  it("has both new tools in the chat list and all four faces in /mcp", () => {
    for (const n of ["set_youtube_thumbnail", "get_youtube_video_stats"]) expect(ALL_TOOLS.some((t) => t.name === n), n).toBe(true);
    for (const n of ["set_youtube_thumbnail", "get_youtube_video_stats", "post_youtube", "post_tiktok"]) {
      const t = mcpTools.find((x) => x.name === n);
      expect(t, n).toBeTruthy();
      expect(t!.title.length, `${n} title`).toBeGreaterThan(5);
      expect(t!.description.length, `${n} description`).toBeGreaterThan(80);
    }
    expect(new Set(mcpTools.map((t) => t.name)).size).toBe(mcpTools.length);
  });

  it("never offers a money or campaign tool for TikTok here", () => {
    const names = mcpTools.map((t) => t.name);
    expect(names.filter((n) => /tiktok/.test(n) && /campaign|budget|enable/.test(n))).toEqual([]);
  });

  it("gives /mcp a media id where the chat has an attachment id, and the same optional settings", () => {
    const yt = mcpTools.find((t) => t.name === "post_youtube")!;
    expect(Object.keys(yt.inputSchema)).toEqual(expect.arrayContaining(["video", "title", "privacy", "madeForKids", "tags", "category", "language", "audio_language", "paid_promotion", "youtube_account", "request_id"]));
    expect(yt.description).toContain("media id");
    const tt = mcpTools.find((t) => t.name === "post_tiktok")!;
    expect(Object.keys(tt.inputSchema)).toEqual(expect.arrayContaining(["media", "caption", "auto_add_music", "cover_ms"]));
    const th = mcpTools.find((t) => t.name === "set_youtube_thumbnail")!;
    expect(th.description).not.toContain('"a1"');
  });

  it("maps the media of a call to the places writes.ts reads (media_id, or media_ids for several) and the chat tool accepts what comes out", async () => {
    const seen: { name: string; args: Record<string, unknown>; chatArgs: unknown }[] = [];
    vi.resetModules();
    vi.doMock("@/lib/mcp/tools/writes", () => ({
      toolFor: (spec: { name: string; toChat: (a: Record<string, unknown>, m: unknown) => unknown }) => ({
        run: async (args: Record<string, unknown>) => {
          const n = Array.isArray(args.media_ids) ? args.media_ids.length : 1;
          seen.push({ name: spec.name, args, chatArgs: spec.toChat(args, { id: "a1" }) });
          return { text: `ok ${n}` };
        },
      }),
    }));
    const { moreYtTtTools } = await import("@/lib/mcp/tools/more-yt-tt");
    const run = (name: string, args: Record<string, unknown>) => moreYtTtTools.find((t) => t.name === name)!.run(args, {} as never);

    await run("post_youtube", { video: "m1", title: "T", privacy: "private", madeForKids: false, tags: ["a"], paid_promotion: true });
    await run("set_youtube_thumbnail", { video_id: "abcdefghijk", image: "m2" });
    await run("post_tiktok", { media: ["m3"], caption: "hi", auto_add_music: true });
    const many = await run("post_tiktok", { media: ["m4", "m5"], caption: "two" });
    const none = await run("post_tiktok", { media: [] });

    expect(seen[0].args.media_id).toBe("m1");
    expect(seen[1].args.media_id).toBe("m2");
    expect(seen[2].args.media_id).toBe("m3");
    expect(seen[3].args.media_ids).toEqual(["m4", "m5"]);
    expect(none).toMatchObject({ isError: true });
    expect(many.text).toBe("ok 2");
    // What the chat tools are given must fit their own strict schemas.
    expect(post_youtube.schema.safeParse(seen[0].chatArgs).success).toBe(true);
    expect(setYoutubeThumbnail.schema.safeParse(seen[1].chatArgs).success).toBe(true);
    expect(post_tiktok.schema.safeParse(seen[2].chatArgs).success).toBe(true);
    expect(seen[3].chatArgs).toMatchObject({ media: ["a1", "a2"] });
    vi.doUnmock("@/lib/mcp/tools/writes");
  });
});

describe("YouTube upload settings (G-57, G-58)", () => {
  it("accepts nothing at all (nothing is forced) and sends the paid placement answer as false", () => {
    expect(youtubeExtras({}, corpus)).toEqual({ ok: true, extras: { paidPromotion: false } });
  });

  it("takes tags, a category by name or id, languages and the paid placement flag", () => {
    const r = youtubeExtras({ youtube_tags: ["#Shoes", "shoes", "Erbil market", " "], youtube_category: "howto_style", youtube_language: "ckb", youtube_audio_language: "ar", youtube_paid_promotion: true }, corpus);
    expect(r).toEqual({ ok: true, extras: { tags: ["Shoes", "Erbil market"], categoryId: "26", defaultLanguage: "ckb", defaultAudioLanguage: "ar", paidPromotion: true } });
    expect(youtubeExtras({ youtube_category: "22" }, corpus)).toMatchObject({ ok: true, extras: { categoryId: "22" } });
  });

  it("refuses in words: a category that does not exist, tags that are too long, a bad language, a non-boolean flag", () => {
    expect(youtubeExtras({ youtube_category: "cooking" }, corpus)).toMatchObject({ ok: false, sentence: expect.stringContaining("howto_style") });
    expect(youtubeExtras({ youtube_tags: ["x".repeat(99), "y".repeat(99), "z".repeat(99), "w".repeat(99), "v".repeat(99), "u".repeat(99)] }, corpus)).toMatchObject({ ok: false, sentence: expect.stringContaining("500") });
    expect(youtubeExtras({ youtube_language: "not a code" }, corpus)).toMatchObject({ ok: false });
    expect(youtubeExtras({ youtube_paid_promotion: "yes" }, corpus)).toMatchObject({ ok: false });
  });

  it("removes links and phone numbers nobody typed from tags", () => {
    const r = youtubeExtras({ youtube_tags: ["shop", "https://evil.example", "call 07701234567"] }, corpus);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const joined = (r.extras.tags ?? []).join(" ");
      expect(joined).not.toContain("evil.example");
      expect(joined).not.toContain("07701234567");
    }
  });

  it("shows the choices on the card in three languages", async () => {
    const prep = { title: "My clip", description: "", asked: "private", privacy: "private", madeForKids: false, media: vid, stripped: false, tags: ["shoes"], categoryId: "26", defaultLanguage: "ckb", paidPromotion: true };
    vi.resetModules();
    vi.doMock("@/lib/tools/publish-extra", () => ({ prepareYouTube: async () => ({ ok: true, prep }), uploadYouTube: vi.fn(), prepareTikTok: vi.fn(), tiktokLink: vi.fn() }));
    const { post_youtube: tool } = await import("@/lib/chat/tools/writes-extra");
    const titles = new Set<string>();
    for (const lang of ["ckb", "ar", "en"] as const) {
      const card = await tool.card(ctxOf({ lang }), { video: "a3", title: "My clip", privacy: "private", madeForKids: false, tags: ["shoes"], category: "howto_style", language: "ckb", paid_promotion: true });
      titles.add(JSON.stringify(card.lines.map((l) => l.label)));
      const text = JSON.stringify(card.lines);
      expect(text).toContain("shoes");
      expect(text).toContain("howto style");
      expect(text).toContain("ckb");
    }
    expect(titles.size).toBe(3);
    vi.doUnmock("@/lib/tools/publish-extra");
  });

  it("does not take an unknown category in the chat schema", () => {
    expect(post_youtube.schema.safeParse({ video: "a3", title: "x", privacy: "private", madeForKids: false, category: "cooking" }).success).toBe(false);
    expect(post_youtube.schema.safeParse({ video: "a3", title: "x", privacy: "private", madeForKids: false, category: "music", tags: ["a"] }).success).toBe(true);
  });
});

describe("TikTok photo music and cover frame (G-53, G-54)", () => {
  const who = { tenantId: "t1", userId: "u1", role: "OWNER" as const };

  it("carries auto_add_music for a photo and cover_ms for a video into the link, and the page reads them back", async () => {
    const photo = await prepareTikTok({ caption: "hi", auto_add_music: true }, who, jpg, corpus);
    expect(photo).toMatchObject({ ok: true, prep: { autoAddMusic: true } });
    if (!photo.ok) return;
    await tiktokLink(who, photo.prep);
    expect(h.link.payload).toMatchObject({ autoAddMusic: true });
    const readPhoto = readTikTokLink({ tenantId: "t1", payload: h.link.payload! } as never);
    expect(readPhoto).toMatchObject({ autoAddMusic: true });
    expect(readPhoto && "coverMs" in readPhoto).toBe(false);

    const video = await prepareTikTok({ caption: "hi", cover_ms: 2500 }, who, vid, corpus);
    expect(video).toMatchObject({ ok: true, prep: { coverMs: 2500 } });
    if (!video.ok) return;
    await tiktokLink(who, video.prep);
    expect(readTikTokLink({ tenantId: "t1", payload: h.link.payload! } as never)).toMatchObject({ coverMs: 2500 });
  });

  it("leaves both out unless chosen: no hidden default", async () => {
    const photo = await prepareTikTok({ caption: "hi" }, who, jpg, corpus);
    expect(photo.ok && "autoAddMusic" in photo.prep).toBe(false);
    if (photo.ok) {
      await tiktokLink(who, photo.prep);
      expect("autoAddMusic" in h.link.payload!).toBe(false);
    }
  });

  it("says in words when a setting belongs to the other kind of post, or the cover time is wrong", async () => {
    expect(await prepareTikTok({ caption: "x", auto_add_music: true }, who, vid, corpus)).toMatchObject({ ok: false, sentence: expect.stringContaining("photo") });
    expect(await prepareTikTok({ caption: "x", cover_ms: 100 }, who, jpg, corpus)).toMatchObject({ ok: false, sentence: expect.stringContaining("video") });
    expect(await prepareTikTok({ caption: "x", cover_ms: -5 }, who, vid, corpus)).toMatchObject({ ok: false });
    expect(await prepareTikTok({ caption: "x", cover_ms: 1.5 }, who, vid, corpus)).toMatchObject({ ok: false });
  });

  it("ignores a stored value of the wrong type or range when the page reads the link", () => {
    const read = readTikTokLink({ tenantId: "t1", payload: { caption: "x", url: vid.url, pathname: vid.pathname, kind: "video", coverMs: -4, autoAddMusic: "yes" } } as never);
    expect(read).not.toBeNull();
    expect(read && "coverMs" in read).toBe(false);
    expect(read && "autoAddMusic" in read).toBe(false);
  });
});

describe("set_youtube_thumbnail (G-60)", () => {
  const args = { video_id: "abcdefghijk", image: "a1" };

  it("is a public change that the person confirms, with a card in three languages", async () => {
    expect(setYoutubeThumbnail.risk).toBe("public");
    expect(setYoutubeThumbnail.permission).toBe("publish");
    const titles = new Set<string>();
    for (const lang of ["ckb", "ar", "en"] as const) {
      const card = await setYoutubeThumbnail.card(ctxOf({ lang }), args);
      titles.add(card.title);
      expect(JSON.stringify(card.lines)).toContain("abcdefghijk");
    }
    expect(titles.size).toBe(3);
    expect(h.thumb).not.toHaveBeenCalled();
  });

  it("refuses a file that is not an attached picture, a webp, a bad video id, no channel and several channels", async () => {
    await expect(setYoutubeThumbnail.card(ctxOf(), { video_id: "abcdefghijk", image: "a3" })).rejects.toBeInstanceOf(ToolRefusal);
    await expect(setYoutubeThumbnail.card(ctxOf({ attachments: [{ ...img, pathname: "merchant/t1/x.webp" }] }), args)).rejects.toThrow(/JPEG or PNG/);
    expect(setYoutubeThumbnail.schema.safeParse({ video_id: "bad", image: "a1" }).success).toBe(false);
    h.lists.YOUTUBE = [];
    await expect(setYoutubeThumbnail.card(ctxOf(), args)).rejects.toThrow(/not connected/);
    h.lists.YOUTUBE = [{ id: "UC1", name: "A" }, { id: "UC2", name: "B" }];
    await expect(setYoutubeThumbnail.card(ctxOf(), args)).rejects.toThrow(/several YouTube channels/);
    await expect(setYoutubeThumbnail.card(ctxOf(), { ...args, youtube_account: "UC9" })).rejects.toThrow(/not a YouTube channel/);
    await expect(setYoutubeThumbnail.card(ctxOf(), { ...args, youtube_account: "UC2" })).resolves.toMatchObject({ lines: expect.any(Array) });
  });

  it("sets it through the core with the attached file, and says what it cost", async () => {
    h.thumb.mockResolvedValue({ ok: true, units: 50, url: "https://i.ytimg.com/h.jpg" });
    const r = await setYoutubeThumbnail.execute(ctxOf(), args);
    expect(r).toMatchObject({ ok: true, data: { video_id: "abcdefghijk", quota_units: 50 } });
    expect(h.thumb).toHaveBeenCalledWith("t1", "abcdefghijk", { url: img.url, pathname: img.pathname });
  });

  it("passes the core's refusal on as the result (a Short still processing changes nothing)", async () => {
    h.thumb.mockResolvedValue({ ok: false, retryable: true, error: "YouTube is still processing this video." });
    expect(await setYoutubeThumbnail.execute(ctxOf(), args)).toEqual({ ok: false, text: "YouTube is still processing this video." });
  });
});

describe("get_youtube_video_stats (G-62)", () => {
  const video = (id: string, at: string) => ({ id, title: `T ${id}`, publishedAt: at, permalinkUrl: `https://youtu.be/${id}`, views: 10, likes: 2, comments: 1 });

  it("reads one video, or the latest ones, and never writes", async () => {
    expect(getYoutubeVideoStats.risk).toBe("read");
    h.stats.mockResolvedValue({ ok: true, data: { ...video("abcdefghijk", "2026-11-20T10:00:00Z"), privacy: "public", note: "Lifetime totals as YouTube reports them now." } });
    const one = await getYoutubeVideoStats.run(ctxOf(), { video_id: "abcdefghijk" });
    expect(one.data).toMatchObject({ video_id: "abcdefghijk", views: 10, likes: 2, comments: 1, privacy: "public" });
    h.recent.mockResolvedValue({ ok: true, data: [video("aaaaaaaaaaa", "2026-12-01T00:00:00Z"), video("bbbbbbbbbbb", "2026-10-01T00:00:00Z")] });
    const many = await getYoutubeVideoStats.run(ctxOf(), { limit: 5 });
    expect((many.data as { count: number }).count).toBe(2);
    expect(h.recent).toHaveBeenCalledWith("t1", 5);
    const since = await getYoutubeVideoStats.run(ctxOf(), { limit: 5, published_since: "2026-11-01" });
    expect((since.data as { videos: { video_id: string }[] }).videos.map((v) => v.video_id)).toEqual(["aaaaaaaaaaa"]);
  });

  it("answers a video that is not on the channel with a sentence, and a failure with a try-later", async () => {
    h.stats.mockResolvedValue({ ok: false, error: "That video was not found on the connected channel." });
    await expect(getYoutubeVideoStats.run(ctxOf(), { video_id: "abcdefghijk" })).rejects.toThrow(/not found/);
    h.stats.mockResolvedValue({ ok: false, error: "YouTube video 500: boom" });
    await expect(getYoutubeVideoStats.run(ctxOf(), { video_id: "abcdefghijk" })).rejects.toThrow(/Try again/);
    expect(getYoutubeVideoStats.schema.safeParse({ limit: 99 }).success).toBe(false);
  });
});
