import { describe, expect, it } from "vitest";

import { LOCATIONS, OBJECTIVES, GENDERS, labelsOf } from "@/lib/ads/tiktok-catalogue";
import { shownName, tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";

const keys = (o: unknown, prefix = ""): string[] =>
  o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`])) : [];
const strings = (o: unknown): string[] =>
  typeof o === "string" ? [o] : typeof o === "function" ? [String((o as (...a: never[]) => string)(...([1, 2, 3] as never[])))] : o && typeof o === "object" ? Object.values(o).flatMap(strings) : [];

describe("tiktok ads words", () => {
  it("has the same keys in Sorani, Arabic and English", () => {
    const ckb = keys(tiktokAdsWords("ckb")).sort();
    expect(keys(tiktokAdsWords("ar")).sort()).toEqual(ckb);
    expect(keys(tiktokAdsWords("en")).sort()).toEqual(ckb);
  });

  it("names every catalogue objective, location and gender in each language", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const n = tiktokAdsWords(lang).names;
      for (const o of labelsOf(OBJECTIVES)) expect(n.objective[o], `${lang} ${o}`).toBeTruthy();
      for (const l of labelsOf(LOCATIONS)) expect(n.location[l], `${lang} ${l}`).toBeTruthy();
      for (const g of labelsOf(GENDERS)) expect(n.gender[g], `${lang} ${g}`).toBeTruthy();
    }
  });

  it("keeps English free of Arabic script and the other languages free of empty strings", () => {
    for (const s of strings(tiktokAdsWords("en"))) expect(s).not.toMatch(/[؀-ۿ]/);
    for (const lang of ["ckb", "ar", "en"] as const) for (const s of strings(tiktokAdsWords(lang))) expect(s.trim().length).toBeGreaterThan(0);
  });

  it("shows a catalogue label in the person's language and TikTok's own after it", () => {
    const n = tiktokAdsWords("ar").names.location;
    expect(shownName(n, "Erbil", "ar")).toBe("أربيل (Erbil)");
    expect(shownName(n, "Erbil", "en")).toBe("Erbil");
    expect(shownName(n, "Unknown", "ar")).toBe("Unknown");
  });
});
