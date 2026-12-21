import { describe, expect, it } from "vitest";

import { codeEmail } from "@/lib/mailer";

describe("codeEmail follows the reader's language", () => {
  it("is Sorani right to left when no language is given (as before)", () => {
    const m = codeEmail("123456", "signup");
    expect(m.subject).toBe("کۆدی گیتواس: 123456");
    expect(m.html).toContain('lang="ckb" dir="rtl"');
    expect(m.text).toContain("123456");
  });
  it("is English left to right for English", () => {
    const m = codeEmail("123456", "reset", "en");
    expect(m.subject).toBe("Your Gituas code: 123456");
    expect(m.html).toContain('lang="en" dir="ltr"');
    expect(m.html).toContain("text-align:left");
    expect(m.text).toContain("10 minutes");
    expect(m.html).not.toMatch(/[؀-ۿ]/);
  });
  it("is Arabic right to left for Arabic, with no Kurdish-only letters", () => {
    const m = codeEmail("654321", "signup", "ar");
    expect(m.html).toContain('lang="ar" dir="rtl"');
    expect(m.subject).toContain("654321");
    expect(m.html).not.toMatch(/[ۆێڕڵە]/);
  });
  it("always carries the code, large and left to right, in every language and purpose", () => {
    for (const lang of ["ckb", "ar", "en"] as const) for (const p of ["signup", "reset", "partner"] as const) {
      const m = codeEmail("246810", p, lang);
      expect(m.html).toContain('dir="ltr"');
      expect(m.html).toContain("246810");
      expect(m.text).toContain("246810");
    }
  });
});
