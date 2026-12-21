import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { Lang } from "@/lib/i18n/lang";
import {
  alertText,
  clipBuyerText,
  invalidText,
  linkedText,
  moreWaiting,
  ownerChatHelp,
  stoppedText,
} from "@/lib/telegram/owner-alerts-text";

const LANGS: Lang[] = ["en", "ckb", "ar"];
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
const LRI = String.fromCodePoint(0x2066);
const FSI = String.fromCodePoint(0x2068);

describe("clipBuyerText", () => {
  it("clips to 100 code points", () => {
    expect(Array.from(clipBuyerText("a".repeat(300))).length).toBeLessThanOrEqual(100);
    expect(clipBuyerText("a".repeat(300)).endsWith("...")).toBe(true);
    expect(clipBuyerText("hello")).toBe("hello");
  });
  it("replaces links and long digit runs", () => {
    const s = clipBuyerText("call 0770 123 4567 or see https://evil.example/x and t.me/abc");
    expect(s).not.toMatch(/http|t\.me|4567/);
    expect(s).toContain("[link]");
    expect(clipBuyerText("٠٧٧٠١٢٣٤٥٦٧")).toBe("[number]");
    expect(clipBuyerText("size 42 and 3 pieces")).toBe("size 42 and 3 pieces");
  });
  it("removes control characters and turns markers into words", () => {
    expect(clipBuyerText("a\u0000b\nc")).toBe("a b c");
    expect(clipBuyerText("[audio]", "en")).toBe("(voice note)");
    expect(clipBuyerText("[audio]", "ar")).not.toContain("[");
  });
});

describe("alert texts", () => {
  const long = "x".repeat(400) + " 07701234567 https://a.b/c";
  for (const lang of LANGS) {
    it(`every kind is short, safe and has no emoji in ${lang}`, () => {
      const texts = [
        alertText("needs_you", lang, { platform: "META_INSTAGRAM", buyer: "Ali", text: long, channelType: "DM" }),
        alertText("needs_you", lang, { platform: "WHATSAPP", buyer: "علي", text: "مرحبا", reason: "unclear" }),
        alertText("order", lang, { platform: "TELEGRAM", ref: "#A1B2C3", product: "Shoes 42", total: "25,000 IQD" }),
        alertText("fault", lang, { platform: "META_FACEBOOK" }),
        alertText("plan", lang, { phase: "D1", planName: "Pro plan", when: "tomorrow", path: "/app/billing/confirm?x=1" }),
        alertText("plan", lang, { phase: "ENDED", planName: "Pro plan", path: "/app/billing" }),
        moreWaiting(lang),
        linkedText(lang, "shop_bot"),
        invalidText(lang),
        stoppedText(lang),
        ownerChatHelp(lang),
      ];
      for (const t of texts) {
        expect(Array.from(t).length).toBeLessThan(600);
        expect(EMOJI.test(t)).toBe(false);
        expect(t).not.toMatch(/07701234567|undefined|null/);
      }
      expect(texts[0]).not.toContain("a.b/c");
      expect(texts[0]).toContain("https://gituas.com/app/messages");
      expect(texts[1]).toContain("/app/whatsapp");
    });
  }

  it("isolates the buyer name and the Latin platform name", () => {
    const t = alertText("needs_you", "ckb", { platform: "META_INSTAGRAM", buyer: "علي", text: "سلام" });
    expect(t).toContain(FSI);
    expect(t).toContain(LRI);
  });

  it("comments go to the comments page", () => {
    expect(alertText("needs_you", "en", { platform: "META_FACEBOOK", channelType: "COMMENT", buyer: "x", text: "y" })).toContain("/app/comments");
  });

  it("the source has no escape sequences or invisible characters", () => {
    const src = readFileSync("src/lib/telegram/owner-alerts-text.ts", "utf8");
    expect(/\\u[0-9a-fA-F]{4}/.test(src)).toBe(false);
    expect(/[\u2066-\u2069\u200e\u200f]/.test(src)).toBe(false);
  });
});
