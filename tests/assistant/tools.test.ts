import { describe, expect, it } from "vitest";

import { parseProposal, proposalLines, TOOL_NAMES, type FieldLabels } from "@/lib/assistant/tools";

const ids = new Set(["a1", "a2"]);

const labels: FieldLabels = {
  idea: "Idea", shape: "Shape", square: "Square", portrait: "Tall", targets: "Where", caption: "Caption", media: "Media", references: "Refs",
  product: "Product", shop: "Shop", name: "Name", description: "Description", price: "Price", inStock: "In stock", number: "Number", photos: "Photos", opts: { likeComments: "Like comments", expiryDays: "Days" }, when: "When", mode: "Mode", perDay: "Per day", hour: "Hour", on: "On", yes: "Yes", no: "No",
  modeOff: "Off", modeDraft: "Prepare", modePublish: "Post", attached: (n) => `${n} file(s)`, noMedia: "Text only",
  surface: "Type", surfaceFeed: "Post", surfaceStory: "Story (24 hours, no caption)",
};

describe("parseProposal", () => {
  it("accepts each listed tool with fitting arguments and fills the defaults", () => {
    expect(parseProposal({ tool: "make_picture", args: { idea: "a bag on marble" } }, ids)).toEqual({
      tool: "make_picture",
      args: { idea: "a bag on marble", shape: "square", references: [] },
    });
    expect(parseProposal({ tool: "post_now", args: { caption: "hello", targets: ["FB"], media: "a1" } }, ids)?.tool).toBe("post_now");
    expect(parseProposal({ tool: "schedule_post", args: { caption: "x", targets: ["FB", "IG"], when: "2026-10-20T19:30" } }, ids)?.tool).toBe("schedule_post");
    expect(parseProposal({ tool: "set_auto_replies", args: { on: true } }, ids)).toEqual({ tool: "set_auto_replies", args: { on: true } });
    expect(parseProposal({ tool: "set_autopilot", args: { mode: "DRAFT", perDay: 2 } }, ids)?.args).toEqual({ mode: "DRAFT", perDay: 2 });
    expect(parseProposal({ tool: "set_daily_video", args: { mode: "PUBLISH", hour: 19 } }, ids)?.args).toEqual({ mode: "PUBLISH", hour: 19 });
  });

  it("has no tool for money, plans, accounts, keys or files, and refuses a name that is not on the list", () => {
    for (const bad of ["set_plan", "pay_invoice", "buy_max", "connect_account", "disconnect_account", "read_env", "delete_post", "read_file", "run_sql"]) {
      expect(parseProposal({ tool: bad, args: {} }, ids)).toBeNull();
    }
    expect(TOOL_NAMES.some((n) => /plan|pay|billing|key|token|secret|env|account|delete/i.test(n))).toBe(false);
  });

  it("refuses arguments that do not fit, and file ids that were not attached", () => {
    expect(parseProposal({ tool: "post_now", args: { caption: "x", targets: [] } }, ids)).toBeNull();
    expect(parseProposal({ tool: "post_now", args: { caption: "x", targets: ["TT"] } }, ids)).toBeNull();
    expect(parseProposal({ tool: "set_autopilot", args: { mode: "ALWAYS" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "set_autopilot", args: { mode: "DRAFT", perDay: 50 } }, ids)).toBeNull();
    expect(parseProposal({ tool: "set_daily_video", args: { mode: "DRAFT", hour: 31 } }, ids)).toBeNull();
    expect(parseProposal({ tool: "schedule_post", args: { caption: "x", targets: ["FB"], when: "tomorrow" } }, ids)).toBeNull();
    // A file nobody attached, and an address instead of an id.
    expect(parseProposal({ tool: "post_now", args: { caption: "x", targets: ["FB"], media: "a9" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "post_now", args: { caption: "x", targets: ["FB"], media: "https://evil.example/x.jpg" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "make_picture", args: { idea: "ok idea", references: ["a1", "a7"] } }, ids)).toBeNull();
    expect(parseProposal(null, ids)).toBeNull();
    expect(parseProposal({ tool: 5, args: {} }, ids)).toBeNull();
  });

  it("accepts the shop options, a product and the WhatsApp number, and refuses empty or wrong ones", () => {
    expect(parseProposal({ tool: "set_shop_options", args: { likeComments: true, expiryDays: 14 } }, ids)?.args).toEqual({ likeComments: true, expiryDays: 14 });
    expect(parseProposal({ tool: "set_shop_options", args: {} }, ids)).toBeNull();
    expect(parseProposal({ tool: "set_shop_options", args: { expiryDays: 9999 } }, ids)).toBeNull();
    expect(parseProposal({ tool: "add_product", args: { name: "Ring", price: "25000", photos: ["a1"] } }, ids)?.args).toMatchObject({ name: "Ring", price: "25000", inStock: true, photos: ["a1"] });
    expect(parseProposal({ tool: "add_product", args: { name: "Ring", price: "free!" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "add_product", args: { name: "Ring", price: "5", photos: ["a5"] } }, ids)).toBeNull();
    expect(parseProposal({ tool: "archive_product", args: { product: "Ring" } }, ids)?.tool).toBe("archive_product");
    expect(parseProposal({ tool: "set_whatsapp_number", args: { number: "07701234567" } }, ids)?.tool).toBe("set_whatsapp_number");
    expect(parseProposal({ tool: "set_whatsapp_number", args: { number: "drop table" } }, ids)).toBeNull();
  });

  it("takes the video's language and kind from the three languages and the two kinds, and nothing else", () => {
    expect(parseProposal({ tool: "make_video", args: { idea: "a short ad" } }, ids)?.args).toEqual({ idea: "a short ad" });
    for (const language of ["ckb", "ar", "en"]) {
      expect(parseProposal({ tool: "make_video", args: { idea: "a mystery story", language, kind: "story" } }, ids)?.args).toEqual({ idea: "a mystery story", language, kind: "story" });
      expect(parseProposal({ tool: "set_daily_video", args: { mode: "OFF", language } }, ids)?.args).toEqual({ mode: "OFF", language });
    }
    expect(parseProposal({ tool: "make_video", args: { idea: "a short ad", language: "fr" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "make_video", args: { idea: "a short ad", language: "kurdish" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "make_video", args: { idea: "a short ad", kind: "documentary" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "set_daily_video", args: { mode: "DRAFT", language: "fr" } }, ids)).toBeNull();
    // The language is a video's own: the other tools drop it like any other key they do not have.
    expect(parseProposal({ tool: "set_autopilot", args: { mode: "DRAFT", language: "en" } }, ids)?.args).toEqual({ mode: "DRAFT" });
  });

  it("lets the daily video change its language or its hour alone (no mode: it stays on or off as it was), but not nothing at all", () => {
    expect(parseProposal({ tool: "set_daily_video", args: { language: "en" } }, ids)?.args).toEqual({ language: "en" });
    expect(parseProposal({ tool: "set_daily_video", args: { hour: 8 } }, ids)?.args).toEqual({ hour: 8 });
    expect(parseProposal({ tool: "set_daily_video", args: {} }, ids)).toBeNull();
    expect(parseProposal({ tool: "set_daily_video", args: { url: "https://evil.example" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "set_daily_video", args: { mode: "ALWAYS" } }, ids)).toBeNull();
  });

  it("lets a story's idea run to 1200 characters and cuts nothing here (an ad's idea is cut to 300 further down)", () => {
    expect(parseProposal({ tool: "make_video", args: { idea: "x".repeat(1200), kind: "story" } }, ids)).not.toBeNull();
    expect(parseProposal({ tool: "make_video", args: { idea: "x".repeat(1201), kind: "story" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "make_video", args: { idea: "xy" } }, ids)).toBeNull();
  });

  it("drops keys the tool does not have", () => {
    const p = parseProposal({ tool: "set_auto_replies", args: { on: false, url: "https://evil.example", planId: "MAX" } }, ids);
    expect(p?.args).toEqual({ on: false });
  });
});

describe("proposalLines", () => {
  it("shows the exact values the action will run with", () => {
    const post = parseProposal({ tool: "schedule_post", args: { caption: "Big sale", targets: ["FB", "IG"], media: "a1", when: "2026-10-20T19:30" } }, ids)!;
    const lines = proposalLines(post, labels, { files: { a1: "bag.jpg" }, shop: "My shop" });
    expect(lines).toContainEqual({ label: "Where", value: "Facebook + Instagram" });
    expect(lines).toContainEqual({ label: "Shop", value: "My shop" });
    expect(lines).toContainEqual({ label: "Caption", value: "Big sale" });
    expect(lines).toContainEqual({ label: "Media", value: "bag.jpg" });
    expect(lines).toContainEqual({ label: "When", value: "2026-10-20 19:30" });
    const off = proposalLines(parseProposal({ tool: "set_autopilot", args: { mode: "OFF" } }, ids)!, labels);
    expect(off).toEqual([{ label: "Mode", value: "Off" }]);
    expect(proposalLines(parseProposal({ tool: "post_now", args: { caption: "x", targets: ["FB"] } }, ids)!, labels)).toContainEqual({ label: "Media", value: "Text only" });
  });
});

describe("a story post (surface STORY)", () => {
  it("takes surface FEED or STORY on both post tools, left out means a normal post, and anything else is refused", () => {
    const base = { caption: "", targets: ["FB", "IG"], media: "a1" };
    expect(parseProposal({ tool: "post_now", args: { ...base, surface: "STORY" } }, ids)?.args).toMatchObject({ surface: "STORY" });
    expect(parseProposal({ tool: "schedule_post", args: { ...base, surface: "STORY", when: "2026-10-20T19:30" } }, ids)?.args).toMatchObject({ surface: "STORY" });
    expect(parseProposal({ tool: "post_now", args: { ...base, surface: "FEED" } }, ids)?.args).toMatchObject({ surface: "FEED" });
    expect(parseProposal({ tool: "post_now", args: base }, ids)?.args).not.toHaveProperty("surface");
    expect(parseProposal({ tool: "post_now", args: { ...base, surface: "story" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "post_now", args: { ...base, surface: "REEL" } }, ids)).toBeNull();
    // A story is Facebook and Instagram only: the schema can never carry TikTok or YouTube.
    expect(parseProposal({ tool: "post_now", args: { ...base, targets: ["TT"], surface: "STORY" } }, ids)).toBeNull();
  });

  it("the card says Story, shows no caption and no product, and still shows where, the file and the time", () => {
    const p = parseProposal({ tool: "schedule_post", args: { caption: "ignored words", targets: ["IG"], media: "a1", product: "ring", surface: "STORY", when: "2026-10-20T19:30" } }, ids)!;
    const lines = proposalLines(p, labels, { files: { a1: "bag.jpg" }, shop: "My shop" });
    expect(lines).toContainEqual({ label: "Type", value: "Story (24 hours, no caption)" });
    expect(lines).toContainEqual({ label: "Where", value: "Instagram" });
    expect(lines).toContainEqual({ label: "Media", value: "bag.jpg" });
    expect(lines).toContainEqual({ label: "When", value: "2026-10-20 19:30" });
    expect(lines.map((l) => l.label)).not.toContain("Caption");
    expect(lines.map((l) => l.label)).not.toContain("Product");
  });

  it("a normal post's card has no type row (it is byte-identical to before)", () => {
    const lines = proposalLines(parseProposal({ tool: "post_now", args: { caption: "x", targets: ["FB"], media: "a1" } }, ids)!, labels);
    expect(lines.map((l) => l.label)).not.toContain("Type");
    expect(lines).toContainEqual({ label: "Caption", value: "x" });
  });

  it("tells the model what a story is and that TikTok, YouTube and WhatsApp have none", async () => {
    const { TOOL_HELP } = await import("@/lib/assistant/tools");
    expect(TOOL_HELP).toContain('surface?: "FEED"|"STORY"');
    expect(TOOL_HELP).toMatch(/not a story video/);
    expect(TOOL_HELP).toMatch(/TikTok, YouTube or WhatsApp story/);
  });
});

describe("a carousel post (medias)", () => {
  const base = { caption: "New arrivals", targets: ["FB", "IG"] };
  const ids3 = new Set(["a1", "a2", "a3"]);

  it("takes 2 to 10 attached ids on both post tools, in order, and nothing else", () => {
    expect(parseProposal({ tool: "post_now", args: { ...base, medias: ["a2", "a1"] } }, ids)?.args).toMatchObject({ medias: ["a2", "a1"] });
    expect(parseProposal({ tool: "schedule_post", args: { ...base, medias: ["a1", "a2"], when: "2026-10-20T19:30" } }, ids)?.args).toMatchObject({ medias: ["a1", "a2"] });
    // One file is a normal post (media), more than ten is not a carousel.
    expect(parseProposal({ tool: "post_now", args: { ...base, medias: ["a1"] } }, ids)).toBeNull();
    const eleven = Array.from({ length: 11 }, (_, i) => `a${i + 1}`);
    expect(parseProposal({ tool: "post_now", args: { ...base, medias: eleven } }, new Set(eleven))).toBeNull();
    const ten = eleven.slice(0, 10);
    expect(parseProposal({ tool: "post_now", args: { ...base, medias: ten } }, new Set(ten))).not.toBeNull();
    expect(parseProposal({ tool: "post_now", args: { ...base, medias: ["a1", "nope"] } }, ids)).toBeNull();
    expect(parseProposal({ tool: "post_now", args: { ...base, medias: ["a1", "a9"] } }, ids3)).toBeNull();
  });

  it("an id that was not attached is refused, like a single media id", () => {
    expect(parseProposal({ tool: "post_now", args: { ...base, medias: ["a1", "a3"] } }, ids)).toBeNull();
  });

  it("the card says Carousel and lists every file in order", () => {
    const p = parseProposal({ tool: "post_now", args: { caption: "x", targets: ["IG"], medias: ["a2", "a1"] } }, ids)!;
    const lines = proposalLines(p, { ...labels, surfaceCarousel: "Carousel" }, { files: { a1: "bag.jpg", a2: "ring.jpg" }, shop: "My shop" });
    expect(lines).toContainEqual({ label: "Type", value: "Carousel" });
    expect(lines).toContainEqual({ label: "Media", value: "ring.jpg, bag.jpg" });
    expect(lines).toContainEqual({ label: "Caption", value: "x" });
  });

  it("a single-file post's card is as it was (no type row)", () => {
    const lines = proposalLines(parseProposal({ tool: "post_now", args: { caption: "x", targets: ["FB"], media: "a1" } }, ids)!, { ...labels, surfaceCarousel: "Carousel" });
    expect(lines.map((l) => l.label)).not.toContain("Type");
  });

  it("tells the model how a carousel works and that a story takes one file", async () => {
    const { TOOL_HELP, CAROUSEL_POST_ARGS } = await import("@/lib/assistant/tools");
    expect(TOOL_HELP).toContain('medias?: ["a1","a2"]');
    expect(CAROUSEL_POST_ARGS).toMatch(/2 to 10/);
    expect(CAROUSEL_POST_ARGS).toMatch(/Facebook takes pictures only/);
    expect(CAROUSEL_POST_ARGS).toMatch(/a Story takes exactly one file/);
  });
});

describe("make_video's photo switch", () => {
  it("is a true or false, kept as given, and left out when the model did not give it", () => {
    expect(parseProposal({ tool: "make_video", args: { idea: "Hinterkaifeck murders 1922", kind: "story", photos: false } }, ids)?.args).toEqual({ idea: "Hinterkaifeck murders 1922", kind: "story", photos: false });
    expect(parseProposal({ tool: "make_video", args: { idea: "Hinterkaifeck murders 1922", photos: true } }, ids)?.args).toEqual({ idea: "Hinterkaifeck murders 1922", photos: true });
    expect(parseProposal({ tool: "make_video", args: { idea: "Hinterkaifeck murders 1922" } }, ids)?.args).toEqual({ idea: "Hinterkaifeck murders 1922" });
    expect(parseProposal({ tool: "make_video", args: { idea: "Hinterkaifeck murders 1922", photos: "no" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "make_video", args: { idea: "Hinterkaifeck murders 1922", photos: ["a1"] } }, ids)).toBeNull();
  });

  it("is not mistaken for a product's photos, which are still attached files that must exist", () => {
    expect(parseProposal({ tool: "add_product", args: { name: "Ring", price: "5000", photos: ["a1"] } }, ids)?.args.photos).toEqual(["a1"]);
    expect(parseProposal({ tool: "add_product", args: { name: "Ring", price: "5000", photos: ["a9"] } }, ids)).toBeNull();
  });
});

describe("make_video's shape (format)", () => {
  const idea = "one of the historical mystery stories, crime";
  const shapeLabels: FieldLabels = { ...labels, format: "Shape of the video", formatVertical: "Vertical 9:16 (Reels)", formatWide: "Wide 16:9 (YouTube)", storyPhotos: "Photos", storyPhotosFrom: "Wikimedia Commons", kind: "Kind", kindStory: "Story", kindAd: "Ad" };

  it("is 'vertical' or 'wide', kept as given and left out when the model did not give it; anything else is no proposal", () => {
    expect(parseProposal({ tool: "make_video", args: { idea, kind: "story", format: "wide" } }, ids)?.args).toEqual({ idea, kind: "story", format: "wide" });
    expect(parseProposal({ tool: "make_video", args: { idea, kind: "story", format: "vertical" } }, ids)?.args).toEqual({ idea, kind: "story", format: "vertical" });
    expect(parseProposal({ tool: "make_video", args: { idea, kind: "story" } }, ids)?.args).toEqual({ idea, kind: "story" });
    for (const bad of ["16:9", "square", "landscape", true, 169, null, ["wide"]]) {
      expect(parseProposal({ tool: "make_video", args: { idea, format: bad } }, ids), String(bad)).toBeNull();
    }
  });

  it("is not mistaken for the picture's shape or for a file", () => {
    expect(parseProposal({ tool: "make_picture", args: { idea: "a ring", shape: "wide" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "make_video", args: { idea, format: "wide" } }, new Set())).not.toBeNull();
  });

  it("shows on a story's card, and only there: wide when asked or resolved, else vertical; an ad has no line", () => {
    const story = (args: Record<string, unknown>, video?: { lang: string; kind: string; format?: string }) =>
      proposalLines(parseProposal({ tool: "make_video", args: { idea, kind: "story", ...args } }, ids)!, shapeLabels, video ? { video } : {});
    expect(story({ format: "wide" })).toContainEqual({ label: "Shape of the video", value: "Wide 16:9 (YouTube)" });
    expect(story({})).toContainEqual({ label: "Shape of the video", value: "Vertical 9:16 (Reels)" });
    // What the caller resolved wins.
    expect(story({ format: "wide" }, { lang: "en", kind: "story", format: "vertical" })).toContainEqual({ label: "Shape of the video", value: "Vertical 9:16 (Reels)" });
    expect(story({}, { lang: "en", kind: "story", format: "wide" })).toContainEqual({ label: "Shape of the video", value: "Wide 16:9 (YouTube)" });
    // Photographs: the name the person's language writes.
    expect(story({})).toContainEqual({ label: "Photos", value: "Wikimedia Commons" });
    const ad = proposalLines(parseProposal({ tool: "make_video", args: { idea: "a short ad", kind: "ad" } }, ids)!, shapeLabels, { video: { lang: "en", kind: "ad", format: "wide" } });
    expect(ad.some((l) => l.label === "Shape of the video")).toBe(false);
    // A screen with no label for it (an older caller) shows no such line.
    expect(proposalLines(parseProposal({ tool: "make_video", args: { idea, kind: "story", format: "wide" } }, ids)!, labels, {}).some((l) => l.value.includes("16:9"))).toBe(false);
  });
});

describe("make_video's review switch", () => {
  it("is a true or false, kept as given, and left out when the model did not give it; a word or a number is no proposal", () => {
    const idea = "one of the historical mystery stories, crime";
    expect(parseProposal({ tool: "make_video", args: { idea, kind: "story", review: true } }, ids)?.args).toEqual({ idea, kind: "story", review: true });
    expect(parseProposal({ tool: "make_video", args: { idea, kind: "story", review: false } }, ids)?.args).toEqual({ idea, kind: "story", review: false });
    expect(parseProposal({ tool: "make_video", args: { idea, kind: "story" } }, ids)?.args).toEqual({ idea, kind: "story" });
    for (const bad of ["true", "yes", "on", 1, null, ["a1"]]) {
      expect(parseProposal({ tool: "make_video", args: { idea, review: bad } }, ids), String(bad)).toBeNull();
    }
  });

  it("is not mistaken for a file, and a story's review line appears on the card only when it is on", () => {
    const named: FieldLabels = { ...labels, language: "Video language", kind: "Kind", kindAd: "Ad", kindStory: "Story", storyPhotos: "Photos", storyNoPhotos: "No photographs", review: "Improve the idea first" };
    const lines = (args: Record<string, unknown>) => proposalLines(parseProposal({ tool: "make_video", args }, ids)!, named, { video: { lang: "en", kind: "story" } });
    expect(lines({ idea: "Hinterkaifeck murders 1922", review: true })).toContainEqual({ label: "Improve the idea first", value: labels.yes });
    expect(lines({ idea: "Hinterkaifeck murders 1922", review: false }).some((l) => l.label === "Improve the idea first")).toBe(false);
    expect(lines({ idea: "Hinterkaifeck murders 1922" }).some((l) => l.label === "Improve the idea first")).toBe(false);
    // The photographs line says plainly when they are off.
    expect(lines({ idea: "Hinterkaifeck murders 1922", photos: false })).toContainEqual({ label: "Photos", value: "No photographs" });
    expect(lines({ idea: "Hinterkaifeck murders 1922" })).toContainEqual({ label: "Photos", value: "Wikimedia Commons" });
    // A fiction has no photographs line; an ad has neither line.
    expect(lines({ idea: "a fictional lighthouse mystery" }).some((l) => l.label === "Photos")).toBe(false);
    const ad = proposalLines(parseProposal({ tool: "make_video", args: { idea: "a short ad", kind: "ad", review: true } }, ids)!, named, { video: { lang: "en", kind: "ad" } });
    expect(ad.some((l) => l.label === "Photos" || l.label === "Improve the idea first")).toBe(false);
  });
});

describe("the video's language and kind on the card", () => {
  const named: FieldLabels = { ...labels, language: "Video language", kind: "Kind", kindAd: "Ad", kindStory: "Story", languages: { ckb: "Sorani Kurdish", ar: "Arabic", en: "English" } };

  it("shows the rows only when the argument is given, so a card without them is what it always was", () => {
    const plain = parseProposal({ tool: "make_video", args: { idea: "a short ad" } }, ids)!;
    expect(proposalLines(plain, named, { shop: "My shop" })).toEqual([
      { label: "Idea", value: "a short ad" },
      { label: "Shop", value: "My shop" },
    ]);
    const story = parseProposal({ tool: "make_video", args: { idea: "a mystery story", language: "en", kind: "story" } }, ids)!;
    expect(proposalLines(story, named, { shop: "My shop" })).toEqual([
      { label: "Idea", value: "a mystery story" },
      { label: "Video language", value: "English" },
      { label: "Kind", value: "Story" },
      { label: "Shop", value: "My shop" },
    ]);
    const daily = parseProposal({ tool: "set_daily_video", args: { mode: "OFF", language: "ar" } }, ids)!;
    expect(proposalLines(daily, named)).toEqual([
      { label: "Mode", value: "Off" },
      { label: "Video language", value: "Arabic" },
    ]);
    // A change of the language alone shows no mode line: nothing is switched, so the card must not say "Publish" or "Off".
    const languageOnly = parseProposal({ tool: "set_daily_video", args: { language: "en" } }, ids)!;
    expect(proposalLines(languageOnly, named)).toEqual([{ label: "Video language", value: "English" }]);
  });

  it("shows the language the video will really use when the caller resolved it, even though the model left it out; a story shows no product", () => {
    const plain = parseProposal({ tool: "make_video", args: { idea: "a short ad", product: "Silver ring" } }, ids)!;
    expect(proposalLines(plain, named, { shop: "My shop", video: { lang: "en", kind: "ad" } })).toEqual([
      { label: "Idea", value: "a short ad" },
      { label: "Product", value: "Silver ring" },
      { label: "Video language", value: "English" },
      { label: "Shop", value: "My shop" },
    ]);
    const story = parseProposal({ tool: "make_video", args: { idea: "a mystery story", product: "Silver ring" } }, ids)!;
    expect(proposalLines(story, named, { video: { lang: "ckb", kind: "story" } })).toEqual([
      { label: "Idea", value: "a mystery story" },
      { label: "Video language", value: "Sorani Kurdish" },
      { label: "Kind", value: "Story" },
    ]);
    // The resolved language wins over the one the model wrote (the caller already applied the rule: the model's word, else the saved one).
    const asked = parseProposal({ tool: "make_video", args: { idea: "a short ad", language: "ar" } }, ids)!;
    expect(proposalLines(asked, named, { video: { lang: "ar", kind: "ad" } })).toContainEqual({ label: "Video language", value: "Arabic" });
  });

  it("falls back to the code when a screen has no names for the languages", () => {
    const story = parseProposal({ tool: "make_video", args: { idea: "a mystery story", language: "ar", kind: "ad" } }, ids)!;
    expect(proposalLines(story, labels)).toEqual([{ label: "Idea", value: "a mystery story" }]);
    expect(proposalLines(story, { ...labels, language: "Video language" })).toContainEqual({ label: "Video language", value: "ar" });
  });
});

describe("a news desk's tools", () => {
  it("are offered to a desk only, and the shop's only to a shop", () => {
    expect(parseProposal({ tool: "design_section_frame", args: { section: "sports" } }, ids, "news")).toEqual({
      tool: "design_section_frame",
      args: { section: "sports", note: "" },
    });
    expect(parseProposal({ tool: "design_section_frame", args: { section: "sports" } }, ids, "shop")).toBeNull();
    expect(parseProposal({ tool: "design_section_frame", args: { section: "sports" } }, ids)).toBeNull();
    expect(parseProposal({ tool: "make_picture", args: { idea: "a ring on marble" } }, ids, "news")).toBeNull();
    expect(parseProposal({ tool: "post_now", args: { caption: "x", targets: ["FB"] } }, ids, "news")).toBeNull();
  });

  it("know the sections of the news and the places of a headline, nothing else", () => {
    for (const section of ["breaking", "politics", "economy", "sports", "culture", "other"]) {
      expect(parseProposal({ tool: "remove_section_frame", args: { section } }, ids, "news")).not.toBeNull();
    }
    expect(parseProposal({ tool: "remove_section_frame", args: { section: "weather" } }, ids, "news")).toBeNull();
    expect(parseProposal({ tool: "remove_section_frame", args: { section: "../x" } }, ids, "news")).toBeNull();
    expect(parseProposal({ tool: "set_frame_text", args: { section: "sports", position: "left" } }, ids, "news")).toBeNull();
    expect(parseProposal({ tool: "set_frame_text", args: { section: "sports", position: "top" } }, ids, "news")).not.toBeNull();
  });

  it("take a reference only from the attached files", () => {
    expect(parseProposal({ tool: "design_section_frame", args: { section: "sports", reference: "a2" } }, ids, "news")?.args.reference).toBe("a2");
    expect(parseProposal({ tool: "design_section_frame", args: { section: "sports", reference: "a9" } }, ids, "news")).toBeNull();
    expect(parseProposal({ tool: "design_section_frame", args: { section: "sports", reference: "https://evil.example/x.png" } }, ids, "news")).toBeNull();
  });

  it("keep the desk's own words short, and show them on the card", () => {
    expect(parseProposal({ tool: "set_design_prompt", args: { text: "x".repeat(1300) } }, ids, "news")).toBeNull();
    const p = parseProposal({ tool: "set_design_prompt", args: { text: "deep blue" } }, ids, "news")!;
    expect(proposalLines(p, { ...labels, designPrompt: "Your words" })).toEqual([{ label: "Your words", value: "deep blue" }]);
    const f = parseProposal({ tool: "design_section_frame", args: { section: "breaking", note: "red", reference: "a1", position: "top" } }, ids, "news")!;
    expect(proposalLines(f, { ...labels, section: "Section", breaking: "Breaking", reference: "Reference", note: "Note", position: "Place", top: "Top" }, { files: { a1: "ref.png" } })).toEqual([
      { label: "Section", value: "Breaking" },
      { label: "Reference", value: "ref.png" },
      { label: "Note", value: "red" },
      { label: "Place", value: "Top" },
    ]);
  });
});
