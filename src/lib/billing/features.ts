import { SHOP_LIMITS, planUsesOpus, type StorePlan } from "@/lib/shop/plans";
import type { BillingProduct } from "./prices";

/** What a feature row is about; the billing dictionary has a label under `billing.features.label` for each. */
export type FeatureKey =
  | "shopPosts"
  | "shopReplies"
  | "shopAi"
  | "shopSmart"
  | "shopVideos"
  | "shopOpus";

/** A number is a count; the words are the few values that are not numbers: "every post" for a shop plan with no post cap, and "opus". */
export type FeatureValue = number | "all" | "opus";

export interface PlanFeature {
  key: FeatureKey;
  value: FeatureValue;
}

/** What a plan includes, in the order the billing page lists it. An unknown plan includes nothing. */
export function planFeatures(product: BillingProduct, plan: string): PlanFeature[] {
  if (!Object.hasOwn(SHOP_LIMITS, plan)) return [];
  const l = SHOP_LIMITS[plan as StorePlan];
  return [
    { key: "shopPosts", value: l.posts ?? "all" },
    { key: "shopReplies", value: l.repliesPerDay },
    { key: "shopAi", value: l.aiVaryPerMonth },
    { key: "shopSmart", value: l.smartPerMonth },
    { key: "shopVideos", value: l.videosPerMonth },
    // Listed only on the plan that includes it.
    ...(planUsesOpus(plan as StorePlan) ? [{ key: "shopOpus", value: "opus" } as const] : []),
  ];
}
