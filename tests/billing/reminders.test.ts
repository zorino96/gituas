import { describe, expect, it } from "vitest";

import {
  addDismissed,
  baghdadDate,
  emailKindOf,
  isLowCredit,
  noticeKey,
  noticesFor,
  parseDismissed,
  phaseOf,
  renewName,
  renewPath,
  topUpPath,
  usageMonthEnd,
  whenWords,
  type RenewItem,
} from "@/lib/billing/reminders";

const at = (iso: string) => new Date(iso);
// Baghdad is UTC+3: 21:00 UTC is midnight there.
const item = (over: Partial<RenewItem> = {}): RenewItem => ({ product: "AI", refId: "", plan: "PRO", storeName: "", paidUntil: at("2026-12-20T09:00:00Z"), ...over });

describe("which window a plan's end falls in (Baghdad days)", () => {
  it("D3 two to three days ahead, D1 today or tomorrow, nothing further away", () => {
    const end = at("2026-12-20T09:00:00Z"); // 12:00 on the 20th in Baghdad
    expect(phaseOf(end, at("2026-12-16T09:00:00Z"))).toBeNull(); // 4 days
    expect(phaseOf(end, at("2026-12-17T09:00:00Z"))).toEqual({ phase: "D3", days: 3 });
    expect(phaseOf(end, at("2026-12-18T09:00:00Z"))).toEqual({ phase: "D3", days: 2 });
    expect(phaseOf(end, at("2026-12-19T09:00:00Z"))).toEqual({ phase: "D1", days: 1 });
    expect(phaseOf(end, at("2026-12-20T03:00:00Z"))).toEqual({ phase: "D1", days: 0 });
  });

  it("counts calendar days at Baghdad midnight, not 24-hour blocks", () => {
    const end = at("2026-12-13T21:30:00Z"); // 00:30 on the 14th in Baghdad
    expect(phaseOf(end, at("2026-12-10T20:59:00Z"))).toBeNull(); // 23:59 on the 10th: 4 days
    expect(phaseOf(end, at("2026-12-10T21:01:00Z"))).toEqual({ phase: "D3", days: 3 }); // 00:01 on the 11th: 3 days
    expect(baghdadDate(end.getTime())).toBe("2026-12-14");
  });

  it("an ended plan is ENDED for a week, then nothing", () => {
    const end = at("2026-12-10T09:00:00Z");
    expect(phaseOf(end, at("2026-12-10T09:00:01Z"))?.phase).toBe("ENDED");
    expect(phaseOf(end, at("2026-12-16T09:00:00Z"))?.phase).toBe("ENDED");
    expect(phaseOf(end, at("2026-12-17T09:00:01Z"))).toBeNull();
  });

  it("only a plan that still runs gets an e-mail", () => {
    const now = at("2026-12-19T09:00:00Z");
    expect(emailKindOf(at("2026-12-20T09:00:00Z"), now)).toBe("D1");
    expect(emailKindOf(at("2026-12-21T09:00:00Z"), now)).toBe("D3");
    expect(emailKindOf(at("2026-12-19T08:00:00Z"), now)).toBeNull(); // ended
    expect(emailKindOf(at("2026-12-30T09:00:00Z"), now)).toBeNull(); // far
  });
});

