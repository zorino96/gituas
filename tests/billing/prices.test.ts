import { describe, expect, it } from "vitest";
import { DEFAULT_USD_IQD_RATE, extendPaidUntil, formatUsd, formatUsdFixed, nextPaidUntil, PLAN_LABEL, PLAN_LABEL_AR, planLabel, priceFor, usdIqdRate, usdPriceFor, usdToIqd } from "@/lib/billing/prices";

describe("priceFor", () => {
  it("prices shop and newsroom plans in dollars", () => {
    expect(usdPriceFor("SHOP", "MERCHANT")).toBe(10);
    expect(usdPriceFor("SHOP", "PRO")).toBe(16);
    expect(usdPriceFor("SHOP", "MAX")).toBe(39);
    expect(usdPriceFor("NEWS", "LITE")).toBe(16);
    expect(usdPriceFor("NEWS", "MANUAL")).toBe(101);
    expect(usdPriceFor("NEWS", "AUTO")).toBe(255);
    expect(usdPriceFor("NEWS", "ENTERPRISE")).toBe(614);
    expect(usdPriceFor("STUDIO", "STUDIO_5K")).toBeNull();
  });
  it("charges the dollar price in dinar at the rate, rounded UP to the next 250", () => {
    expect(priceFor("SHOP", "MERCHANT", 1530)).toBe(15_500);
    expect(priceFor("SHOP", "PRO", 1530)).toBe(24_500);
    expect(priceFor("SHOP", "MAX", 1530)).toBe(59_750);
    expect(priceFor("NEWS", "LITE", 1530)).toBe(24_500);
    expect(priceFor("NEWS", "MANUAL", 1530)).toBe(154_750);
    expect(priceFor("NEWS", "AUTO", 1530)).toBe(390_250);
    expect(priceFor("NEWS", "ENTERPRISE", 1530)).toBe(939_500);
    expect(priceFor("SHOP", "MERCHANT", 1600)).toBe(16_000);
    // Studio packs are dinar amounts already.
    expect(priceFor("STUDIO", "STUDIO_5K", 1600)).toBe(5000);
  });
  it("rounds up to the next 250, never below the dollar price", () => {
    expect([4, 9, 19, 39, 5].map((u) => usdToIqd(u, 1530))).toEqual([6250, 14_000, 29_250, 59_750, 7750]);
    for (const u of [4, 5, 9, 10, 16, 19, 39, 101]) expect(usdToIqd(u, 1530)).toBeGreaterThanOrEqual(u * 1530);
    expect(usdToIqd(2, 1500)).toBe(3000);
  });
  it("formats dollars", () => {
    expect(formatUsd(4)).toBe("$4");
    expect(formatUsd(4.5)).toBe("$4.50");
    expect(formatUsdFixed(4)).toBe("$4.00");
  });
  it("never charges below Wayl's 1,000 dinar minimum", () => {
    expect(usdToIqd(0.1, 1530)).toBe(1000);
    expect(usdToIqd(10, 1530) % 250).toBe(0);
  });
  it("reads the rate from USD_IQD_RATE and ignores a missing or absurd one", () => {
    expect(usdIqdRate({ USD_IQD_RATE: "1530" })).toBe(1530);
    expect(usdIqdRate({ USD_IQD_RATE: "1600.5" })).toBe(1600.5);
    expect(usdIqdRate({})).toBe(DEFAULT_USD_IQD_RATE);
    expect(usdIqdRate({ USD_IQD_RATE: "abc" })).toBe(DEFAULT_USD_IQD_RATE);
    expect(usdIqdRate({ USD_IQD_RATE: "15" })).toBe(DEFAULT_USD_IQD_RATE);
    expect(usdIqdRate({ USD_IQD_RATE: "153000" })).toBe(DEFAULT_USD_IQD_RATE);
    expect(DEFAULT_USD_IQD_RATE).toBe(1530);
  });
  it("refuses plans that are not for sale", () => {
    expect(priceFor("SHOP", "FREE")).toBeNull();
    expect(priceFor("SHOP", "LITE")).toBeNull();
    expect(priceFor("NEWS", "PRO")).toBeNull();
    expect(priceFor("NEWS", "toString")).toBeNull();
  });
  it("labels every plan in Sorani", () => {
    for (const p of ["FREE", "MERCHANT", "PRO", "LITE", "MANUAL", "AUTO", "ENTERPRISE"]) expect(PLAN_LABEL[p]).toBeTruthy();
  });
  it("labels every plan in Arabic, with no Kurdish-only letters", () => {
    for (const p of Object.keys(PLAN_LABEL)) {
      expect(PLAN_LABEL_AR[p], p).toBeTruthy();
      expect(PLAN_LABEL_AR[p], p).not.toMatch(/[کیەێۆڕڵڤپچژگ]/);
    }
  });
  it("planLabel picks by language and shows an unknown code as it is", () => {
    expect(planLabel("MERCHANT")).toBe(PLAN_LABEL.MERCHANT);
    expect(planLabel("MERCHANT", "ckb")).toBe(PLAN_LABEL.MERCHANT);
    expect(planLabel("MERCHANT", "ar")).toBe("تاجر");
    expect(planLabel("WHATEVER", "ar")).toBe("WHATEVER");
  });
});

