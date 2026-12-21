import { afterEach, describe, expect, it } from "vitest";
import { telegramEnabled, telegramEnabledFor } from "@/lib/telegram/flag";

afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_TENANTS;
});

describe("telegram flag", () => {
  it("is off when unset or 0", () => {
    expect(telegramEnabled()).toBe(false);
    process.env.TELEGRAM_ENABLED = "0";
    expect(telegramEnabled()).toBe(false);
    expect(telegramEnabledFor("t1")).toBe(false);
  });
  it("is on with 1 and an empty list allows all", () => {
    process.env.TELEGRAM_ENABLED = "1";
    expect(telegramEnabled()).toBe(true);
    expect(telegramEnabledFor("t1")).toBe(true);
    process.env.TELEGRAM_TENANTS = " , ";
    expect(telegramEnabledFor("t1")).toBe(true);
  });
  it("tenant list allows and denies", () => {
    process.env.TELEGRAM_ENABLED = "1";
    process.env.TELEGRAM_TENANTS = "t1, t2";
    expect(telegramEnabledFor("t2")).toBe(true);
    expect(telegramEnabledFor("t3")).toBe(false);
  });
});