describe("low AI credit", () => {
  it("is low below 15% of the plan month, allowance and top-up balance together", () => {
    expect(isLowCredit(10, 5, 0)).toBe(false);
    expect(isLowCredit(10, 8.6, 0)).toBe(true); // 1.4 left of 10
    expect(isLowCredit(10, 8.5, 0)).toBe(false); // exactly 15%
    expect(isLowCredit(10, 9.9, 2)).toBe(false); // the balance counts
    expect(isLowCredit(10, 12, 0)).toBe(true); // over the allowance, no balance
  });

  it("a plan without credit (the Free plan) is never low", () => {
    expect(isLowCredit(0, 0, 0)).toBe(false);
  });

  it("is once per usage month: the period ends on the 1st of the next month (UTC, like the meter)", () => {
    expect(usageMonthEnd(at("2026-12-06T10:00:00Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(usageMonthEnd(at("2026-01-31T23:59:00Z")).toISOString()).toBe("2026-02-01T00:00:00.000Z");
  });
});

describe("the one-tap link only opens the confirm page", () => {
  it("names the product, plan and workspace; a shop also names its store", () => {
    expect(renewPath(item({ plan: "PRO" }), "t1")).toBe("/app/billing/confirm?product=AI&plan=PRO&ws=t1");
    expect(renewPath(item({ product: "SHOP", plan: "MERCHANT", refId: "s9" }), "t1")).toBe("/app/billing/confirm?product=SHOP&plan=MERCHANT&store=s9&ws=t1");
    expect(renewPath(item({ product: "MCP", plan: "UNLIMITED" }), "t1")).toBe("/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
  });

  it("the low-credit link is the first top-up pack, never a charge", () => {
    expect(topUpPath("t1")).toBe("/app/billing/confirm?product=CREDITS&plan=CREDITS_5&ws=t1");
  });
});

describe("the banner", () => {
  const now = at("2026-12-19T09:00:00Z");

  it("shows the plans that end soon, the soonest first, and links a running plan to its confirm page", () => {
    const a = item({ product: "SHOP", plan: "PRO", refId: "s1", storeName: "Shop", paidUntil: at("2026-12-21T09:00:00Z") });
    const b = item({ product: "AI", plan: "BASIC", paidUntil: at("2026-12-20T09:00:00Z") });
    const n = noticesFor([a, b], "t1", now);
    expect(n.map((x) => x.product)).toEqual(["AI", "SHOP"]);
    expect(n[0].href).toBe("/app/billing/confirm?product=AI&plan=BASIC&ws=t1");
    expect(n[0].phase).toBe("D1");
    expect(n[1].phase).toBe("D3");
  });

  it("a dismissed period stays hidden; the next period (a new date) asks again", () => {
    const i = item({ paidUntil: at("2026-12-21T09:00:00Z") });
    const dismissed = new Set([noticeKey(i)]);
    expect(noticesFor([i], "t1", now, dismissed)).toHaveLength(0);
    const renewed = item({ paidUntil: at("2027-01-20T09:00:00Z") });
    expect(noticesFor([renewed], "t1", at("2027-01-18T09:00:00Z"), dismissed)).toHaveLength(1);
  });

  it("never hides after the end: an ended plan shows even when dismissed, and sends the owner to billing", () => {
    const i = item({ paidUntil: at("2026-12-18T09:00:00Z") });
    const n = noticesFor([i], "t1", now, new Set([noticeKey(i)]));
    expect(n).toHaveLength(1);
    expect(n[0].phase).toBe("ENDED");
    expect(n[0].href).toBe("/app/billing");
  });

  it("an ended plan comes before one that is about to end, and at most two show", () => {
    const ended = item({ product: "MCP", plan: "UNLIMITED", paidUntil: at("2026-12-17T09:00:00Z") });
    const soon = item({ product: "AI", paidUntil: at("2026-12-20T09:00:00Z") });
    const later = item({ product: "SHOP", refId: "s1", plan: "PRO", paidUntil: at("2026-12-22T09:00:00Z") });
    const n = noticesFor([later, soon, ended], "t1", now);
    expect(n.map((x) => x.product)).toEqual(["MCP", "AI"]);
  });

  it("nothing for plans that are far from their end", () => {
    expect(noticesFor([item({ paidUntil: at("2027-02-01T00:00:00Z") })], "t1", now)).toEqual([]);
  });
});

describe("the dismiss cookie", () => {
  it("keeps valid keys only, newest last, at most eight", () => {
    expect(parseDismissed("AI..2026-12-21,junk,SHOP.abc123.2026-12-22,<script>")).toEqual(new Set(["AI..2026-12-21", "SHOP.abc123.2026-12-22"]));
    expect(parseDismissed(undefined).size).toBe(0);
    let raw = "";
    for (let d = 10; d < 22; d++) raw = addDismissed(raw, `AI..2026-12-${d}`);
    expect(parseDismissed(raw).size).toBe(8);
    expect(raw.endsWith("AI..2026-12-21")).toBe(true);
  });

  it("adding a key twice keeps one", () => {
    expect(addDismissed(addDismissed("", "AI..2026-12-21"), "AI..2026-12-21")).toBe("AI..2026-12-21");
  });
});

describe("the words follow the language", () => {
  it("names the plan in the reader's language", () => {
    expect(renewName({ product: "AI", plan: "PRO", storeName: "" }, "en")).toBe("AI plan (Pro)");
    expect(renewName({ product: "SHOP", plan: "MERCHANT", storeName: "Bazaar" }, "en")).toContain("Bazaar");
    expect(renewName({ product: "AI", plan: "PRO", storeName: "" }, "ar")).toContain("احترافية");
    expect(renewName({ product: "AI", plan: "PRO", storeName: "" }, "ckb")).toContain("پرۆ");
    expect(renewName({ product: "MCP", plan: "UNLIMITED", storeName: "" }, "en")).toMatch(/MCP/);
  });

  it("says today, tomorrow or in N days", () => {
    expect(whenWords(0, "en")).toBe("today");
    expect(whenWords(1, "en")).toBe("tomorrow");
    expect(whenWords(3, "en")).toBe("in 3 days");
    expect(whenWords(3, "ar")).toContain("٣");
    expect(whenWords(3, "ckb")).toContain("٣");
  });
});
