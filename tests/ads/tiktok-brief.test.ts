import { describe, expect, it } from "vitest";

import { fromMinor, minorExponent, toMinor } from "@/lib/ads/minor";
import { BUDGET_USD, DAYS, DEFAULT_IQD_PER_USD, parseTikTokPostUrl, planReasons, validateBrief } from "@/lib/ads/tiktok-brief";
import { AGE_BANDS, GENDERS, INTERESTS, LOCATIONS, OBJECTIVES, labelsOf } from "@/lib/ads/tiktok-catalogue";
import { tiktokAdsConfigured } from "@/lib/ads/tiktok-config";
import { briefRows } from "@/lib/ads/tiktok-view";

describe("parseTikTokPostUrl", () => {
  it("reads the long link and drops tracking parameters", () => {
    expect(parseTikTokPostUrl("https://www.tiktok.com/@shop.erbil/video/7345678901234567890?is_from_webapp=1&sender_device=pc")).toEqual({
      ok: true,
      url: "https://www.tiktok.com/@shop.erbil/video/7345678901234567890",
      handle: "shop.erbil",
      videoId: "7345678901234567890",
    });
  });

  it("reads a photo post and a link without www", () => {
    const a = parseTikTokPostUrl("https://tiktok.com/@a_b/photo/123");
    expect(a).toMatchObject({ ok: true, handle: "a_b", videoId: "123", url: "https://www.tiktok.com/@a_b/video/123" });
  });

  it("accepts the short share links and keeps only the post part", () => {
    expect(parseTikTokPostUrl("https://vm.tiktok.com/ZMabc123/?foo=1")).toEqual({ ok: true, url: "https://vm.tiktok.com/ZMabc123/", handle: null, videoId: null });
    expect(parseTikTokPostUrl("https://vt.tiktok.com/ZSxyz/")).toMatchObject({ ok: true });
    expect(parseTikTokPostUrl("https://www.tiktok.com/t/ZTabc/")).toMatchObject({ ok: true });
  });

  it("refuses an empty value and anything that is not a TikTok post", () => {
    expect(parseTikTokPostUrl("   ")).toEqual({ ok: false, error: "empty" });
    for (const bad of [
      "https://www.tiktok.com/@someone",
      "https://example.com/@a/video/1",
      "https://tiktok.com.evil.test/@a/video/1",
      "https://www.tiktok.com/@a/video/abc",
      "javascript:alert(1)",
      "hello",
    ]) {
      expect(parseTikTokPostUrl(bad), bad).toEqual({ ok: false, error: "invalid" });
    }
  });
});

describe("validateBrief keeps every choice inside the catalogue", () => {
  const good = {
    objective: "community interaction",
    locations: ["iraq", "Erbil", "Atlantis", "Iraq"],
    ageBands: ["18-24", "99+", "25-34"],
    gender: "female",
    interests: ["Music", "Rocket science", "photography"],
    dailyUsd: 40,
    days: 5,
    adText: "  جانتای نوێ، گەیاندن بۆ هەموو شوێنێک  ",
    hashtags: ["jantay_nwe", "#هەولێر"],
    reasons: ["a", "b"],
  };

  it("spells values the catalogue's way, drops what it does not have and says what fell out", () => {
    const v = validateBrief(good);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.brief.objective).toBe("Community interaction");
    expect(v.brief.locations).toEqual(["Iraq"]);
    expect(v.brief.ageBands).toEqual(["18-24", "25-34"]);
    expect(v.brief.gender).toBe("Female");
    expect(v.brief.interests).toEqual(["Music", "Photography"]);
    expect(v.dropped).toEqual(["location: Erbil", "location: Atlantis", "age: 99+", "interest: Rocket science"]);
    expect(v.brief.hashtags).toEqual(["#jantay_nwe", "#هەولێر"]);
    expect(v.brief.adText).toBe("جانتای نوێ، گەیاندن بۆ هەموو شوێنێک");
  });

  it("returns only values that exist in the catalogue, whatever the model wrote", () => {
    const v = validateBrief({ ...good, objective: "Conversions", gender: "Other", locations: ["Narnia"], ageBands: ["1-2"], interests: ["Crypto"] });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(labelsOf(OBJECTIVES)).toContain(v.brief.objective);
    expect(labelsOf(GENDERS)).toContain(v.brief.gender);
    // Nothing usable named: the whole country (a catalogue entry), every age band, no interests.
    expect(v.brief.locations).toEqual([LOCATIONS[0].label]);
    expect(v.brief.ageBands).toEqual(labelsOf(AGE_BANDS));
    expect(v.brief.interests).toEqual([]);
    for (const x of v.brief.interests) expect(labelsOf(INTERESTS)).toContain(x);
  });

  it("keeps the budget and days inside sane bounds, in dollars and still in minor units of IQD", () => {
    const v = validateBrief({ ...good, dailyUsd: 1, days: 400 });
    expect(v.ok && v.brief.dailyUsd).toBe(BUDGET_USD.min);
    expect(v.ok && v.brief.dailyMinor).toBe(BUDGET_USD.min * DEFAULT_IQD_PER_USD);
    expect(v.ok && v.brief.days).toBe(DAYS.max);
    expect(v.ok && v.brief.totalMinor).toBe(BUDGET_USD.min * DEFAULT_IQD_PER_USD * DAYS.max);
    const w = validateBrief({ ...good, dailyUsd: 9_999_999, days: "x" });
    expect(w.ok && w.brief.dailyUsd).toBe(BUDGET_USD.max);
    expect(w.ok && w.brief.dailyMinor).toBe(65_500);
    expect(w.ok && w.brief.days).toBe(7);
    expect(w.ok && w.brief.currency).toBe("IQD");
  });

  it("refuses a reply without an ad text or that is not an object", () => {
    expect(validateBrief({ ...good, adText: "  " })).toEqual({ ok: false });
    expect(validateBrief(null)).toEqual({ ok: false });
    expect(validateBrief("hi")).toEqual({ ok: false });
  });
});

