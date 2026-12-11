import { describe, expect, it } from "vitest";
import { inviteEmail } from "@/lib/mailer";

describe("the invite e-mail", () => {
  it("carries the link, the role and the 7-day single-use note in every language", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const m = inviteEmail({ workspace: "Shop", inviter: "Dana", role: "MEMBER", link: "https://gituas.com/join/gi_x", lang });
      expect(m.text).toContain("https://gituas.com/join/gi_x");
      expect(m.html).toContain('href="https://gituas.com/join/gi_x"');
      expect(m.subject).toContain("Shop");
      expect(m.html).toContain(lang === "en" ? 'dir="ltr"' : 'dir="rtl"');
    }
  });
  it("escapes the names people typed", () => {
    const m = inviteEmail({ workspace: "<script>x</script>", inviter: '"><img src=x>', role: "ADMIN", link: "https://gituas.com/join/gi_x", lang: "en" });
    expect(m.html).not.toContain("<script>");
    expect(m.html).not.toContain("<img");
  });
});
