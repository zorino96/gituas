// Prices in dinar and the AI credit in plain units. People pay in dinar and think in "replies" and "videos", not in
// dollars of AI credit, so the pricing pages show the dinar price first and say what a credit buys.
//
// Nothing here is a new price: the dinar is `usdToIqd` (the one conversion checkouts charge), and a unit is the
// credit divided by what one reply or one video costs at the ASSUMED list prices (src/lib/ai/models.ts and
// src/lib/billing/economics.ts). Change a list price or a render cost and every label moves with it.

import { RENDER_USD } from "./economics";
import { microUsd } from "@/lib/ai/models";
import { usdIqdRate, usdToIqd } from "./prices";

/**
 * One smart reply (a buyer's question answered by Haiku): about 1,500 tokens in (instructions, catalog, chat so far)
 * and 180 out. At the assumed Haiku list price ($1 / $5 per million) that is $0.0024: the owner's economics note of
 * 2026-10-13 (section 4) puts FREE's $0.08 at 33 replies.
 */
export const REPLY_TOKENS = { in: 1500, out: 180 } as const;
/** One video script (Haiku): about 3,300 tokens in and 2,000 out = $0.0133 at the assumed price (same note: 6 scripts for $0.08). */
export const SCRIPT_TOKENS = { in: 3300, out: 2000 } as const;

/** Micro-dollars (1 USD = 1,000,000) of one smart reply at the current list price. */
export const replyCostMicro = (): number => microUsd("haiku", REPLY_TOKENS.in, REPLY_TOKENS.out);
/** Micro-dollars of one AI video: the script plus the voice and storage (RENDER_USD.video, the pessimistic figure). */
export const videoCostMicro = (): number => microUsd("haiku", SCRIPT_TOKENS.in, SCRIPT_TOKENS.out) + Math.round(RENDER_USD.video * 1e6);

/** USD of one smart reply (about 0.0024) and of one AI video (about 0.122). */
export const costPerReply = (): number => replyCostMicro() / 1e6;
export const costPerVideo = (): number => videoCostMicro() / 1e6;

/** A dollar price in dinar: exactly what a checkout charges (rounded up to the next 250, never below Wayl's minimum). */
export function iqdFor(usd: number, rate: number = usdIqdRate()): number {
  return usdToIqd(usd, rate);
}

export interface Units {
  /** Smart replies the credit pays for, rounded DOWN. */
  replies: number;
  /** AI videos the credit pays for, rounded DOWN. */
  videos: number;
}

/**
 * What an amount of AI credit buys. The two numbers are ALTERNATIVES from the same credit (replies OR videos),
 * never both at once. Whole micro-dollars are used so 9 / 0.0024 is exactly 3,750 and not 3,749.9999.
 */
export function unitsFor(usd: number): Units {
  const micro = Math.max(0, Math.round(usd * 1e6));
  return { replies: Math.floor(micro / replyCostMicro()), videos: Math.floor(micro / videoCostMicro()) };
}
