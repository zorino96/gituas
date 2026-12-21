import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kindsOf, ownerAlertsEnabled, ownerAlertsEnabledFor } from "@/lib/telegram/owner-flag";

beforeEach(() => {
  delete process.env.TELEGRAM_OWNER_ALERTS;
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_TENANTS;
  delete process.env.TELEGRAM_OWNER_ALERTS;
});

describe("owner alerts flag", () => {
  it("is off when unset or 0", () => {
    process.env.TELEGRAM_ENABLED = "1";
    expect(ownerAlertsEnabled()).toBe(false);
    expect(ownerAlertsEnabledFor("t1")).toBe(false);
    process.env.TELEGRAM_OWNER_ALERTS = "0";
    expect(ownerAlertsEnabled()).toBe(false);
  });
  it("is on with 1", () => {
    process.env.TELEGRAM_ENABLED = "1";
    process.env.TELEGRAM_OWNER_ALERTS = "1";
    expect(ownerAlertsEnabled()).toBe(true);
    expect(ownerAlertsEnabledFor("t1")).toBe(true);
  });
  it("the Telegram flag off wins", () => {
    process.env.TELEGRAM_OWNER_ALERTS = "1";
    expect(ownerAlertsEnabled()).toBe(false);
    expect(ownerAlertsEnabledFor("t1")).toBe(false);
  });
  it("the tenant canary list applies", () => {
    process.env.TELEGRAM_ENABLED = "1";
    process.env.TELEGRAM_OWNER_ALERTS = "1";
    process.env.TELEGRAM_TENANTS = "t1";
    expect(ownerAlertsEnabledFor("t1")).toBe(true);
    expect(ownerAlertsEnabledFor("t2")).toBe(false);
  });
  it("kindsOf: null and missing keys are on, false is off", () => {
    expect(kindsOf(null)).toEqual({ needs_you: true, order: true, fault: true, plan: true });
    expect(kindsOf({ order: false, junk: 1 })).toEqual({ needs_you: true, order: false, fault: true, plan: true });
    expect(kindsOf([1])).toEqual({ needs_you: true, order: true, fault: true, plan: true });
  });
});
