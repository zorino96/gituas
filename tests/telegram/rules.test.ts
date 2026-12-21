import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_TG_CHANNELS,
  TG_TEXT_MAX,
  hashtagsForTelegram,
  parseChannelRef,
  permalinkOf,
  splitForTelegram,
  tgAllowedUpdates,
  tgWebhookVersion,
} from "@/lib/telegram/rules";

afterEach(() => {
  delete process.env.TELEGRAM_BUSINESS;
});

describe("parseChannelRef", () => {
  it("reads usernames in every shape", () => {
    for (const s of ["@mychannel", "mychannel", "https://t.me/mychannel", "t.me/mychannel", "http://www.t.me/mychannel/", "https://t.me/mychannel/12?x=1"]) {
      expect(parseChannelRef(s)).toEqual({ kind: "username", value: "mychannel" });
    }
  });
  it("reads ids", () => {
    expect(parseChannelRef("-1001234567890")).toEqual({ kind: "id", value: "-1001234567890" });
    expect(parseChannelRef("12345")).toEqual({ kind: "id", value: "12345" });
    expect(parseChannelRef("https://t.me/c/1234567890/5")).toEqual({ kind: "id", value: "-1001234567890" });
  });
  it("rejects invite links", () => {
    for (const s of ["t.me/+AbCdEf", "https://t.me/+AbCdEf", "https://t.me/joinchat/AAAA", "t.me/joinchat/AAAA"]) {
      expect(parseChannelRef(s)).toEqual({ error: "invite_link" });
    }
  });
  it("rejects bad input", () => {
    for (const s of ["", "  ", "ab", "1bad_name", "has space", "https://t.me/", "@@x", "x".repeat(40), "-100" + "9".repeat(30)]) {
      expect(parseChannelRef(s)).toEqual({ error: "invalid" });
    }
  });
});

describe("hashtagsForTelegram", () => {
  it("uses underscores only and drops duplicates", () => {
    expect(hashtagsForTelegram(["#Erbil Shop", "erbil-shop", "#ERBIL_SHOP", "sale!!", "  ", "2024"])).toEqual(["#Erbil_Shop", "#sale"]);
  });
  it("keeps Kurdish and Arabic letters", () => {
    expect(hashtagsForTelegram(["#هەولێر_کۆمپیوتەر", "کۆمپیوتەر هەولێر", "متجر-أربيل"])).toEqual([
      "#هەولێر_کۆمپیوتەر",
      "#کۆمپیوتەر_هەولێر",
      "#متجر_أربيل",
    ]);
  });
  it("keeps a zero-width non-joiner inside a word", () => {
    const w = "ئه" + String.fromCodePoint(0x200c) + "مه";
    expect(hashtagsForTelegram([w])).toEqual([`#${w}`]);
  });
});

describe("splitForTelegram", () => {
  it("keeps short text whole", () => {
    expect(splitForTelegram("hi")).toEqual(["hi"]);
    expect(splitForTelegram("")).toEqual([""]);
  });
  it("splits long text under the limit at paragraphs", () => {
    const text = ("a".repeat(3000) + "\n\n").repeat(3);
    const parts = splitForTelegram(text);
    expect(parts.length).toBe(3);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(TG_TEXT_MAX);
  });
  it("hard cuts text with no spaces and loses nothing", () => {
    const text = "x".repeat(TG_TEXT_MAX * 2 + 5);
    const parts = splitForTelegram(text);
    expect(parts.join("")).toBe(text);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(TG_TEXT_MAX);
  });
});

describe("permalinkOf", () => {
  it("public and private channels", () => {
    expect(permalinkOf({ username: "@mychannel", messageId: 7 })).toBe("https://t.me/mychannel/7");
    expect(permalinkOf({ chatId: "-1001234567890", messageId: "9" })).toBe("https://t.me/c/1234567890/9");
  });
  it("null when no link can be built", () => {
    expect(permalinkOf({ chatId: "12345", messageId: 1 })).toBeNull();
    expect(permalinkOf({ username: "mychannel", messageId: "x" })).toBeNull();
  });
});

describe("allowed updates and version", () => {
  it("is the base list and version 2 without Business", () => {
    expect(tgAllowedUpdates()).toEqual(["message", "edited_message", "callback_query", "my_chat_member"]);
    expect(tgWebhookVersion()).toBe(2);
  });
  it("adds business updates and version 3 with TELEGRAM_BUSINESS=1", () => {
    process.env.TELEGRAM_BUSINESS = "1";
    expect(tgAllowedUpdates()).toEqual([
      "message", "edited_message", "callback_query", "my_chat_member",
      "business_connection", "business_message", "edited_business_message", "deleted_business_messages",
    ]);
    expect(tgWebhookVersion()).toBe(3);
  });
  it("caps channels at 5", () => {
    expect(MAX_TG_CHANNELS).toBe(5);
  });
});
