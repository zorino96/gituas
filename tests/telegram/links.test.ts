import { describe, expect, it } from "vitest";
import { botLink, parseStartPayload, productPayload } from "@/lib/telegram/links";

describe("botLink", () => {
  it("plain and with payload", () => {
    expect(botLink("@MyShopBot")).toBe("https://t.me/MyShopBot");
    expect(botLink("MyShopBot", "p_abc")).toBe("https://t.me/MyShopBot?start=p_abc");
  });
  it("drops a payload Telegram would refuse", () => {
    expect(botLink("MyShopBot", "bad payload")).toBe("https://t.me/MyShopBot");
    expect(botLink("MyShopBot", "a".repeat(65))).toBe("https://t.me/MyShopBot");
  });
});

describe("productPayload", () => {
  it("builds p_<id> for a cuid", () => {
    const id = "cm1x2y3z4a5b6c7d8e9f0g1h2";
    expect(productPayload(id)).toBe(`p_${id}`);
  });
  it("accepts a 62 char id (64 total) and refuses 63", () => {
    expect(productPayload("a".repeat(62))?.length).toBe(64);
    expect(productPayload("a".repeat(63))).toBeNull();
  });
  it("refuses ids with characters outside the payload set", () => {
    expect(productPayload("a b")).toBeNull();
    expect(productPayload("")).toBeNull();
  });
});

describe("parseStartPayload", () => {
  it("reads a product payload, bare or inside /start", () => {
    expect(parseStartPayload("p_abc123")).toEqual({ kind: "product", id: "abc123" });
    expect(parseStartPayload("/start p_abc123")).toEqual({ kind: "product", id: "abc123" });
    expect(parseStartPayload("/start@MyShopBot p_abc123")).toEqual({ kind: "product", id: "abc123" });
  });
  it("reads another payload as a ref", () => {
    expect(parseStartPayload("instagram-bio")).toEqual({ kind: "ref", value: "instagram-bio" });
    expect(parseStartPayload("a".repeat(64))).toEqual({ kind: "ref", value: "a".repeat(64) });
  });
  it("returns null for none or bad payloads", () => {
    for (const s of ["", "/start", "/start ", "a".repeat(65), "has space", "x!y", null, undefined]) {
      expect(parseStartPayload(s as string | null)).toBeNull();
    }
  });
});
