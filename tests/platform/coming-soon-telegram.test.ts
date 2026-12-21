import { describe, expect, it } from "vitest";

import { activeSoon, soonRule, soonSentence, SOON_IDS, type SoonId } from "@/lib/platform/coming-soon";

const BASE: SoonId[] = ["facebook_insights", "youtube_public", "tiktok_ads_create", "meta_ads", "tiktok_schedule", "whatsapp_broadcast"];
const TELEGRAM: SoonId[] = ["telegram_post_stats", "telegram_stories", "telegram_broadcast", "telegram_comments", "telegram_business"];

describe("coming soon: Telegram entries are per workspace", () => {
  it("are appended at the end of the list", () => {
    expect(SOON_IDS.slice(-5)).toEqual(TELEGRAM);
  });

  it("without facts nothing Telegram is listed, and the list is unchanged", () => {
    expect(activeSoon({})).toEqual(BASE);
    expect(activeSoon({}, { telegram: false })).toEqual(BASE);
    expect(activeSoon({ TELEGRAM_ENABLED: "1" })).toEqual(BASE);
  });

  it("with Telegram on for the workspace, the five entries are added", () => {
    expect(activeSoon({}, { telegram: true })).toEqual([...BASE, ...TELEGRAM]);
  });

  it("TELEGRAM_BUSINESS=1 ends only the Business entry", () => {
    expect(activeSoon({ TELEGRAM_BUSINESS: "1" }, { telegram: true })).toEqual([...BASE, "telegram_post_stats", "telegram_stories", "telegram_broadcast", "telegram_comments"]);
    expect(activeSoon({ TELEGRAM_BUSINESS: "0" }, { telegram: true })).toContain("telegram_business");
  });

  it("the shared server rule never names Telegram, with or without the flag", () => {
    expect(soonRule({})).not.toMatch(/Telegram/);
    expect(soonRule({ TELEGRAM_ENABLED: "1" })).not.toMatch(/Telegram/);
  });

  it("every Telegram entry has its words in Sorani, Arabic and English, and says coming soon", () => {
    for (const id of TELEGRAM) {
      expect(soonSentence(id, "en"), id).toMatch(/coming soon/i);
      expect(soonSentence(id, "ar"), id).toContain("قريباً");
      expect(soonSentence(id, "ckb"), id).toContain("بەم زووانە");
      for (const lang of ["en", "ar", "ckb"] as const) {
        expect(soonSentence(id, lang), `${id} ${lang}`).not.toMatch(/not supported|unsupported|غير مدعوم|پشتگیری ناکرێت/i);
      }
    }
  });
});
