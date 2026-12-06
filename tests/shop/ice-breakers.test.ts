import { describe, expect, it } from "vitest";

import {
  cleanIceBreakers,
  cleanMenu,
  defaultIceBreakers,
  iceBreakersBody,
  isHttpsUrl,
  MAX_ICE_BREAKERS,
  MAX_ICE_QUESTION,
  MAX_MENU_ITEMS,
  MAX_MENU_TITLE,
  persistentMenuBody,
  readIceBreakers,
  readPersistentMenu,
} from "@/lib/shop/ice-breakers";
import { parsePayload } from "@/lib/shop/quick-replies";
import { iceWords } from "@/lib/i18n/ice-words";

describe("cleanIceBreakers", () => {
  it("trims, drops empty rows and repeated questions, and takes the question as its own payload", () => {
    const r = cleanIceBreakers([
      { question: "  نرخی چەندە؟  ", payload: "" },
      { question: "", payload: "" },
      { question: "نرخی   چەندە؟", payload: "x" },
      { question: "Delivery?", payload: "  DELIVERY  " },
    ]);
    expect(r).toEqual({
      ok: true,
      items: [
        { question: "نرخی چەندە؟", payload: "نرخی چەندە؟" },
        { question: "Delivery?", payload: "DELIVERY" },
      ],
    });
  });

  it("refuses more than four questions instead of cutting them", () => {
    const rows = ["a", "b", "c", "d", "e"].map((q) => ({ question: q, payload: q }));
    expect(cleanIceBreakers(rows)).toEqual({ ok: false, error: "too_many", index: MAX_ICE_BREAKERS });
  });

  it("refuses a question longer than 80 characters and reports its row", () => {
    const ok = "ا".repeat(MAX_ICE_QUESTION);
    expect(cleanIceBreakers([{ question: ok }])).toMatchObject({ ok: true });
    expect(cleanIceBreakers([{ question: "x" }, { question: "ا".repeat(MAX_ICE_QUESTION + 1) }])).toEqual({ ok: false, error: "too_long", index: 1 });
  });

  it("returns an empty list when nothing is typed (the caller then removes the ice breakers)", () => {
    expect(cleanIceBreakers([{ question: "   " }])).toEqual({ ok: true, items: [] });
    expect(cleanIceBreakers(null)).toEqual({ ok: true, items: [] });
  });
});

describe("cleanMenu", () => {
  it("keeps postback items with the title as payload when none is given", () => {
    expect(cleanMenu([{ type: "postback", title: "  Price  " }])).toEqual({ ok: true, items: [{ type: "postback", title: "Price", payload: "Price" }] });
  });

  it("keeps web links only with an https address", () => {
    expect(cleanMenu([{ type: "web_url", title: "Shop", url: "https://gituas.com/shop" }])).toEqual({
      ok: true,
      items: [{ type: "web_url", title: "Shop", url: "https://gituas.com/shop" }],
    });
    expect(cleanMenu([{ type: "web_url", title: "Shop", url: "http://gituas.com" }])).toEqual({ ok: false, error: "bad_url", index: 0 });
    expect(cleanMenu([{ type: "web_url", title: "Shop", url: "javascript:alert(1)" }])).toEqual({ ok: false, error: "bad_url", index: 0 });
    expect(cleanMenu([{ type: "web_url", title: "Shop", url: "" }])).toEqual({ ok: false, error: "missing", index: 0 });
  });

  it("needs a title and refuses a title over 30 characters", () => {
    expect(cleanMenu([{ type: "postback", title: "", payload: "x" }])).toEqual({ ok: false, error: "missing", index: 0 });
    expect(cleanMenu([{ type: "postback", title: "a".repeat(MAX_MENU_TITLE + 1) }])).toEqual({ ok: false, error: "too_long", index: 0 });
  });

  it("refuses more than five items", () => {
    const rows = Array.from({ length: MAX_MENU_ITEMS + 1 }, (_, i) => ({ type: "postback", title: `t${i}` }));
    expect(cleanMenu(rows)).toEqual({ ok: false, error: "too_many", index: MAX_MENU_ITEMS });
  });
});

describe("request bodies", () => {
  it("builds the ice breaker body with the platform and the call_to_actions list", () => {
    expect(iceBreakersBody([{ question: "Price?", payload: "gt:price:en" }])).toEqual({
      platform: "instagram",
      ice_breakers: [{ call_to_actions: [{ question: "Price?", payload: "gt:price:en" }] }],
    });
  });

  it("builds the persistent menu body in the default locale, with postback and web_url items", () => {
    expect(
      persistentMenuBody([
        { type: "postback", title: "Price", payload: "gt:price:en" },
        { type: "web_url", title: "Shop", url: "https://gituas.com" },
      ]),
    ).toEqual({
      platform: "instagram",
      persistent_menu: [
        {
          locale: "default",
          call_to_actions: [
            { type: "postback", title: "Price", payload: "gt:price:en" },
            { type: "web_url", title: "Shop", url: "https://gituas.com" },
          ],
        },
      ],
    });
  });

  it("uses Gituas's own payloads for the standard questions, so a tap gets the automatic answer", () => {
    const std = defaultIceBreakers("ckb");
    expect(std.map((s) => parsePayload(s.payload))).toEqual([
      { kind: "price", lang: "ckb" },
      { kind: "delivery", lang: "ckb" },
      { kind: "order", lang: "ckb" },
    ]);
    expect(std.every((s) => s.question.length <= MAX_ICE_QUESTION)).toBe(true);
  });
});

describe("reading the replies", () => {
  it("flattens ice breaker groups from data[] and keeps the question and payload", () => {
    const j = {
      data: [{ ice_breakers: [{ call_to_actions: [{ question: "Price?", payload: "P1" }, { question: "Order", payload: "" }] }] }],
    };
    expect(readIceBreakers(j)).toEqual([
      { question: "Price?", payload: "P1" },
      { question: "Order", payload: "Order" },
    ]);
    expect(readIceBreakers({})).toEqual([]);
  });

  it("reads the default menu locale and skips items that are neither postback nor web link", () => {
    const j = {
      data: [
        {
          persistent_menu: [
            { locale: "ku_TR", call_to_actions: [{ type: "postback", title: "Other", payload: "O" }] },
            {
              locale: "default",
              call_to_actions: [
                { type: "postback", title: "Price", payload: "P" },
                { type: "web_url", title: "Shop", url: "https://gituas.com" },
                { type: "nested", title: "Nope" },
              ],
            },
          ],
        },
      ],
    };
    expect(readPersistentMenu(j)).toEqual([
      { type: "postback", title: "Price", payload: "P" },
      { type: "web_url", title: "Shop", url: "https://gituas.com" },
    ]);
  });
});

describe("isHttpsUrl", () => {
  it("accepts https only", () => {
    expect(isHttpsUrl("https://a.example/x")).toBe(true);
    expect(isHttpsUrl("http://a.example")).toBe(false);
    expect(isHttpsUrl("not a url")).toBe(false);
  });
});

describe("ice words", () => {
  it("has the same keys in Sorani, Arabic and English", () => {
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(iceWords("ar"))).toEqual(keys(iceWords("ckb")));
    expect(keys(iceWords("en"))).toEqual(keys(iceWords("ckb")));
    expect(iceWords("en").tooMany(4)).toContain("4");
  });
});
