import { describe, expect, it } from "vitest";

import { connectErrorNotice } from "@/app/app/assistant/chat-connect-error";
import { dict } from "@/lib/i18n";

describe("connectErrorNotice", () => {
  for (const lang of ["ckb", "ar", "en"] as const) {
    const d = dict(lang);
    it(`maps codes in ${lang}`, () => {
      const limit = connectErrorNotice("account_limit", d)!;
      expect(limit.text).toBe(d.settings.connectErrors.account_limit);
      expect(limit.upgrade).toBe(true);
      const na = connectErrorNotice("not_allowed", d)!;
      expect(na.text).toBe(d.nr.team.roles.notAllowed);
      expect(na.upgrade).toBe(false);
      const denied = connectErrorNotice("access_denied", d)!;
      expect(denied.text).toBe(d.settings.connectErrors.access_denied);
      const bad = connectErrorNotice("<script>x</script>", d)!;
      expect(bad.text).toBe(d.settings.connectFailed);
      expect(connectErrorNotice("constructor", d)!.text).toBe(d.settings.connectFailed);
      expect(connectErrorNotice(undefined, d)).toBeNull();
    });
    it(`maps the TikTok connect codes to their own sentences in ${lang}`, () => {
      for (const code of ["tiktok_soon", "session_mismatch", "oauth_failed", "scope_not_authorized"] as const) {
        const notice = connectErrorNotice(code, d)!;
        expect(notice.text).toBe(d.settings.connectErrors[code]);
        expect(notice.text.trim().length).toBeGreaterThan(10);
        expect(notice.text).not.toBe(d.settings.connectFailed);
        expect(notice.upgrade).toBe(false);
      }
    });
  }
});
