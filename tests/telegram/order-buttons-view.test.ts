import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import type { Lang } from "@/lib/i18n/lang";
import { decodeTap, encodeTap, labelHash, orderKeyboard, stockTarget } from "@/lib/telegram/order-buttons-view";
import { orderWords, REVIEW_MARKS, reviewMark, stateLine, stockLine } from "@/lib/telegram/owner-alerts-text";

const LANGS: Lang[] = ["en", "ckb", "ar"];
const ID = "c".repeat(30);
const two = [
  { label: "M", inStock: true },
  { label: "L", inStock: false },
];
const acts = (rows: ReturnType<typeof orderKeyboard>) => rows.map((r) => r.map((b) => decodeTap(b.callback_data)?.action));

describe("tap data", () => {
  it("round trips and is strict", () => {
    expect(decodeTap(encodeTap("ac", ID))).toEqual({ action: "ac", orderId: ID });
    expect(decodeTap(encodeTap("so", ID, "all"))).toEqual({ action: "so", orderId: ID, hash: "all" });
    expect(decodeTap(encodeTap("bk", ID, labelHash("M")))).toEqual({ action: "bk", orderId: ID, hash: labelHash("M") });
    for (const bad of [null, "", "oa:", "oa:xx:1", "oa:ac:", "oa:ac:1:all", "oa:so:1", "oa:so:1:zz", "oa:ac:a b", "buy:1", ` oa:ac:1`]) {
      expect(decodeTap(bad)).toBeNull();
    }
  });
  it("the hash is the first 8 hex of sha1", () => {
    expect(labelHash("abc")).toBe("a9993e36");
  });
});

describe("stockTarget", () => {
  it("targets the size, the whole product, or nothing", () => {
    expect(stockTarget(two, "M")).toEqual({ label: "M", hash: labelHash("M"), soldOut: false });
    expect(stockTarget(two, "L")?.soldOut).toBe(true);
    expect(stockTarget(two, null)).toEqual({ label: null, hash: "all", soldOut: false });
    expect(stockTarget([two[1]], "gone")).toEqual({ label: null, hash: "all", soldOut: true });
    expect(stockTarget(two, "XL")).toBeNull();
    expect(stockTarget([], null)).toBeNull();
  });
});

describe("orderKeyboard", () => {
  const stock = stockTarget(two, "M");
  it("shows the buttons the status allows", () => {
    const of = (status: Parameters<typeof orderKeyboard>[1]["status"], reviewed = false) =>
      acts(orderKeyboard("en", { orderId: ID, status, reviewed, stock }));
    expect(of("NEW")).toEqual([["ac", "dn"], ["rv"], ["so"]]);
    expect(of("CONFIRMED")).toEqual([["dn"], ["rv"], ["so"]]);
    expect(of("SENT", true)).toEqual([["dn"], ["so"]]);
    for (const s of ["DELIVERED", "RETURNED", "CANCELLED"] as const) expect(of(s)).toEqual([["so"]]);
    expect(orderKeyboard("en", { orderId: ID, status: "DELIVERED", reviewed: false, stock: null })).toEqual([]);
  });
  it("names the size, clipped, and says Back when sold out", () => {
    const long = "x".repeat(40);
    const t = stockTarget([{ label: long, inStock: false }, two[0]], long);
    const b = orderKeyboard("en", { orderId: ID, status: "DELIVERED", reviewed: false, stock: t })[0][0];
    expect(b.text).toContain("Back in stock: ");
    expect(b.text).toContain(`${"x".repeat(17)}...`);
    expect(b.text).not.toContain("x".repeat(18));
    expect(decodeTap(b.callback_data)?.action).toBe("bk");
  });
  it("keeps every callback_data within 64 bytes", () => {
    for (const lang of LANGS) {
      for (const status of ["NEW", "CONFIRMED", "SENT", "DELIVERED"] as const) {
        for (const b of orderKeyboard(lang, { orderId: ID, status, reviewed: false, stock }).flat()) {
          expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
        }
      }
    }
  });
});

describe("order words", () => {
  it("uses the app's status words", () => {
    const dicts = { en, ckb, ar };
    for (const lang of LANGS) {
      expect(orderWords(lang).statuses).toEqual(dicts[lang].orders.status);
      expect(stateLine(lang, "SENT")).toContain(dicts[lang].orders.status.SENT);
    }
  });
  it("has one review marker per language and a stock line", () => {
    expect(REVIEW_MARKS).toEqual(LANGS.map(reviewMark));
    expect(new Set(REVIEW_MARKS).size).toBe(3);
    expect(stockLine("en", true)).toBe("Out of stock");
    expect(stockLine("en", false, "M")).toContain("Back in stock: ");
  });
  it("the source has no escape sequences or invisible characters", () => {
    const src = readFileSync("src/lib/telegram/order-buttons-view.ts", "utf8");
    expect(/\\u[0-9a-fA-F]{4}/.test(src)).toBe(false);
    expect(/[\u2066-\u2069\u200e\u200f]/.test(src)).toBe(false);
  });
});
