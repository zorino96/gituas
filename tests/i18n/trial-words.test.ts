import { describe, expect, it } from "vitest";

import type { Lang } from "@/lib/i18n";
import { TRIAL_WORDS } from "@/lib/i18n/trial-words";

const LANGS: Lang[] = ["ckb", "ar", "en"];

describe("the Free trial words", () => {
  it("exist in every language, with the same keys and no empty text", () => {
    const keys = Object.keys(TRIAL_WORDS.en).sort();
    for (const lang of LANGS) {
      expect(Object.keys(TRIAL_WORDS[lang]).sort(), lang).toEqual(keys);
      for (const k of keys) {
        const v = (TRIAL_WORDS[lang] as unknown as Record<string, unknown>)[k];
        const text = typeof v === "function" ? (v as (...a: string[]) => string)("1", "15", "2", "300") : String(v);
        expect(text.trim().length, `${lang}.${k}`).toBeGreaterThan(5);
      }
    }
  });

  it("the progress line carries all four numbers in every language", () => {
    for (const lang of LANGS) {
      const text = TRIAL_WORDS[lang].progress("12", "15", "80", "300");
      for (const n of ["12", "15", "80", "300"]) expect(text, lang).toContain(n);
    }
  });

  it("says what still works (and not the old starter credit)", () => {
    expect(TRIAL_WORDS.en.usedBody).toMatch(/Posting, orders and your fixed replies still work/);
    for (const lang of LANGS) expect(TRIAL_WORDS[lang].usedBody, lang).not.toMatch(/starter|دەستپێک|ابتدائي/);
  });
});