describe("extendPaidUntil", () => {
  const now = new Date("2026-10-01T00:00:00Z");
  it("starts 30 days from now when nothing is paid or it lapsed", () => {
    expect(extendPaidUntil(null, now).toISOString()).toBe("2026-10-31T00:00:00.000Z");
    expect(extendPaidUntil(new Date("2026-09-01T00:00:00Z"), now).toISOString()).toBe("2026-10-31T00:00:00.000Z");
  });
  it("stacks on top of a period that is still running", () => {
    expect(extendPaidUntil(new Date("2026-10-10T00:00:00Z"), now).toISOString()).toBe("2026-11-09T00:00:00.000Z");
  });
});

describe("nextPaidUntil", () => {
  const now = new Date("2026-10-01T00:00:00Z");
  const DAY = 86_400_000;
  const after = (ms: number) => new Date(now.getTime() + ms).toISOString();

  it("stacks another period on the same plan that is still running", () => {
    const current = { plan: "LITE", paidUntil: new Date("2026-10-10T00:00:00Z") };
    expect(nextPaidUntil("NEWS", current, "LITE", now).toISOString()).toBe("2026-11-09T00:00:00.000Z");
  });
  it("starts 30 days from now when no period is running", () => {
    expect(nextPaidUntil("NEWS", { plan: "LITE", paidUntil: null }, "ENTERPRISE", now).toISOString()).toBe(after(30 * DAY));
    expect(nextPaidUntil("NEWS", { plan: "LITE", paidUntil: new Date("2026-09-01T00:00:00Z") }, "ENTERPRISE", now).toISOString()).toBe(after(30 * DAY));
  });
  it("converts cheap stacked months into a few days of an expensive plan", () => {
    const remaining = 300 * DAY;
    const current = { plan: "LITE", paidUntil: new Date(now.getTime() + remaining) };
    const credit = Math.floor((remaining * 16) / 614);
    expect(nextPaidUntil("NEWS", current, "ENTERPRISE", now).toISOString()).toBe(after(credit + 30 * DAY));
  });
  it("lets a downgrade keep its value", () => {
    const remaining = 20 * DAY;
    const current = { plan: "AUTO", paidUntil: new Date(now.getTime() + remaining) };
    const credit = Math.floor((remaining * 255) / 101);
    expect(nextPaidUntil("NEWS", current, "MANUAL", now).toISOString()).toBe(after(credit + 30 * DAY));
  });
  it("gives no credit for a plan that has no price", () => {
    const current = { plan: "FREE", paidUntil: new Date("2026-12-01T00:00:00Z") };
    expect(nextPaidUntil("SHOP", current, "PRO", now).toISOString()).toBe(after(30 * DAY));
  });
});
