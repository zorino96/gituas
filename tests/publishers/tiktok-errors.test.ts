import { describe, it, expect } from "vitest";
import { ckb } from "@/lib/i18n/ckb";
import { ar } from "@/lib/i18n/ar";
import { en } from "@/lib/i18n/en";
import { friendlyError } from "@/app/app/format";
import { TIKTOK_CODE_KEY, tiktokTagged } from "@/lib/publishers/tiktok-errors";

describe("TikTok errors", () => {
  for (const [name, dict] of [["ckb", ckb], ["ar", ar], ["en", en]] as const) {
    it(`every known code gives a plain sentence in ${name}`, () => {
      for (const code of Object.keys(TIKTOK_CODE_KEY)) {
        for (const raw of [tiktokTagged(code, 400), code]) {
          const out = friendlyError(raw, dict as never);
          expect(out).not.toMatch(/[{}]|developers\.tiktok|\[tiktok/);
          expect(out).not.toBe(code);
          expect(out.length).toBeGreaterThan(10);
        }
      }
    });
    it(`unknown code keeps the code in ${name}`, () => {
      expect(friendlyError(tiktokTagged("weird_new_code", 400), dict as never)).toContain("weird_new_code");
      expect(friendlyError(tiktokTagged(undefined, 502), dict as never)).toContain("502");
    });
  }
  it("english publisher text carries the sentence", () => {
    expect(tiktokTagged("rate_limit_exceeded")).toMatch(/Try again in a few minutes/);
  });
});
