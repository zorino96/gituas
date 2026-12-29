// The facts a model is given for a buyer who writes German, French, Italian or Turkish write money as that language does, and the
// guard accepts that form and the English one. Outside Iraq only.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { tongueMoney } from "@/lib/shop/money";
import { allowedNumbers, checkReply, type SmartFacts } from "@/lib/shop/smart";
import { deliveryFacts, productFacts } from "@/lib/shop/smart-glue";

const one = (amountMinor: number, currency: string) => ({ name: "Lamp", photos: [], variants: [{ label: "", amountMinor, currency, inStock: true }] });
const priceIn = (tongue: string | undefined, amount: number, currency: string) => productFacts(one(amount, currency), "en", tongue).lines[0];
const terms = { deliveryFeeMinor: 550, deliveryCurrency: "EUR", deliveryTime: "2 days" };

describe("money in the facts", () => {
  it.each(["de", "fr", "it"])("writes euros after the number for %s", (tongue) => {
    expect(priceIn(tongue, 12900, "EUR")).toBe("129 €");
    expect(priceIn(tongue, 550, "EUR")).toBe("5,50 €");
    expect(deliveryFacts(terms, "en", tongue)[0]).toContain("5,50 €");
  });
  it("writes thousands as the language does", () => {
    expect(priceIn("de", 125000, "EUR")).toBe("1.250 €");
    expect(priceIn("it", 125050, "EUR")).toBe("1.250,50 €");
    expect(priceIn("fr", 125050, "EUR")).toBe("1 250,50 €");
    expect(priceIn("tr", 125000, "TRY")).toBe("1.250 TL");
    expect(priceIn("tr", 550, "TRY")).toBe("5,50 TL");
  });
  it("writes the other moneys the same way", () => {
    expect(priceIn("de", 12900, "CHF")).toBe("129 CHF");
    expect(priceIn("fr", 12900, "GBP")).toBe("129 £");
    expect(priceIn("tr", 12900, "USD")).toBe("129 $");
  });
  it("keeps every other language as it was", () => {
    for (const tongue of [undefined, "nl", "sv", "ja"]) expect(tongueMoney(12900, "EUR", tongue)).toBeNull();
    expect(priceIn(undefined, 12900, "EUR")).toBe("€129");
    expect(deliveryFacts(terms, "en")[0]).toContain("€5.50");
  });
});

describe("the guard", () => {
  const facts = (tongue: string): SmartFacts => ({
    shop: "Fern", tagline: null, delivery: deliveryFacts(terms, "en", tongue), asked: productFacts(one(125000, "EUR"), "en", tongue), catalog: [], orderLink: null,
  });
  const check = (tongue: string, text: string) =>
    checkReply(text, { allowed: allowedNumbers(facts(tongue), "", true), orderLink: null, kind: "dm_followup", lang: tongue, outside: true }).ok;

  it.each(["de", "fr", "it", "tr"])("accepts the price in either form for %s", (tongue) => {
    const own = tongue === "fr" ? "1 250 €" : "1.250 €";
    for (const text of [own, "€1,250", "1250 €", "5,50 €", "€5.50"]) expect(check(tongue, `OK: ${text}`), text).toBe(true);
  });
  it("still refuses a price no fact says, spaced or not", () => {
    for (const text of ["250 €", "1 €", "2 250 €", "5,05 €", "1 250 €"]) expect(check("de", `OK: ${text.replace("1 250", "9 250")}`), text).toBe(false);
    expect(check("fr", "OK: 250 €")).toBe(false);
  });
});
