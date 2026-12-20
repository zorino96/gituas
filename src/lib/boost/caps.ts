// How many Boost analyses (a post's advice, a TikTok ad brief) a workspace may run in a day. A plain module (no server imports) so the
// screens can use it too.
//
// Owner decision 2026-12-07: a paid shop has no per-day count. Every analysis is a model call metered against the workspace's AI
// allowance (completeJson with its meter: src/lib/ai/meter.ts), so the allowance is the limit. The Free plan keeps its one analysis a day:
// that number is part of what Free is.

import { PLAN_DEFS } from "@/lib/billing/catalog";
import type { PlanName } from "@/lib/shop/plans";

/** "No daily count": a number no workspace reaches (same value as NO_CAP in src/lib/chat/budget.ts). */
export const BOOST_NO_CAP = 1_000_000_000;

// Derived from the plan catalog (src/lib/billing/catalog.ts): a plan with no count there (null) is BOOST_NO_CAP here.
export const DAILY_ANALYSES = Object.fromEntries(
  PLAN_DEFS.flatMap((d) => (d.kind === "AI" || d.kind === "SHOP" ? [[d.code, d.dailyAnalyses ?? BOOST_NO_CAP] as const] : [])),
) as Record<PlanName, number>;

/** Whether an allowance (or what is left of it) means "no daily count", so the screens show no number. */
export const boostUncapped = (n: number): boolean => n >= BOOST_NO_CAP / 2;
