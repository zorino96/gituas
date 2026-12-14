// How many Boost analyses (a post's advice, a TikTok ad brief) a workspace may run in a day. A plain module (no server imports) so the
// screens can use it too.
//
// Owner decision 2026-12-07: a paid shop has no per-day count. Every analysis is a model call metered against the workspace's AI
// allowance (completeJson with its meter: src/lib/ai/meter.ts), so the allowance is the limit. The Free plan keeps its one analysis a day:
// that number is part of what Free is.

import type { PlanName } from "@/lib/shop/plans";

/** "No daily count": a number no workspace reaches (same value as NO_CAP in src/lib/chat/budget.ts). */
export const BOOST_NO_CAP = 1_000_000_000;

export const DAILY_ANALYSES: Record<PlanName, number> = { FREE: 1, BASIC: BOOST_NO_CAP, MERCHANT: BOOST_NO_CAP, PRO: BOOST_NO_CAP, MAX: BOOST_NO_CAP, UNLIMITED: BOOST_NO_CAP };

/** Whether an allowance (or what is left of it) means "no daily count", so the screens show no number. */
export const boostUncapped = (n: number): boolean => n >= BOOST_NO_CAP / 2;
