import { describe, expect, it } from "vitest";
import { cleanSamples, needsYou, parsePrice, REASON_LABEL, toWesternDigits } from "@/lib/shop/forms";

describe("toWesternDigits", () => {
  it("turns Arabic-Indic and Persian digits into 0-9", () => {
    expect(toWesternDigits("٢٥٬٠٠٠ و ۱۲")).toBe("25٬000 و 12");
  });
});

describe("parsePrice", () => {
  it("reads IQD in any digits and separators", () => {
    expect(parsePrice("25,000", "IQD")).toBe(25000);
    expect(parsePrice("٢٥٬٠٠٠", "IQD")).toBe(25000);
    expect(parsePrice(" 25000 ", "IQD")).toBe(25000);
  });
  it("reads USD into cents", () => {
    expect(parsePrice("19.99", "USD")).toBe(1999);
    expect(parsePrice("20", "USD")).toBe(2000);
    expect(parsePrice("١٢٫٥", "USD")).toBe(1250);
  });
  it("rejects empty, zero, fractions of a dinar and junk", () => {
    for (const bad of ["", "0", "25.5", "abc", "-5", "1e5"]) expect(parsePrice(bad, "IQD")).toBeNull();
    expect(parsePrice("1.234", "USD")).toBeNull();
  });
});

// A shop outside Iraq types prices the way its own country writes them. A comma must never turn 12,50 into 1250.
describe("parsePrice outside Iraq", () => {
  it("reads a comma or a dot with one or two digits at the end as the decimal mark in the new currencies", () => {
    expect(parsePrice("12,50", "EUR")).toBe(1250);
    expect(parsePrice("12.50", "EUR")).toBe(1250);
    expect(parsePrice("12,5", "EUR")).toBe(1250);
    expect(parsePrice("1.250,50", "BRL")).toBe(125050);
    expect(parsePrice("1,250.50", "MXN")).toBe(125050);
    expect(parsePrice("1 250,50", "PLN")).toBe(125050);
    expect(parsePrice("1'250.50", "CHF")).toBe(125050);
    expect(parsePrice("١٢٫٥", "GBP")).toBe(1250);
    expect(parsePrice("25", "PEN", true)).toBe(2500);
  });
  it("reads three digits after a mark as thousands", () => {
    expect(parsePrice("1.250", "EUR")).toBe(125000);
    expect(parsePrice("1,250", "EUR")).toBe(125000);
    expect(parsePrice("45.000", "COP")).toBe(4500000);
    expect(parsePrice("1.250.000", "ARS")).toBe(125000000);
    expect(parsePrice("1,250,000.50", "CAD")).toBe(125000050);
  });
  it("has no cents in CLP", () => {
    expect(parsePrice("9.990", "CLP")).toBe(9990);
    expect(parsePrice("9,990", "CLP")).toBe(9990);
    expect(parsePrice("9990", "CLP")).toBe(9990);
    expect(parsePrice("9,99", "CLP")).toBeNull();
  });
  it("refuses what could mean two things", () => {
    for (const bad of ["", "0", "0,00", "abc", "-5", ".50", "1.2500", "1.250.50", "1,250,50", "1.25.000", "0.250", "12,345.6,7"]) expect(parsePrice(bad, "EUR"), bad).toBeNull();
  });
  it("reads a comma as the decimal mark in dollars typed by a shop outside Iraq", () => {
    expect(parsePrice("12,50", "USD", true)).toBe(1250);
    expect(parsePrice("12,5", "USD", true)).toBe(1250);
    expect(parsePrice("١٢،٥٠", "USD", true)).toBe(1250);
    expect(parsePrice("1.250,50", "USD", true)).toBe(125050);
    expect(parsePrice("1,250,50", "USD", true)).toBeNull();
    // Everything else in dollars as before.
    expect(parsePrice("19.99", "USD", true)).toBe(1999);
    expect(parsePrice("1,250", "USD", true)).toBe(125000);
    expect(parsePrice("1,250.50", "USD", true)).toBe(125050);
    expect(parsePrice("25,000", "USD", true)).toBe(2500000);
    expect(parsePrice("1.250", "USD", true)).toBeNull();
  });
  it("changes nothing in Iraq, or for the dinar anywhere", () => {
    expect(parsePrice("12,50", "USD")).toBe(125000);
    expect(parsePrice("1.250,50", "USD")).toBeNull();
    expect(parsePrice("1,250,50", "USD")).toBe(12505000);
    for (const outside of [false, true]) {
      expect(parsePrice("25,000", "IQD", outside)).toBe(25000);
      expect(parsePrice("25,50", "IQD", outside)).toBe(2550);
      expect(parsePrice("25.000", "IQD", outside)).toBeNull();
    }
  });
});

describe("cleanSamples", () => {
  it("trims, drops empties, keeps five, caps length", () => {
    expect(cleanSamples([" a ", "", "b", "c", "d", "e", "f"])).toEqual(["a", "b", "c", "d", "e"]);
    expect(cleanSamples(["x".repeat(400)])[0]).toHaveLength(300);
  });
});

describe("needsYou", () => {
  it("is true for flags meant for the merchant, false for routine skips", () => {
    for (const r of ["negotiation", "complaint", "abuse", "spam", "other", "low_confidence", "no_product", "private_window", "unclear", "needs_you", "no_action"]) {
      expect(needsYou(r)).toBe(true);
      expect(REASON_LABEL[r]).toBeTruthy();
    }
    for (const r of [null, "self", "store_off", "post_expired", "author_limit", "daily_cap", "thread_paused"]) expect(needsYou(r)).toBe(false);
  });
});
