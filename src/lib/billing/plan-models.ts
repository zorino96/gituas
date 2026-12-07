// What a paid AI plan or top-up credit opens in the chat, worked out from the model catalog and the chat caps so the billing text cannot
// drift from what the picker really allows. Server side only (Opus follows AI_OPUS_ENABLED, read from the environment).

import { MODEL_CATALOG, modelAllowed } from "@/lib/ai/catalog";
import { chatCaps } from "@/lib/chat/budget";
import { AI_PLAN_LIMITS, type AiPlan } from "@/lib/shop/plans";

/** Labels of the chat models a paid plan opens (the cheap ones included; Opus only while it is switched on). */
export function planChatModelLabels(plan: AiPlan): string[] {
  return MODEL_CATALOG.filter((m) => modelAllowed(m, { plan, hasCredit: false })).map((m) => m.label);
}

/** Labels of the cheap chat models that top-up credit alone opens (no paid plan). */
export function creditChatModelLabels(): string[] {
  return MODEL_CATALOG.filter((m) => modelAllowed(m, { plan: null, hasCredit: true })).map((m) => m.label);
}

/** About how many chats a plan allows a month (the chat caps for its AI allowance). */
export function planChatsPerMonth(plan: AiPlan): number {
  return chatCaps(AI_PLAN_LIMITS[plan].aiUsd).month;
}
