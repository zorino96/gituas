// Golden snapshot of the plan catalog: every value that is derived from it is written out here as a literal, so changing a price,
// a credit, an account cap, an upload limit, a rank or a label (in the catalog or in a table derived from it) fails this test.
// A plan is meant to change only on purpose: then this file is changed in the same commit, by hand.
import { describe, expect, it } from "vitest";

import { aiPlansOnSale, mcpUsd, PLAN_DEFS, PLAN_RANK, planDef, shopPlansOnSale, subscriptionDefs } from "@/lib/billing/catalog";
import { AI_USD, MCP_LATER_USD, MCP_USD, PLAN_LABEL, PLAN_LABEL_AR, PLAN_LABEL_EN, SHOP_USD, TOPUP_USD, usdToIqd } from "@/lib/billing/prices";
import { DAILY_ANALYSES, BOOST_NO_CAP } from "@/lib/boost/caps";
import { SHOP_ACCOUNT_CAP, accountCap } from "@/lib/oauth/account-limit";
import { AI_PLAN_LIMITS, AI_TIER_CAPS, SHOP_LIMITS } from "@/lib/shop/plans";
import { UPLOAD_GB_PER_MONTH } from "@/lib/upload-rules";

describe("plan catalog: prices", () => {
  it("AI plans cost 9 / 19 / 39 and shop plans 10 / 16 / 39 dollars a month", () => {
    expect(AI_USD).toEqual({ BASIC: 9, PRO: 19, MAX: 39 });
    expect(SHOP_USD).toEqual({ MERCHANT: 10, PRO: 16, MAX: 39 });
  });

  it("MCP is $4 for the launch month, $10 later, $110 a year; packs are 5 / 10 / 25", () => {
    expect(MCP_USD).toEqual({ UNLIMITED: 4, UNLIMITED_YEAR: 110 });
    expect(MCP_LATER_USD).toBe(10);
    expect(mcpUsd()).toEqual({ launch: 4, later: 10, year: 110 });
    expect(TOPUP_USD).toEqual({ CREDITS_5: 5, CREDITS_10: 10, CREDITS_25: 25 });
  });

  it("the dinar a checkout charges does not move", () => {
    // The default rate is 1530 dinar a dollar, rounded up to the next 250.
    const at = (usd: number) => usdToIqd(usd, 1530);
    expect(at(9)).toBe(14000);
    expect(at(19)).toBe(29250);
    expect(at(39)).toBe(59750);
    expect(at(10)).toBe(15500);
    expect(at(16)).toBe(24500);
    expect(at(4)).toBe(6250);
    expect(at(110)).toBe(168500);
  });

  it("plans on sale are the ones the billing screens listed before, in the same order", () => {
    expect(aiPlansOnSale().map((d) => d.code)).toEqual(["BASIC", "PRO", "MAX"]);
    expect(shopPlansOnSale().map((d) => d.code)).toEqual(["MERCHANT", "PRO", "MAX"]);
  });
});

