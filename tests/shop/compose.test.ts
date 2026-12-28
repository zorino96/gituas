import { describe, expect, it } from "vitest";
import { answerText, cityFees, COPY, DEFAULT_SAMPLES, dmText, fbCardElements, feeFor, truncate, waText, type CardProduct, type CardStore } from "@/lib/shop/compose";
import { cityIn } from "@/lib/orders/cities";
import { LANGS } from "@/lib/shop/money";
import { hasDigit } from "@/lib/shop/digits";

const hoodie: CardProduct = {
  name: "Hoodie",
  photos: ["https://x/1.jpg", "https://x/2.jpg"],
  variants: [
    { label: "M", amountMinor: 25000, currency: "IQD", inStock: true },
    { label: "L", amountMinor: 27000, currency: "IQD", inStock: false },
  ],
};
const oneprice: CardProduct = { name: "Bag", photos: [], variants: [{ label: "", amountMinor: 15000, currency: "IQD", inStock: true }] };
const store: CardStore = { deliveryFeeMinor: 5000, deliveryCurrency: "IQD", deliveryTime: "1-2 days" };
const WA = "https://gituas.com/w/s?t=x";

describe("dmText", () => {
  it("lists variants, delivery and the order link", () => {
    expect(dmText({ greeting: "Hi!", product: hoodie, store, lang: "en", waUrl: WA })).toBe(
      "Hi!\nHoodie\n• M: 25,000 IQD\n• L: Sold out\nDelivery: 5,000 IQD — 1-2 days\nTo order: https://gituas.com/w/s?t=x",
    );
  });
  it("writes one price without a bullet, free delivery, and no link", () => {
    expect(dmText({ greeting: "Hi!", product: oneprice, store: { ...store, deliveryFeeMinor: 0, deliveryTime: null }, lang: "en", waUrl: null })).toBe(
      "Hi!\nBag\nPrice: 15,000 IQD\nFree delivery",
    );
  });
  it("writes Sorani with Arabic-Indic digits", () => {
    expect(dmText({ greeting: COPY.ckb.hello, product: hoodie, store, lang: "ckb", waUrl: null })).toMatch(/• M: ٢٥.٠٠٠ د\.ع/);
  });
});

describe("answerText", () => {
  it("answers price, delivery and sizes from the card", () => {
    expect(answerText("price", hoodie, store, "en", null)).toBe("Hoodie\n• M: 25,000 IQD\n• L: Sold out");
    expect(answerText("delivery", hoodie, store, "en", null)).toBe("Delivery: 5,000 IQD — 1-2 days");
    expect(answerText("size_colour", hoodie, store, "en", null)).toBe("Available: M");
  });
  it("adds the order link, and returns null when there is nothing to say", () => {
    expect(answerText("none", hoodie, store, "en", WA)).toBe("To order: https://gituas.com/w/s?t=x");
    expect(answerText("delivery", hoodie, { deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null }, "en", null)).toBeNull();
  });
});

describe("delivery by city", () => {
  const byCity: CardStore = { ...store, deliveryTime: null, deliveryCityFees: { erbil: 3000, duhok: 0, nowhere: 1, baghdad: -5 } };
  it("prices a named city, falls back to the one fee, and drops bad entries", () => {
    expect(feeFor(byCity, "erbil")).toBe(3000);
    expect(feeFor(byCity, "basra")).toBe(5000);
    expect(cityFees(byCity)).toEqual({ erbil: 3000, duhok: 0 });
    expect(answerText("delivery", hoodie, byCity, "en", null, "erbil")).toBe("Delivery (Erbil): 3,000 IQD");
    expect(answerText("delivery", hoodie, byCity, "en", null, "duhok")).toBe("Free delivery (Duhok)");
  });
  it("lists every city when the buyer names none", () => {
    expect(answerText("delivery", hoodie, byCity, "en", null)).toBe("Delivery\n• Erbil: 3,000 IQD\n• Duhok: Free delivery\n• Other cities: 5,000 IQD");
  });
  it("finds the city a buyer writes", () => {
    expect(cityIn("گەیاندنتان هەیە بۆ دهۆک؟")).toBe("duhok");
    expect(cityIn("بۆ هەولێر چەندە")).toBe("erbil");
    expect(cityIn("توصيل للموصل؟")).toBe("nineveh");
    expect(cityIn("price?")).toBeNull();
  });
});

