import { describe, expect, it } from "vitest";

import { answerText, cityTimes, deliveryLine, feeFor, hasCityTerms, timeFor, type CardProduct, type CardStore } from "@/lib/shop/compose";
import { deliveryFacts } from "@/lib/shop/smart-glue";
import { cityIn, MAIN_CITIES, OTHER_CITIES, CITIES } from "@/lib/orders/cities";

const hoodie: CardProduct = { name: "Hoodie", photos: [], variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] };
const base: CardStore = { deliveryFeeMinor: 5000, deliveryCurrency: "IQD", deliveryTime: "3-4 days" };
const shop: CardStore = {
  ...base,
  deliveryCityFees: { erbil: 3000, sulaymaniyah: 4000, baghdad: 0 },
  deliveryCityTimes: { erbil: "same day", duhok: "1 day", nowhere: "x", kirkuk: "  ", basra: 7 },
};

describe("the six main cities", () => {
  it("are the Kurdistan Region, Kirkuk and Baghdad, first, and the rest follow", () => {
    expect(MAIN_CITIES.map((c) => c.code)).toEqual(["erbil", "sulaymaniyah", "duhok", "halabja", "kirkuk", "baghdad"]);
    expect(MAIN_CITIES.length + OTHER_CITIES.length).toBe(CITIES.length);
  });
});

describe("a buyer asking about delivery to Erbil", () => {
  it("gets the Erbil fee in Sorani", () => {
    const city = cityIn("گەیاندن بۆ هەولێر چەندە");
    expect(city).toBe("erbil");
    const text = answerText("delivery", hoodie, { ...base, deliveryCityFees: { erbil: 3000 } }, "ckb", null, city);
    expect(text).toContain("٣٬٠٠٠");
    expect(text).toContain("هەولێر");
    expect(text).not.toContain("٥٬٠٠٠");
  });
});

describe("per-city time", () => {
  it("keeps only known cities with a real text", () => {
    expect(cityTimes(shop)).toEqual({ erbil: "same day", duhok: "1 day" });
    expect(cityTimes({ ...base, deliveryCityTimes: [1] })).toEqual({});
    expect(cityTimes(base)).toEqual({});
  });

  it("uses the city's time, else the general one", () => {
    expect(timeFor(shop, "erbil")).toBe("same day");
    expect(timeFor(shop, "basra")).toBe("3-4 days");
    expect(timeFor({ ...base, deliveryTime: null }, "basra")).toBeNull();
  });

  it("puts fee and time of the named city in the answer, and the general fee for a city with only a time", () => {
    expect(deliveryLine(shop, "en", "erbil")).toBe("Delivery (Erbil): 3,000 IQD — same day");
    expect(deliveryLine(shop, "en", "duhok")).toBe("Delivery (Duhok): 5,000 IQD — 1 day");
    expect(feeFor(shop, "duhok")).toBe(5000);
    expect(deliveryLine(shop, "en", "basra")).toBe("Delivery: 5,000 IQD — 3-4 days");
  });

  it("lists every city when the buyer names none, ending with Other cities", () => {
    expect(answerText("delivery", hoodie, shop, "en", null)).toBe(
      "Delivery\n• Erbil: 3,000 IQD — same day\n• Sulaymaniyah: 4,000 IQD — 3-4 days\n• Baghdad: Free delivery — 3-4 days\n• Duhok: 5,000 IQD — 1 day\n• Other cities: 5,000 IQD — 3-4 days",
    );
  });

  it("changes nothing for a shop without per-city times", () => {
    const old: CardStore = { ...base, deliveryCityFees: { erbil: 3000, duhok: 0 } };
    expect(hasCityTerms(old)).toBe(true);
    expect(answerText("delivery", hoodie, old, "en", null)).toBe("Delivery\n• Erbil: 3,000 IQD\n• Duhok: Free delivery\n• Other cities: 5,000 IQD\n3-4 days");
    expect(hasCityTerms(base)).toBe(false);
  });

  it("tells the AI every city's terms", () => {
    expect(deliveryFacts(shop, "en")).toEqual([
      "Delivery: 5,000 IQD — 3-4 days",
      "Erbil: 3,000 IQD — same day",
      "Sulaymaniyah: 4,000 IQD",
      "Baghdad: Free delivery",
      "Duhok: 5,000 IQD — 1 day",
    ]);
    expect(deliveryFacts({ ...base, deliveryCityFees: { erbil: 3000 } }, "en")).toEqual(["Delivery: 5,000 IQD — 3-4 days", "Erbil: 3,000 IQD"]);
  });
});