describe("plan catalog: what a plan includes", () => {
  it("AI credit, Opus part, accounts and MCP of the Gituas AI plans", () => {
    expect(AI_PLAN_LIMITS).toEqual({
      FREE: { aiUsd: 0, aiOpusUsd: 0, accounts: 2, mcpUnlimited: false },
      BASIC: { aiUsd: 4, aiOpusUsd: 0, accounts: 2, mcpUnlimited: false },
      PRO: { aiUsd: 10, aiOpusUsd: 4, accounts: 5, mcpUnlimited: true },
      MAX: { aiUsd: 25, aiOpusUsd: 10, accounts: 15, mcpUnlimited: true },
    });
  });

  it("AI dollars of the legacy shop plans", () => {
    const ai = (p: keyof typeof SHOP_LIMITS) => [SHOP_LIMITS[p].aiUsd, SHOP_LIMITS[p].aiOpusUsd];
    expect(ai("FREE")).toEqual([0.08, 0]);
    expect(ai("MERCHANT")).toEqual([1.25, 0]);
    expect(ai("PRO")).toEqual([2, 0]);
    expect(ai("MAX")).toEqual([7.5, 5]);
    expect(ai("UNLIMITED")).toEqual([100, 60]);
  });

  it("the other shop limits stay where they were set (not part of the catalog)", () => {
    expect(SHOP_LIMITS.MERCHANT).toMatchObject({ posts: 25, repliesPerDay: 1000, aiVaryPerMonth: 150, smartPerMonth: 400, voiceNotesPerDay: 4, videosPerMonth: 16, imagesPerMonth: 6 });
    expect(SHOP_LIMITS.PRO).toMatchObject({ posts: null, repliesPerDay: 5000, aiVaryPerMonth: 300, smartPerMonth: 800, voiceNotesPerDay: 8, videosPerMonth: 24, imagesPerMonth: 12 });
    expect(SHOP_LIMITS.MAX).toMatchObject({ posts: null, repliesPerDay: 5000, aiVaryPerMonth: 1000, smartPerMonth: 1500, voiceNotesPerDay: 12, videosPerMonth: 30, imagesPerMonth: 30 });
  });

  it("accounts per platform: AI 2 / 5 / 15 and legacy shop 2 / 5 / 15 / 30 / 100", () => {
    expect(SHOP_ACCOUNT_CAP).toEqual({ FREE: 2, MERCHANT: 5, PRO: 15, MAX: 30, UNLIMITED: 100 });
    expect([AI_PLAN_LIMITS.BASIC.accounts, AI_PLAN_LIMITS.PRO.accounts, AI_PLAN_LIMITS.MAX.accounts]).toEqual([2, 5, 15]);
    // A workspace gets the best of both families.
    expect(accountCap("MERCHANT", [], null)).toBe(2);
    expect(accountCap("MERCHANT", [], "MAX")).toBe(15);
    expect(accountCap("MERCHANT", ["MAX"], "BASIC")).toBe(30);
    expect(accountCap("MERCHANT", ["UNLIMITED"], null)).toBe(100);
  });

  it("upload space: 10 GB a month free, 50 GB paid", () => {
    expect(UPLOAD_GB_PER_MONTH).toEqual({ free: 10, paid: 50 });
    for (const d of PLAN_DEFS) {
      if (d.kind !== "AI" && d.kind !== "SHOP") continue;
      if (d.code === "UNLIMITED") expect(d.uploadGb).toBeNull();
      else expect(d.uploadGb).toBe(d.code === "FREE" ? 10 : 50);
    }
  });

  it("the daily Boost analyses: Free 1, every other plan no count", () => {
    expect(DAILY_ANALYSES).toEqual({
      FREE: 1,
      BASIC: BOOST_NO_CAP,
      MERCHANT: BOOST_NO_CAP,
      PRO: BOOST_NO_CAP,
      MAX: BOOST_NO_CAP,
      UNLIMITED: BOOST_NO_CAP,
    });
  });

  it("the shop-tier twins that AI plans borrow their caps from are unchanged", () => {
    expect(AI_TIER_CAPS.BASIC.store).toBe("MERCHANT");
    expect(AI_TIER_CAPS.PRO.store).toBe("PRO");
    expect(AI_TIER_CAPS.MAX.store).toBe("MAX");
  });
});

describe("plan catalog: ranks", () => {
  it("rank is FREE 0, BASIC and MERCHANT 1, PRO 2, MAX 3, test code 4", () => {
    expect(PLAN_RANK).toEqual({ FREE: 0, BASIC: 1, MERCHANT: 1, PRO: 2, MAX: 3, UNLIMITED: 4 });
  });

  it("a code that is in both families has the same rank in both", () => {
    for (const a of subscriptionDefs("AI")) {
      const s = subscriptionDefs("SHOP").find((x) => x.code === a.code);
      if (s) expect(s.rank).toBe(a.rank);
    }
  });
});

