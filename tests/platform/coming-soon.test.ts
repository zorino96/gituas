import { describe, expect, it } from "vitest";

import { activeSoon, isSoon, SOON_IDS, SOON_SWITCH, SOON_TEXT, soonEntry, soonNote, soonRule, soonSentence, sandboxTenants } from "@/lib/platform/coming-soon";

const LANGS = ["ckb", "ar", "en"] as const;
const ARABIC_SCRIPT = /[\u0600-\u06FF]/;

describe("coming soon: statuses are computed from env and scopes", () => {
  it("lists everything that is waiting on an empty environment, except the TikTok sandbox one", () => {
    expect(activeSoon({})).toEqual(["facebook_insights", "youtube_public", "tiktok_ads_create", "meta_ads", "tiktok_schedule", "whatsapp_broadcast"]);
  });

  it("Facebook Page statistics end with INSIGHTS_FOR_ALL=1 or when a connected Page holds read_insights", () => {
    expect(isSoon("facebook_insights", {})).toBe(true);
    expect(isSoon("facebook_insights", { INSIGHTS_FOR_ALL: "1" })).toBe(false);
    expect(isSoon("facebook_insights", {}, { facebookReadInsights: true })).toBe(false);
    expect(isSoon("facebook_insights", { INSIGHTS_FOR_ALL: "0" })).toBe(true);
  });

  it("public YouTube uploads end with YOUTUBE_PUBLIC=1", () => {
    expect(isSoon("youtube_public", {})).toBe(true);
    expect(isSoon("youtube_public", { YOUTUBE_PUBLIC: "1" })).toBe(false);
  });

  it("creating TikTok ads, Meta paid ads and TikTok scheduling each end with their own switch", () => {
    for (const [id, key] of [["tiktok_ads_create", "TIKTOK_ADS_CREATE"], ["meta_ads", "META_ADS_ADVANCED"], ["tiktok_schedule", "TIKTOK_SCHEDULING"]] as const) {
      expect(SOON_SWITCH[id]).toBe(key);
      expect(isSoon(id, {}), id).toBe(true);
      expect(isSoon(id, { TIKTOK_ADS_APP_ID: "app", TIKTOK_ADS_SECRET: "sec", [key]: "1" }), id).toBe(false);
      expect(isSoon(id, { [key]: "" }), id).toBe(true);
    }
  });

  it("a new TikTok connection is coming soon only while TIKTOK_SANDBOX=1, and not for a listed workspace", () => {
    expect(isSoon("tiktok_connect", {})).toBe(false);
    expect(isSoon("tiktok_connect", { TIKTOK_SANDBOX: "1" })).toBe(true);
    expect(isSoon("tiktok_connect", { TIKTOK_SANDBOX: "1" }, { tiktokSandboxAllowed: true })).toBe(false);
    expect(sandboxTenants({ TIKTOK_SANDBOX_TENANTS: " a, b ,," })).toEqual(["a", "b"]);
  });

  it("everything approved: nothing is listed, the rule is empty and no note is written", () => {
    const all = { INSIGHTS_FOR_ALL: "1", YOUTUBE_PUBLIC: "1", TIKTOK_ADS_APP_ID: "app", TIKTOK_ADS_SECRET: "sec", TIKTOK_ADS_CREATE: "1", META_ADS_ADVANCED: "1", TIKTOK_SCHEDULING: "1", WHATSAPP_BROADCAST: "1" };
    expect(activeSoon(all)).toEqual([]);
    expect(soonRule(all)).toBe("");
    expect(soonNote("tiktok_schedule", "en", all)).toBe("");
  });
});

describe("coming soon: the words", () => {
  it("has every capability in Sorani, Arabic and English with all three parts filled", () => {
    expect(Object.keys(SOON_TEXT).sort()).toEqual([...SOON_IDS].sort());
    for (const id of SOON_IDS) {
      for (const lang of LANGS) {
        const t = SOON_TEXT[id][lang];
        for (const part of ["name", "soon", "now"] as const) expect(t[part].trim().length, `${id} ${lang} ${part}`).toBeGreaterThan(10);
      }
    }
  });

  it("says coming soon in each language, never 'not supported'", () => {
    for (const id of SOON_IDS) {
      expect(SOON_TEXT[id].en.soon, id).toMatch(/coming soon/i);
      expect(SOON_TEXT[id].ar.soon, id).toContain("قريباً");
      expect(SOON_TEXT[id].ckb.soon, id).toContain("بەم زووانە");
      for (const lang of LANGS) expect(soonSentence(id, lang), `${id} ${lang}`).not.toMatch(/not supported|unsupported|غير مدعوم|پشتگیری ناکرێت/i);
    }
  });

  it("keeps English free of Arabic script and the other two in Arabic script", () => {
    for (const id of SOON_IDS) {
      for (const k of ["name", "soon", "now"] as const) {
        expect(SOON_TEXT[id].en[k]).not.toMatch(ARABIC_SCRIPT);
        expect(SOON_TEXT[id].ar[k]).toMatch(ARABIC_SCRIPT);
        expect(SOON_TEXT[id].ckb[k]).toMatch(ARABIC_SCRIPT);
      }
    }
  });

  it("the sentence is '<capability> is coming soon to Gituas. <what works now>'", () => {
    expect(soonSentence("tiktok_schedule", "en")).toBe(`${SOON_TEXT.tiktok_schedule.en.soon} ${SOON_TEXT.tiktok_schedule.en.now}`);
    expect(soonSentence("facebook_insights", "en")).toMatch(/^Facebook Page statistics are coming soon to Gituas\. For now /);
    expect(soonEntry("youtube_public", "ar")).toMatchObject({ id: "youtube_public", status: "coming_soon", name: SOON_TEXT.youtube_public.ar.name });
  });

  it("the shared rule names what is waiting and tells the AI to say coming soon", () => {
    const rule = soonRule({});
    expect(rule).toMatch(/coming soon/i);
    expect(rule).toContain("Facebook Page statistics");
    expect(rule).toContain("get_coming_soon");
    expect(rule).not.toContain("Connecting a new TikTok account");
    expect(soonRule({ TIKTOK_SANDBOX: "1" })).toContain("Connecting a new TikTok account");
    expect(soonRule({ INSIGHTS_FOR_ALL: "1" })).not.toContain("Facebook Page statistics");
  });
});
