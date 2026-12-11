import { describe, expect, it } from "vitest";
import { planFeatures } from "@/lib/billing/features";
import { SHOP_LIMITS } from "@/lib/shop/plans";

describe("planFeatures SHOP", () => {
  it("lists posts, replies per day, AI rewrites, smart replies and videos", () => {
    const m = planFeatures("SHOP", "MERCHANT");
    expect(m.map((x) => x.key)).toEqual(["shopPosts", "shopReplies", "shopAi", "shopSmart", "shopVideos"]);
    expect(m.map((x) => x.value)).toEqual([25, SHOP_LIMITS.MERCHANT.repliesPerDay, SHOP_LIMITS.MERCHANT.aiVaryPerMonth, SHOP_LIMITS.MERCHANT.smartPerMonth, SHOP_LIMITS.MERCHANT.videosPerMonth]);
  });
  it("lists Claude Opus only on the plan that includes it", () => {
    const has = (p: string) => planFeatures("SHOP", p).some((x) => x.key === "shopOpus");
    expect(has("MAX")).toBe(true);
    for (const p of ["FREE", "MERCHANT", "PRO"]) expect(has(p)).toBe(false);
  });
  it("says all posts when the plan has no post cap", () => {
    const p = planFeatures("SHOP", "PRO");
    expect(p[0]).toEqual({ key: "shopPosts", value: "all" });
    expect(p[1].value).toBe(SHOP_LIMITS.PRO.repliesPerDay);
  });
});

describe("planFeatures with an unknown plan", () => {
  it("returns nothing rather than throwing", () => {
    expect(planFeatures("SHOP", "AUTO")).toEqual([]);
    expect(planFeatures("SHOP", "")).toEqual([]);
  });
});

