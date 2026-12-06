import { describe, expect, it } from "vitest";
import { cleanUsername, igOptionParams, sanitizeIgOptions } from "@/lib/publishers/instagram-options";

// G-34 to G-39: the optional settings of an Instagram post become container fields, and a setting that does not fit the kind of post is reported, not sent.

describe("cleanUsername", () => {
  it("drops the @ and lower-cases; refuses what cannot be a username", () => {
    expect(cleanUsername("@Shop.Erbil_1")).toBe("shop.erbil_1");
    expect(cleanUsername("two words")).toBeNull();
    expect(cleanUsername("")).toBeNull();
    expect(cleanUsername("a".repeat(31))).toBeNull();
    expect(cleanUsername(5)).toBeNull();
  });
});

describe("igOptionParams", () => {
  it("a Reel takes cover, collaborators, tags (username only), AI label, location, trial and audio name", () => {
    const r = igOptionParams(
      { coverUrl: "https://media.gituas.com/merchant/t1/c.jpg", collaborators: ["@Ali", "sara"], userTags: [{ username: "brand", x: 0.2, y: 0.3 }], aiGenerated: true, locationId: "1234567", trial: "MANUAL", audioName: "Shop theme" },
      "REEL",
    );
    expect(r.problems).toEqual([]);
    expect(r.ignored).toEqual([]);
    expect(r.params).toEqual({
      cover_url: "https://media.gituas.com/merchant/t1/c.jpg",
      collaborators: '["ali","sara"]',
      user_tags: '[{"username":"brand"}]',
      is_ai_generated: "true",
      location_id: "1234567",
      trial_params: '{"graduation_strategy":"MANUAL"}',
      audio_name: "Shop theme",
    });
  });

  it("the cover wins over the cover frame; a frame alone becomes thumb_offset", () => {
    expect(igOptionParams({ coverUrl: "https://x.test/a.jpg", thumbOffsetMs: 2000 }, "REEL").params).toEqual({ cover_url: "https://x.test/a.jpg" });
    expect(igOptionParams({ thumbOffsetMs: 2500.4 }, "REEL").params).toEqual({ thumb_offset: "2500" });
  });

  it("a photo takes alt text, tags with a position, collaborators, location; not the Reel-only settings", () => {
    const r = igOptionParams({ altText: " A red bag ", userTags: [{ username: "brand", x: 0.5, y: 0.5 }], collaborators: ["ali"], trial: "SS_PERFORMANCE", audioName: "x", coverUrl: "https://x.test/a.jpg" }, "IMAGE");
    expect(r.params).toEqual({ alt_text: "A red bag", user_tags: '[{"username":"brand","x":0.5,"y":0.5}]', collaborators: '["ali"]' });
    expect(r.ignored.join(" ")).toMatch(/cover/);
    expect(r.ignored.join(" ")).toMatch(/trial/);
    expect(r.ignored.join(" ")).toMatch(/audio/);
  });

  it("a tag on a photo without a position is a problem; on a Story it is fine", () => {
    expect(igOptionParams({ userTags: [{ username: "brand" }] }, "IMAGE").problems.join(" ")).toMatch(/needs a position/);
    expect(igOptionParams({ userTags: [{ username: "brand" }] }, "STORY").params.user_tags).toBe('[{"username":"brand"}]');
    expect(igOptionParams({ userTags: [{ username: "brand", x: 1.4, y: 0.2 }] }, "IMAGE").problems.join(" ")).toMatch(/between 0 and 1/);
  });

  it("a Story takes only tags: collaborators, alt text, location and the AI label are reported, not sent", () => {
    const r = igOptionParams({ collaborators: ["ali"], altText: "x", locationId: "123456", aiGenerated: true, userTags: [{ username: "brand" }] }, "STORY");
    expect(Object.keys(r.params)).toEqual(["user_tags"]);
    expect(r.ignored).toHaveLength(4);
  });

  it("refuses more than 3 collaborators, a bad username, a bad cover, a bad location and alt text over 1000 characters", () => {
    expect(igOptionParams({ collaborators: ["a", "b", "c", "d"] }, "IMAGE").problems.join(" ")).toMatch(/At most 3/);
    expect(igOptionParams({ collaborators: ["not valid!"] }, "IMAGE").problems.join(" ")).toMatch(/valid Instagram username/);
    expect(igOptionParams({ coverUrl: "http://x.test/a.jpg" }, "REEL").problems.join(" ")).toMatch(/https JPEG/);
    expect(igOptionParams({ coverUrl: "https://x.test/a.png" }, "REEL").problems.join(" ")).toMatch(/https JPEG/);
    expect(igOptionParams({ locationId: "Erbil" }, "IMAGE").problems.join(" ")).toMatch(/numeric id/);
    expect(igOptionParams({ altText: "x".repeat(1001) }, "IMAGE").problems.join(" ")).toMatch(/1000/);
  });

  it("nothing in, nothing out", () => {
    expect(igOptionParams(undefined, "IMAGE")).toEqual({ params: {}, ignored: [], problems: [] });
    expect(igOptionParams({ aiGenerated: false }, "REEL").params).toEqual({});
  });
});

describe("sanitizeIgOptions", () => {
  it("keeps only the known fields with the right types (the object may come from a browser)", () => {
    expect(sanitizeIgOptions({ aiGenerated: true, evil: "x", trial: "NOPE", collaborators: ["a", 5], userTags: [{ username: "u", x: 0.1, y: "no" }, "bad"], altText: "ok" })).toEqual({
      aiGenerated: true,
      collaborators: ["a"],
      userTags: [{ username: "u", x: 0.1 }],
      altText: "ok",
    });
    expect(sanitizeIgOptions(null)).toBeUndefined();
    expect(sanitizeIgOptions({ trial: "MANUAL" })).toEqual({ trial: "MANUAL" });
  });
});
