import { describe, expect, it } from "vitest";

import type { Lang } from "@/lib/i18n";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";
import { reminderEmail } from "@/lib/mailer";

const LANGS: Lang[] = ["ckb", "ar", "en"];

describe("the renewal words", () => {
  it("exist in every language with the same keys and no empty text", () => {
    const keys = Object.keys(RENEW_WORDS.en).sort();
    for (const lang of LANGS) {
      expect(Object.keys(RENEW_WORDS[lang]).sort(), lang).toEqual(keys);
      for (const k of keys) {
        const v = (RENEW_WORDS[lang] as unknown as Record<string, unknown>)[k];
        const text = typeof v === "function" ? (v as (...a: string[]) => string)("Pro", "x") : String(v);
        expect(text.trim().length, `${lang}.${k}`).toBeGreaterThan(2);
      }
    }
  });

  it("the e-mail never promises a charge: it says nothing is charged before the owner confirms", () => {
    expect(RENEW_WORDS.en.safe).toMatch(/Nothing is charged until you confirm/);
    for (const lang of LANGS) expect(RENEW_WORDS[lang].safe.length, lang).toBeGreaterThan(30);
  });
});

describe("reminderEmail", () => {
  const base = { name: "AI plan (Pro)", when: "tomorrow", endsOn: "20 Dec 2026", payUrl: "https://gituas.com/app/billing/confirm?product=AI&plan=PRO&ws=t1" };

  it("is left to right in English and right to left in Sorani and Arabic", () => {
    expect(reminderEmail({ kind: "D1", lang: "en", ...base }).html).toContain('lang="en" dir="ltr"');
    expect(reminderEmail({ kind: "D1", lang: "ckb", ...base }).html).toContain('dir="rtl"');
    expect(reminderEmail({ kind: "D1", lang: "ar", ...base }).html).toContain('dir="rtl"');
  });

  it("carries the plan, the day, the date and the link in every language", () => {
    for (const lang of LANGS) {
      const m = reminderEmail({ kind: "D3", lang, ...base });
      expect(m.subject, lang).toContain(base.name);
      expect(m.subject, lang).toContain(base.when);
      expect(m.text, lang).toContain(base.endsOn);
      expect(m.text, lang).toContain(base.payUrl);
      expect(m.html, lang).toContain("product=AI&amp;plan=PRO");
    }
  });

  it("escapes a shop name typed by the owner", () => {
    const m = reminderEmail({ kind: "D3", lang: "en", ...base, name: 'Pro plan for “<img src=x onerror=1>”' });
    expect(m.html).not.toContain("<img");
    expect(m.html).toContain("&lt;img");
  });

  it("the low-credit mail is about the credit and links to a top-up, with no plan date", () => {
    for (const lang of LANGS) {
      const m = reminderEmail({ kind: "LOW_CREDIT", lang, name: "", when: "", endsOn: "", payUrl: "https://gituas.com/app/billing/confirm?product=CREDITS&plan=CREDITS_5&ws=t1" });
      expect(m.subject, lang).toBe(RENEW_WORDS[lang].subjectLow);
      expect(m.text, lang).toContain("CREDITS_5");
    }
  });
});
