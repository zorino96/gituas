import { describe, expect, it } from "vitest";

import { dict, type Lang } from "@/lib/i18n";
import { AI_ROOM_WORDS } from "@/lib/i18n/ai-room-words";

const LANGS: Lang[] = ["ckb", "ar", "en"];
const KURDISH_ONLY = /[ڕڵۆێەگڤپچژ]/;

/** Every sentence of a language, with the plan, the price and the number filled in. */
const sentences = (lang: Lang): Record<string, string> =>
  Object.fromEntries(
    Object.entries(AI_ROOM_WORDS[lang]).map(([k, v]) => {
      if (typeof v === "string") return [k, v];
      const f = v as (...a: string[]) => string;
      // lowPaid and outPaid take a second value of their own (renew): leave it at its default.
      return [k, k === "answers" ? f(dict(lang).fmt.num(1234)) : /Paid$|^planButton$/.test(k) ? f("PLAN") : f("PLAN", "$9.00")];
    }),
  );

describe("the words of the AI notice", () => {
  it("exist in every language with the same keys and no empty text", () => {
    const keys = Object.keys(AI_ROOM_WORDS.en).sort();
    for (const lang of LANGS) {
      expect(Object.keys(AI_ROOM_WORDS[lang]).sort(), lang).toEqual(keys);
      for (const [k, v] of Object.entries(sentences(lang))) expect(v.trim().length, `${lang}.${k}`).toBeGreaterThan(5);
    }
  });

  it("carry the plan, the price and the number, in the language's own digits", () => {
    for (const lang of LANGS) {
      const s = sentences(lang);
      for (const k of ["lowFree", "outFree", "lowRead", "outRead", "outCount"]) {
        expect(s[k], `${lang}.${k}`).toContain("PLAN");
        expect(s[k], `${lang}.${k}`).toContain("$9.00");
      }
      for (const k of ["lowPaid", "outPaid", "planButton"]) expect(s[k], `${lang}.${k}`).toContain("PLAN");
    }
    expect(sentences("en").answers).toContain("1,234");
    expect(sentences("ar").answers).toContain(dict("ar").fmt.num(1234));
    expect(sentences("ckb").answers).toContain(dict("ckb").fmt.num(1234));
  });

  it("say no count of a plan and promise nothing about a next month", () => {
    for (const lang of LANGS) {
      // The monthly count's own notice says "this month": it is the one that is about a month.
      const all = Object.entries(sentences(lang)).filter(([k]) => k !== "countTitle" && k !== "outCount").map(([, v]) => v).join(" ");
      expect(all, lang).not.toMatch(/100[,.]?000|3[,.]?000|\b400\b|\b16\b|next month|this month|مانگی داهاتوو|ئەم مانگە|الشهر القادم|هذا الشهر/);
    }
    expect(Object.values(sentences("ar")).join(" ")).not.toMatch(KURDISH_ONLY);
  });

  it("the monthly count has its own title and first sentence, word for word, then the plan sentence", () => {
    const first: Record<Lang, [string, string]> = {
      en: ["This month's smart replies are used up", "This month's smart replies are used up, so smart replies have stopped. Your fixed replies, posts and orders keep working."],
      ckb: ["وەڵامە زیرەکەکانی ئەم مانگە تەواو بوون", "وەڵامە زیرەکەکانی ئەم مانگە تەواو بوون، بۆیە وەستان. وەڵامە جێگیرەکانت، بڵاوکردنەوە و داواکارییەکان هەر کار دەکەن."],
      ar: ["انتهت الردود الذكية لهذا الشهر", "انتهت الردود الذكية لهذا الشهر فتوقفت، وتستمر ردودك الثابتة والنشر والطلبات."],
    };
    for (const lang of LANGS) {
      const w = AI_ROOM_WORDS[lang];
      const [title, body] = first[lang];
      expect(w.countTitle).toBe(title);
      const count = w.outCount("PLAN", "$9.00");
      expect(count.startsWith(body + " "), lang).toBe(true);
      expect(w.outFree("PLAN", "$9.00").endsWith(count.slice(body.length)), lang).toBe(true);
    }
  });

  it("the Arabic number of answers is right for any number", () => {
    for (const n of [5, 10, 11, 100]) expect(AI_ROOM_WORDS.ar.answers(String(n))).toBe(`عدد مرات رد Gituas على زبائنك خلال آخر ٣٠ يوماً: ${n}.`);
  });

  it("without renewing, only that part of the paid sentence is gone", () => {
    const part: Record<Lang, string> = { en: " or renew the plan", ckb: " یان پلانەکە نوێ بکەرەوە", ar: " أو جدّد الباقة" };
    for (const lang of LANGS) {
      for (const k of ["lowPaid", "outPaid"] as const) {
        const full = AI_ROOM_WORDS[lang][k]("PLAN");
        expect(full, `${lang}.${k}`).toContain(part[lang]);
        expect(AI_ROOM_WORDS[lang][k]("PLAN", false), `${lang}.${k}`).toBe(full.replace(part[lang], ""));
      }
    }
  });

  it("the word free goes only where the AI is the free one", () => {
    expect(AI_ROOM_WORDS.en.lowFree("Basic", "$9.00", false)).toMatch(/^The AI is nearly used up/);
    expect(AI_ROOM_WORDS.en.outRead("Basic", "$9.00", false)).not.toContain("free");
    for (const k of ["lowFree", "outFree", "lowRead", "outRead"] as const) {
      expect(AI_ROOM_WORDS.ckb[k]("p", "1", false)).not.toContain("بەخۆڕایی");
      expect(AI_ROOM_WORDS.ar[k]("p", "1", false)).not.toContain("المجاني");
    }
  });
});