describe("minor units", () => {
  it("a dinar has no subunit, a dollar has cents", () => {
    expect(minorExponent("IQD")).toBe(0);
    expect(toMinor(10_000, "IQD")).toBe(10_000);
    expect(toMinor(12.34, "usd")).toBe(1234);
    expect(fromMinor(1234, "USD")).toBe(12.34);
    expect(fromMinor(35_000, "IQD")).toBe(35_000);
  });
});

describe("briefRows", () => {
  it("shows the catalogue label in the person's language with TikTok's own after it", () => {
    const v = validateBrief({ objective: "Reach", locations: ["Erbil"], ageBands: ["18-24"], gender: "All", interests: [], dailyUsd: 30, days: 3, adText: "x", hashtags: [] });
    if (!v.ok) throw new Error("brief");
    const ckb = briefRows(v.brief, "ckb");
    expect(ckb.find((r) => r.value.includes("Iraq"))?.value).toBe("عێراق (Iraq)");
    // A plan saved while Gituas still offered cities reads as what TikTok can really target.
    expect(briefRows({ ...v.brief, locations: ["Erbil", "Sulaymaniyah"] }, "en").find((r) => r.label === "Places")?.value).toBe("Iraq");
    expect(ckb.length).toBe(7);
    const en = briefRows(v.brief, "en");
    expect(en[0].value).toBe("Reach");
    expect(en.find((r) => r.label === "Budget")?.value).toBe("$30 a day for 3 days, $90 in all");
    expect(JSON.stringify(ckb)).toContain("٣٠ $");
    expect(JSON.stringify([ckb, en])).not.toMatch(/IQD|د\.ع/);
  });

  it("shows a plan saved before dailyUsd (dinar only) in dollars too", () => {
    const v = validateBrief({ objective: "Reach", locations: ["Erbil"], ageBands: ["18-24"], gender: "All", interests: [], days: 3, adText: "x", hashtags: [] });
    if (!v.ok) throw new Error("brief");
    const old = { ...v.brief, dailyMinor: 40_000, totalMinor: 120_000 };
    delete old.dailyUsd;
    expect(briefRows(old, "en").find((r) => r.label === "Budget")?.value).toBe("$31 a day for 3 days, $93 in all");
  });
});

describe("planReasons", () => {
  it("leaves out the dinar sentences of a plan saved before dailyUsd, and keeps a new plan's reasons as they are", () => {
    const reasons = ["Video views fit.", "A 50000 IQD daily budget is modest.", "ڕۆژانە 40,000 دینار بەسە.", "ميزانية 40,000 دينار تكفي.", "40,000 د.ع"];
    expect(planReasons({ reasons })).toEqual(["Video views fit."]);
    expect(planReasons({ dailyUsd: 30, reasons })).toEqual(reasons);
  });
});

describe("TikTok Ads is hidden until both app values are set", () => {
  it("needs the app id and the secret", () => {
    expect(tiktokAdsConfigured({})).toBe(false);
    expect(tiktokAdsConfigured({ TIKTOK_ADS_APP_ID: "123" })).toBe(false);
    expect(tiktokAdsConfigured({ TIKTOK_ADS_SECRET: "s" })).toBe(false);
    expect(tiktokAdsConfigured({ TIKTOK_ADS_APP_ID: "  ", TIKTOK_ADS_SECRET: "s" })).toBe(false);
    expect(tiktokAdsConfigured({ TIKTOK_ADS_APP_ID: "123", TIKTOK_ADS_SECRET: "s" })).toBe(true);
  });
});
