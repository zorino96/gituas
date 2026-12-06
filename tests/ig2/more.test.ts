import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cred = vi.hoisted(() => ({ value: { token: "IG_TOKEN", igUserId: "IG_USER" } as { token: string; igUserId: string } | null }));
vi.mock("@/lib/publishers/instagram", () => ({ V: "https://graph.test/v1", getIgCred: vi.fn(async () => cred.value) }));

import { checkBio, commentOnMedia, fetchOnlineFollowers, fetchProfile, fetchStoryInsights, fetchTags, onlineHoursFrom, replyToMention, setCommentsEnabled, storyMetricsFrom } from "@/lib/publishers/instagram-more";

// G-40 to G-45: the Graph calls are mocked; what is tested is the request each one makes and what it makes of the answer.

const json = (body: unknown, ok = true, status = ok ? 200 : 400) => ({ ok, status, json: async () => body });
let calls: { url: string; method: string; body: URLSearchParams }[];
let answer: (path: string, query: URLSearchParams) => unknown;

beforeEach(() => {
  cred.value = { token: "IG_TOKEN", igUserId: "IG_USER" };
  calls = [];
  answer = () => json({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      calls.push({ url, method: init?.method ?? "GET", body: new URLSearchParams(typeof init?.body === "string" ? init.body : "") });
      return answer(u.pathname.replace("/v1/", ""), u.searchParams);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("first comment and comments on or off", () => {
  it("posts a comment under the media and returns its id", async () => {
    answer = () => json({ id: "c9" });
    const r = await commentOnMedia("t1", "m1", "#shop 15,000 IQD");
    expect(r).toEqual({ ok: true, data: { id: "c9" } });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toContain("/m1/comments");
    expect(calls[0].body.get("message")).toBe("#shop 15,000 IQD");
    expect(calls[0].body.get("access_token")).toBe("IG_TOKEN");
  });

  it("keeps Meta's error code and never the token", async () => {
    answer = () => json({ error: { code: 100, message: "bad" } }, false);
    const r = await commentOnMedia("t1", "m1", "x");
    expect(r.ok).toBe(false);
    expect(r.code).toBe(100);
    expect(r.error).not.toContain("IG_TOKEN");
  });

  it("switches comments off and on with comment_enabled", async () => {
    answer = () => json({ success: true });
    expect((await setCommentsEnabled("t1", "m1", false)).ok).toBe(true);
    expect(calls[0].body.get("comment_enabled")).toBe("false");
    await setCommentsEnabled("t1", "m1", true);
    expect(calls[1].body.get("comment_enabled")).toBe("true");
  });

  it("says plainly when Instagram is not connected", async () => {
    cred.value = null;
    const r = await commentOnMedia("t1", "m1", "x");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not connected/);
    expect(calls).toHaveLength(0);
  });
});

describe("tags and mentions", () => {
  it("lists the tagged posts, leaving out what Instagram did not send", async () => {
    answer = () => json({ data: [{ id: "p1", username: "buyer", caption: "love it", media_type: "IMAGE", permalink: "https://instagram.com/p/1", like_count: 0 }] });
    const r = await fetchTags("t1", 5);
    expect(calls[0].url).toContain("/IG_USER/tags");
    expect(calls[0].url).toContain("limit=5");
    expect(r.data).toEqual([{ id: "p1", username: "buyer", caption: "love it", mediaType: "IMAGE", permalink: "https://instagram.com/p/1", timestamp: undefined, likeCount: 0, commentsCount: undefined }]);
  });

  it("replies to a mention with media_id or comment_id, never both", async () => {
    answer = () => json({ id: "r1" });
    expect((await replyToMention("t1", { mediaId: "p1" }, "Thanks!")).ok).toBe(true);
    expect(calls[0].url).toContain("/IG_USER/mentions");
    expect(calls[0].body.get("media_id")).toBe("p1");
    expect(calls[0].body.has("comment_id")).toBe(false);
    await replyToMention("t1", { commentId: "c1" }, "Thanks!");
    expect(calls[1].body.get("comment_id")).toBe("c1");
    const both = await replyToMention("t1", { mediaId: "p1", commentId: "c1" }, "x");
    expect(both.ok).toBe(false);
    expect(calls).toHaveLength(2);
  });
});

describe("story insights", () => {
  it("reads each live story's numbers; a story under 5 (error 10) is 'low', not zero", async () => {
    answer = (path) => {
      if (path.endsWith("IG_USER/stories")) return json({ data: [{ id: "s1", media_type: "IMAGE" }, { id: "s2", media_type: "VIDEO" }] });
      if (path.endsWith("s1/insights")) return json({ data: [{ name: "reach", values: [{ value: 40 }] }, { name: "replies", values: [{ value: 0 }] }, { name: "navigation", total_value: { value: { tap_forward: 3, tap_exit: 2 } } }] });
      return json({ error: { code: 10, message: "not enough" } }, false);
    };
    const r = await fetchStoryInsights("t1");
    expect(r.data?.[0]).toMatchObject({ id: "s1", status: "ok", metrics: { reach: 40, replies: 0, navigation: 5 } });
    expect(r.data?.[1]).toMatchObject({ id: "s2", status: "low", metrics: {} });
  });

  it("falls back to the short metric list, then to unavailable", async () => {
    let n = 0;
    answer = (path) => {
      if (path.endsWith("IG_USER/stories")) return json({ data: [{ id: "s1" }, { id: "s2" }] });
      if (path.endsWith("s1/insights")) return n++ === 0 ? json({ error: { code: 100 } }, false) : json({ data: [{ name: "reach", values: [{ value: 7 }] }] });
      return json({ error: { code: 100 } }, false);
    };
    const r = await fetchStoryInsights("t1");
    expect(r.data?.[0]).toMatchObject({ status: "ok", metrics: { reach: 7 } });
    expect(r.data?.[1]).toMatchObject({ status: "unavailable" });
    const asked = calls.filter((c) => c.url.includes("s1/insights")).map((c) => new URL(c.url).searchParams.get("metric"));
    expect(asked[0]).toContain("total_interactions");
    expect(asked[1]).toBe("reach,replies,views");
  });

  it("storyMetricsFrom skips metrics without a number", () => {
    expect(storyMetricsFrom({ data: [{ name: "reach", values: [] }, { name: "views", values: [{ value: 12 }] }] })).toEqual({ views: 12 });
  });
});

describe("best time", () => {
  const day = (f: (h: number) => number) => ({ value: Object.fromEntries(Array.from({ length: 24 }, (_, h) => [String(h), f(h)])) });
  it("averages the days and names the three best hours", () => {
    const r = onlineHoursFrom({ data: [{ values: [day((h) => (h === 20 ? 100 : h === 21 ? 90 : h === 19 ? 80 : 10)), day((h) => (h === 20 ? 120 : h === 21 ? 70 : h === 19 ? 60 : 10))] }] });
    expect(r?.best).toEqual([20, 21, 19]);
    expect(r?.perHour[20]).toBe(110);
    expect(r?.days).toBe(2);
  });
  it("is null when Instagram sends no hours, and the call says it is not available", async () => {
    expect(onlineHoursFrom({ data: [] })).toBeNull();
    answer = () => json({ error: { code: 100, message: "metric not supported" } }, false);
    const r = await fetchOnlineFollowers("t1");
    expect(r.ok).toBe(false);
    expect(calls[0].url).toContain("metric=online_followers");
  });
});

describe("profile and the bio check", () => {
  it("reads the profile fields from /me", async () => {
    answer = () => json({ username: "shop", biography: "Order: 0750 123 4567", website: "https://shop.example", followers_count: 1200, media_count: 80 });
    const r = await fetchProfile("t1");
    expect(calls[0].url).toContain("/me?");
    expect(r.data).toMatchObject({ username: "shop", followers: 1200, posts: 80, website: "https://shop.example" });
  });
  it("a phone number (any digit script) or a link means a buyer can order", () => {
    expect(checkBio({ biography: "Order 0750 123 4567" })).toMatchObject({ hasPhone: true, missing: ["website"] });
    expect(checkBio({ biography: "پەیوەندی ٠٧٥٠١٢٣٤٥٦٧" }).hasPhone).toBe(true);
    expect(checkBio({ biography: "wa.me/9647501234567" }).hasLink).toBe(true);
    expect(checkBio({ biography: "Best bags in Erbil", website: "https://x.test" })).toMatchObject({ hasLink: true, missing: [] });
  });
  it("warns when there is neither a number nor a link", () => {
    expect(checkBio({ biography: "Best bags in Erbil 2024" }).missing).toEqual(["phone_or_order_link", "website"]);
  });
});
