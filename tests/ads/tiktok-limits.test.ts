import { describe, expect, it } from "vitest";

import { checkBudget, maxDaily, startDailyUsd, HARD_MAX_DAILY } from "@/lib/ads/tiktok-limits";
import { schedule, termsHash, adgroupBody, campaignBody, adBody, type TikTokCampaignTerms } from "@/lib/ads/tiktok-terms";
import { classify, cleanMessage, reqId, buildGetUrl } from "@/lib/ads/tiktok-api";
import { adsManagerUrl, tiktokAdsCreateAllowed, tiktokAdsCreateTenants } from "@/lib/ads/tiktok-config";
import { termsLines } from "@/lib/ads/tiktok-create-view";

describe("tiktok money limits", () => {
  it("refuses below TikTok's 20 USD a day and above the maximum, and takes what is between", () => {
    expect(checkBudget({ currency: "USD", daily: 19.99, days: 7 }, {})).toMatchObject({ ok: false, error: "below_min", min: 20 });
    expect(checkBudget({ currency: "USD", daily: 51, days: 7 }, {})).toMatchObject({ ok: false, error: "above_max", max: 50 });
    expect(checkBudget({ currency: "USD", daily: 25, days: 7 }, {})).toEqual({ ok: true, dailyMinor: 2500, totalMinor: 17500, days: 7 });
    expect(checkBudget({ currency: "USD", daily: 100, days: 7 }, { TIKTOK_ADS_MAX_DAILY: "120" })).toMatchObject({ ok: true });
  });

  it("refuses 0 and 31 days, a non-number and any currency but USD", () => {
    expect(checkBudget({ currency: "USD", daily: 25, days: 0 }, {})).toMatchObject({ ok: false, error: "days" });
    expect(checkBudget({ currency: "USD", daily: 25, days: 31 }, {})).toMatchObject({ ok: false, error: "days" });
    expect(checkBudget({ currency: "USD", daily: Number.NaN, days: 3 }, {})).toMatchObject({ ok: false, error: "invalid" });
    expect(checkBudget({ currency: "IQD", daily: 50_000, days: 3 }, {})).toMatchObject({ ok: false, error: "currency" });
  });

  it("reads the maximum: default 50, bad values 50, never above the hard ceiling", () => {
    expect(maxDaily({})).toBe(50);
    expect(maxDaily({ TIKTOK_ADS_MAX_DAILY: "abc" })).toBe(50);
    expect(maxDaily({ TIKTOK_ADS_MAX_DAILY: "-5" })).toBe(50);
    expect(maxDaily({ TIKTOK_ADS_MAX_DAILY: "999999" })).toBe(HARD_MAX_DAILY);
  });

  it("starts the form from the plan's dinar budget, clamped into [min, max]", () => {
    expect(startDailyUsd(35_000, {})).toBe(27);
    expect(startDailyUsd(1_000, {})).toBe(20);
    expect(startDailyUsd(400_000, {})).toBe(50);
    expect(startDailyUsd(26_200, { TIKTOK_ADS_IQD_PER_USD: "1000" })).toBe(26);
  });
});

describe("tiktok gate", () => {
  const app = { TIKTOK_ADS_APP_ID: "a", TIKTOK_ADS_SECRET: "s" };
  it("is on for everyone with TIKTOK_ADS_CREATE=1, else only for the listed workspaces, never without the app", () => {
    expect(tiktokAdsCreateAllowed("t1", { ...app })).toBe(false);
    expect(tiktokAdsCreateAllowed("t1", { ...app, TIKTOK_ADS_CREATE: "1" })).toBe(true);
    expect(tiktokAdsCreateAllowed("t1", { ...app, TIKTOK_ADS_CREATE_TENANTS: " t0 , t1 " })).toBe(true);
    expect(tiktokAdsCreateAllowed("t2", { ...app, TIKTOK_ADS_CREATE_TENANTS: "t0,t1" })).toBe(false);
    expect(tiktokAdsCreateAllowed("t1", { TIKTOK_ADS_CREATE: "1" })).toBe(false);
    expect(tiktokAdsCreateTenants({ TIKTOK_ADS_CREATE_TENANTS: "a,,b" })).toEqual(["a", "b"]);
  });

  it("links Ads Manager to the ad account only for a numeric id", () => {
    expect(adsManagerUrl("7001")).toBe("https://ads.tiktok.com/i18n/dashboard?aadvid=7001");
    expect(adsManagerUrl("x&y")).toBe("https://ads.tiktok.com/i18n/dashboard");
  });
});

describe("tiktok api helpers", () => {
  it("classifies return codes into plain kinds", () => {
    expect(classify(40100, "Too many requests")).toBe("rate");
    expect(classify(40105, "access token is invalid")).toBe("token");
    expect(classify(40001, "No permission")).toBe("permission");
    expect(classify(50000, "System error")).toBe("server");
    expect(classify(40002, "Budget must be greater than 20")).toBe("budget");
    expect(classify(40002, "tiktok_item_id is invalid")).toBe("identity");
    expect(classify(40002, "location_ids invalid")).toBe("targeting");
    expect(classify(40002, "something")).toBe("other");
  });

  it("never keeps a token in a message", () => {
    expect(cleanMessage("bad token SECRET123 here", "SECRET123")).toBe("bad token *** here");
    expect(cleanMessage(`x ${"a".repeat(50)} y`)).toBe("x *** y");
    expect(cleanMessage("z".repeat(900)).length).toBeLessThanOrEqual(500);
  });

  it("makes a stable 16-digit request id per row and step", () => {
    expect(reqId("row1", "campaign")).toMatch(/^[1-9]\d{15}$/);
    expect(reqId("row1", "campaign")).toBe(reqId("row1", "campaign"));
    expect(reqId("row1", "adgroup")).not.toBe(reqId("row1", "campaign"));
  });

  it("JSON-encodes arrays in a GET query", () => {
    const u = new URL(buildGetUrl("advertiser/info/", { advertiser_ids: ["1"], fields: ["currency"], skip: undefined }));
    expect(u.pathname).toBe("/open_api/v1.3/advertiser/info/");
    expect(u.searchParams.get("advertiser_ids")).toBe('["1"]');
    expect(u.searchParams.has("skip")).toBe(false);
  });
});

