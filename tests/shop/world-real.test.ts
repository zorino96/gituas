// Faults the real model showed on shops outside Iraq. A shop in Iraq keeps what it had.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { parseDetails, shopAsked } from "@/lib/orders/collect";
import { CLASSIFY_SYSTEM_OUTSIDE } from "@/lib/shop/classify";
import { buildSystem, checkReply, type SmartInput } from "@/lib/shop/smart";

const stock = ["S", "M", "L"].map((label) => ({ label, amountMinor: 3000, currency: "EUR" }));
const noL = stock.filter((v) => v.label !== "L");

describe("a change of size abroad", () => {
  it.each(["mejor en talla L, no en M", "lieber in Größe L statt M"])("takes the size the model read: %s", (text) => {
    expect(parseDetails({ variant: "L" }, text, stock, true).variant).toBe("L");
  });
  it("takes no other size when the one asked for is not in stock", () => {
    expect(parseDetails({ variant: "L" }, "lieber L statt M", noL, true).variant).toBeUndefined();
  });
  it("still finds the size in the words when the model names it loosely or not at all", () => {
    expect(parseDetails({ variant: "L (large)" }, "make it L", stock, true).variant).toBe("L");
    expect(parseDetails(null, "make it L", stock, true).variant).toBe("L");
  });
  it("in Iraq reads it as before", () => {
    expect(parseDetails({ variant: "L" }, "L نەک M", stock).variant).toBe("M");
  });
});

describe("the word one", () => {
  const check = (text: string, outside: boolean) => checkReply(text, { allowed: new Set(["34.5"]), orderLink: null, kind: "dm_followup", lang: "en", outside }).ok;
  it("is no price abroad unless money stands beside it", () => {
    expect(check("We have M and L. Which one would you like?", true)).toBe(true);
    expect(check("It is only one pound.", true)).toBe(false);
    expect(check("Yours for £ one.", true)).toBe(false);
    expect(check("Two for you.", true)).toBe(false);
  });
  it("is refused in Iraq as before", () => {
    expect(check("Which one would you like?", false)).toBe(false);
  });
});

describe("the prompts abroad", () => {
  const input = (kind: SmartInput["kind"], outside: boolean): SmartInput => ({
    kind, outside, lang: "en", brief: "", message: "price?", facts: { shop: "Fern", tagline: null, delivery: [], asked: null, catalog: [], orderLink: null },
  });
  it("ask for a public line with no price in it", () => {
    expect(buildSystem(input("public", true))).toContain("at most 90 characters");
    expect(buildSystem(input("public", false))).not.toContain("90 characters");
    expect(buildSystem(input("dm_followup", true))).not.toContain("90 characters");
  });
  it("forbid what no fact says", () => {
    expect(buildSystem(input("dm_followup", true))).toContain("Never offer to reserve");
    expect(buildSystem(input("dm_followup", false))).not.toContain("Never offer to reserve");
  });
  it("say that a polite refusal of the summary is a cancel", () => {
    expect(shopAsked("confirm", [])).toContain('is "cancel", not "keep"');
  });
  it("name the Italian order words as Italian", () => {
    expect(CLASSIFY_SYSTEM_OUTSIDE).toContain('"lo voglio" (it)');
    expect(CLASSIFY_SYSTEM_OUTSIDE).toContain('"me la quedo" are Spanish');
  });
});
