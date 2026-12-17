import { describe, expect, it } from "vitest";
import { captionLang } from "@/lib/merchant/caption-lang";

// The AI caption follows the person's own draft: an English draft once came back in Kurdish and was overwritten (feedback, December 2026).
describe("the language of an AI caption", () => {
  it("follows the draft", () => {
    expect(captionLang("New winter jackets just arrived, DM us", "ckb")).toBe("en");
    expect(captionLang("جاکێتی زستانە گەیشت، نامەمان بۆ بنێرن", "en")).toBe("ckb");
    expect(captionLang("وصلت جواكيت الشتاء، راسلونا", "en")).toBe("ar");
  });

  it("follows the screen when there is no draft, or only numbers and emoji", () => {
    expect(captionLang("", "en")).toBe("en");
    expect(captionLang("   ", "ar")).toBe("ar");
    expect(captionLang("25,000 🔥", "ckb")).toBe("ckb");
  });

  it("goes with the script that has more letters", () => {
    expect(captionLang("New جاکێت collection for winter 2026", "ckb")).toBe("en");
  });
});
