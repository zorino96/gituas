// How many questions a workspace may ask the assistant. An answer is one Haiku call, metered against the plan's AI allowance
// (which stops the optional features at its optional share). Owner decision 2026-12-07: a shop has no count limit from us other
// than the plan it paid for, so its questions are not counted against it; the allowance is the only guard. A workspace with no
// shop keeps a small fixed number.

import type { SlotMetric } from "@/lib/ai/slots";

export const ASSISTANT_SLOTS: SlotMetric = { month: "assistant", day: "assistant_day" };

/** "No count limit" (same value as NO_CAP in src/lib/chat/budget.ts). */
const NO_CAP = 1_000_000_000;

/** aiUsd: the workspace's monthly AI allowance in USD (kept for callers; the number of questions no longer follows it). */
export function assistantCaps(_aiUsd: number): { month: number; day: number } {
  return { month: NO_CAP, day: NO_CAP };
}

/** A workspace with no shop has no allowance to count against: the no-shop budget is its real limit, these only stop a runaway (as NO_SHOP_CHAT_CAPS). */
export const NO_SHOP_CAPS = { month: 150, day: 40 } as const;
/** Failed answers given back in a day: a failure that was paid for must not loop for free. */
export const REFUNDS_PER_DAY = 3;