describe("fbCardElements", () => {
  it("makes one element per variant, cycling photos, with the order button", () => {
    const els = fbCardElements(hoodie, store, "en", WA);
    expect(els).toHaveLength(2);
    expect(els[0]).toEqual({
      title: "Hoodie — M",
      subtitle: "25,000 IQD · Delivery: 5,000 IQD — 1-2 days",
      image_url: "https://x/1.jpg",
      buttons: [{ type: "web_url", url: WA, title: "Order now" }],
    });
    expect(els[1]).toMatchObject({ title: "Hoodie — L", subtitle: "Sold out · Delivery: 5,000 IQD — 1-2 days", image_url: "https://x/2.jpg" });
  });
  it("makes one element per photo for a single-price product, capped at 10", () => {
    const many = { ...oneprice, photos: Array.from({ length: 12 }, (_, i) => `https://x/${i}.jpg`) };
    const els = fbCardElements(many, store, "en", null);
    expect(els).toHaveLength(10);
    expect(els[0].buttons).toBeUndefined();
  });
  it("keeps subtitles within Meta's 80 characters", () => {
    const long = { ...store, deliveryTime: "x".repeat(200) };
    for (const el of fbCardElements(hoodie, long, "en", WA)) expect(el.subtitle!.length).toBeLessThanOrEqual(80);
  });
});

describe("helpers", () => {
  it("truncates at a word boundary with an ellipsis", () => {
    expect(truncate("short", 80)).toBe("short");
    const t = truncate("word ".repeat(30), 20);
    expect(t.length).toBeLessThanOrEqual(20);
    expect(t.endsWith("…")).toBe(true);
  });
  it("never splits an emoji when it cuts", () => {
    const t = truncate("a".repeat(78) + "😀😀😀", 80);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(t)).toBe(false);
    expect(t.endsWith("…")).toBe(true);
  });
  it("names the product and first in-stock price for WhatsApp", () => {
    expect(waText(hoodie, "en")).toBe("Hoodie — 25,000 IQD");
  });
  it("writes a card in Spanish and in Portuguese, with no Arabic letters", () => {
    const bag: CardProduct = { name: "Bolso", photos: [], variants: [{ label: "", amountMinor: 1250, currency: "USD", inStock: true }] };
    const away: CardStore = { deliveryFeeMinor: 0, deliveryCurrency: "USD", deliveryTime: null };
    expect(answerText("price", bag, away, "es", WA)).toBe(`Bolso\nPrecio: US$12.50\nPara pedir: ${WA}`);
    expect(answerText("price", bag, away, "pt", WA)).toBe(`Bolso\nPreço: US$ 12,50\nPara pedir: ${WA}`);
    for (const lang of ["es", "pt"] as const) {
      const all = [dmText({ greeting: COPY[lang].hello, product: bag, store: away, lang, waUrl: WA }), answerText("delivery", bag, away, lang, null)].join("\n");
      expect(all).not.toMatch(/\p{Script=Arabic}/u);
    }
  });
  it("ships default samples and greetings for every language, none with digits", () => {
    for (const lang of LANGS) {
      expect(DEFAULT_SAMPLES.answer[lang].length).toBeGreaterThan(0);
      expect(DEFAULT_SAMPLES.thanks[lang].length).toBeGreaterThan(0);
      for (const s of [...DEFAULT_SAMPLES.answer[lang], ...DEFAULT_SAMPLES.thanks[lang], COPY[lang].hello]) expect(hasDigit(s)).toBe(false);
    }
  });
});