const terms = (over: Partial<TikTokCampaignTerms> = {}): TikTokCampaignTerms => ({
  advertiserId: "7001",
  advertiserName: "Shop Ads",
  currency: "USD",
  timezone: "Asia/Baghdad",
  briefKey: "TT:pub1",
  objective: "VIDEO_VIEWS",
  objectiveLabel: "Video views",
  dailyMinor: 2500,
  days: 7,
  totalMinor: 17500,
  ...schedule(Date.UTC(2026, 11, 4, 10, 0, 0), 7),
  places: [{ label: "Erbil", id: "1001" }],
  droppedPlaces: [],
  ages: ["18-24"],
  ageGroups: ["AGE_18_24"],
  gender: "All",
  genderApi: "GENDER_UNLIMITED",
  interests: [],
  droppedInterests: [],
  identity: { type: "TT_USER", id: "id1", name: "myshop" },
  itemId: "7300000000000000001",
  via: "linked",
  post: { caption: "New bag", cover: null },
  shopName: "Shop",
  planDailyIqd: 35_000,
  ...over,
});

describe("tiktok terms", () => {
  it("starts at the next Baghdad midnight at least an hour away, in UTC", () => {
    expect(schedule(Date.UTC(2026, 11, 4, 10, 0, 0), 7)).toEqual({ startUtc: "2026-12-04 21:00:00", endUtc: "2026-12-11 21:00:00", startDay: "2026-12-05", endDay: "2026-12-11" });
    // 23:30 Baghdad: the next midnight is only 30 minutes away, so the one after.
    expect(schedule(Date.UTC(2026, 11, 4, 20, 30, 0), 1).startUtc).toBe("2026-12-05 21:00:00");
    // Midnight to midnight in the ad account's zone, so the window touches exactly `days` of its calendar days.
    expect(schedule(Date.UTC(2026, 11, 4, 10, 0, 0), 7, "UTC")).toEqual({ startUtc: "2026-12-05 00:00:00", endUtc: "2026-12-12 00:00:00", startDay: "2026-12-05", endDay: "2026-12-11" });
    expect(schedule(Date.UTC(2026, 2, 5, 12, 0, 0), 10, "America/New_York")).toMatchObject({ startUtc: "2026-03-06 05:00:00", endUtc: "2026-03-16 04:00:00" });
    expect(schedule(Date.UTC(2026, 11, 4, 10, 0, 0), 7, "Not/AZone").startUtc).toBe("2026-12-04 21:00:00");
  });

  it("shows dropped places in the reader's language, and names the ad account's zone when it is not Baghdad time", () => {
    const ckb = termsLines(terms({ droppedPlaces: ["Halabja"], droppedInterests: ["Music"] }), "ckb");
    expect(ckb.find((l) => l.value.includes("Music"))?.value).toBe("هەڵەبجە (Halabja)، Music");
    expect(termsLines(terms(), "en").find((l) => l.value.includes("Baghdad time"))).toBeTruthy();
    const dubai = terms({ zone: "Asia/Dubai", timezone: "Asia/Dubai", ...schedule(Date.UTC(2026, 11, 4, 10, 0, 0), 7, "Asia/Dubai") });
    expect(termsLines(dubai, "en").find((l) => l.value.includes("ad account time: Asia/Dubai"))).toBeTruthy();
  });

  it("hashes the money, dates, audience, account and post, not the cover or caption", () => {
    const h = termsHash(terms());
    expect(termsHash(terms({ post: { caption: "other", cover: "https://x/y.jpg" } }))).toBe(h);
    expect(termsHash(terms({ dailyMinor: 2600 }))).not.toBe(h);
    expect(termsHash(terms({ places: [{ label: "Duhok", id: "1002" }] }))).not.toBe(h);
    expect(termsHash(terms({ itemId: "7300000000000000002" }))).not.toBe(h);
  });

  it("builds every create body paused, with a lifetime budget equal to the confirmed total", () => {
    const t = terms();
    expect(campaignBody(t, "1")).toMatchObject({ operation_status: "DISABLE", budget_mode: "BUDGET_MODE_INFINITE", objective_type: "VIDEO_VIEWS", request_id: "1" });
    expect(adgroupBody(t, "c1", "2")).toMatchObject({ operation_status: "DISABLE", budget_mode: "BUDGET_MODE_TOTAL", budget: 175, schedule_start_time: "2026-12-04 21:00:00", optimization_goal: "ENGAGED_VIEW", location_ids: ["1001"] });
    const ad = adBody(t, "g1") as { creatives: Record<string, unknown>[] };
    expect(ad.creatives[0]).toMatchObject({ operation_status: "DISABLE", identity_type: "TT_USER", tiktok_item_id: "7300000000000000001" });
    expect(ad.creatives[0]).not.toHaveProperty("ad_text");
    expect(adgroupBody(terms({ objective: "ENGAGEMENT" }), "c1", "2")).toMatchObject({ identity_type: "TT_USER", identity_id: "id1", optimization_goal: "FOLLOWERS" });
  });
});
