// What a paid AI plan or top-up credit opens in the chat, worked out from the model catalog and the AI allowance so the billing text cannot
// drift from what the picker really allows. Server side only (the catalog is no longer gated by AI_OPUS_ENABLED).

import { MODEL_CATALOG, modelAllowed } from "@/lib/ai/catalog";
import { AI_PLAN_LIMITS, type AiPlan } from "@/lib/shop/plans";

/** Labels of the chat models a paid plan opens (the cheap ones included). */
export function planChatModelLabels(plan: AiPlan): string[] {
  return MODEL_CATALOG.filter((m) => modelAllowed(m, { plan, hasCredit: false })).map((m) => m.label);
}

/** Labels of the cheap chat models that top-up credit alone opens (no paid plan). */
export function creditChatModelLabels(): string[] {
  return MODEL_CATALOG.filter((m) => modelAllowed(m, { plan: null, hasCredit: true })).map((m) => m.label);
}

/**
 * About how many chats a plan's AI allowance pays for a month: a sales estimate only. Chat turns are no longer a count limit for a shop
 * (chatCaps is NO_CAP since 2026-12-07; the allowance is the guard), so this keeps the figure the billing pages always showed.
 */
export function planChatsPerMonth(plan: AiPlan): number {
  return Math.min(5_000, Math.max(10, Math.round(AI_PLAN_LIMITS[plan].aiUsd * 120)));
}