describe("plan catalog: labels", () => {
  it("Sorani names", () => {
    expect(PLAN_LABEL).toEqual({
      FREE: "بەخۆڕایی",
      MERCHANT: "بازرگان",
      PRO: "پرۆ",
      MAX: "ماکس",
      UNLIMITED: "تاقیکردنەوە (بێ سنوور)",
      STUDIO_5K: "باڵانسی ستۆدیۆ ٥٬٠٠٠",
      STUDIO_10K: "باڵانسی ستۆدیۆ ١٠٬٠٠٠",
      STUDIO_25K: "باڵانسی ستۆدیۆ ٢٥٬٠٠٠",
      STUDIO_50K: "باڵانسی ستۆدیۆ ٥٠٬٠٠٠",
      BASIC: "بنەڕەت",
      CREDITS_5: "باڵانسی ٥ دۆلار",
      CREDITS_10: "باڵانسی ١٠ دۆلار",
      CREDITS_25: "باڵانسی ٢٥ دۆلار",
      MCP_UNLIMITED: "MCP بێ سنوور",
      MCP_UNLIMITED_YEAR: "MCP بێ سنوور (ساڵانە)",
    });
  });

  it("Arabic names", () => {
    expect(PLAN_LABEL_AR).toEqual({
      FREE: "مجانية",
      MERCHANT: "تاجر",
      PRO: "احترافية",
      MAX: "ماكس",
      UNLIMITED: "اختبار (بلا حدود)",
      STUDIO_5K: "رصيد الاستوديو 5,000",
      STUDIO_10K: "رصيد الاستوديو 10,000",
      STUDIO_25K: "رصيد الاستوديو 25,000",
      STUDIO_50K: "رصيد الاستوديو 50,000",
      BASIC: "أساسية",
      CREDITS_5: "رصيد 5 دولارات",
      CREDITS_10: "رصيد 10 دولارات",
      CREDITS_25: "رصيد 25 دولاراً",
      MCP_UNLIMITED: "MCP بلا حدود",
      MCP_UNLIMITED_YEAR: "MCP بلا حدود (سنوي)",
    });
  });

  it("English names", () => {
    expect(PLAN_LABEL_EN).toEqual({
      FREE: "Free",
      MERCHANT: "Merchant",
      PRO: "Pro",
      MAX: "Max",
      UNLIMITED: "Test (no limits)",
      STUDIO_5K: "Studio balance 5,000",
      STUDIO_10K: "Studio balance 10,000",
      STUDIO_25K: "Studio balance 25,000",
      STUDIO_50K: "Studio balance 50,000",
      BASIC: "Basic",
      CREDITS_5: "Credit $5",
      CREDITS_10: "Credit $10",
      CREDITS_25: "Credit $25",
      MCP_UNLIMITED: "MCP Unlimited",
      MCP_UNLIMITED_YEAR: "MCP Unlimited (yearly)",
    });
  });

  it("a code that is in both families has the same name in both", () => {
    for (const a of subscriptionDefs("AI")) {
      const s = subscriptionDefs("SHOP").find((x) => x.code === a.code);
      if (s) expect(s.labels).toEqual(a.labels);
    }
  });
});

describe("plan catalog: shape", () => {
  it("every plan has all three languages and no code is defined twice in one family", () => {
    const seen = new Set<string>();
    for (const d of PLAN_DEFS) {
      expect(d.labels.ckb.length).toBeGreaterThan(0);
      expect(d.labels.ar.length).toBeGreaterThan(0);
      expect(d.labels.en.length).toBeGreaterThan(0);
      const key = `${d.kind}:${d.code}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it("planDef refuses a code the catalog does not hold", () => {
    expect(() => planDef("AI", "MERCHANT")).toThrow();
    expect(() => planDef("SHOP", "BASIC")).toThrow();
  });

  // The Gituas AI plans (2 / 5 / 15 accounts) are lower than the legacy shop plans they borrow other caps from (5 / 15 / 30). That is on
  // purpose and listed here: legacy shop plans are not sold to new buyers, and accountCap() gives a workspace the best of both families.
  // Any NEW plan whose accounts are lower than its store twin's must be added to this list on purpose.
  const LOWER_THAN_STORE_TWIN: readonly string[] = ["BASIC", "PRO", "MAX"];

  it("an AI tier's account cap is never lower than its store twin's, except the listed ones", () => {
    for (const [code, tier] of Object.entries(AI_TIER_CAPS)) {
      const ai = AI_PLAN_LIMITS[code as keyof typeof AI_PLAN_LIMITS].accounts;
      const store = SHOP_ACCOUNT_CAP[tier.store];
      if (ai < store) expect(LOWER_THAN_STORE_TWIN).toContain(code);
    }
  });
});
