// The AI credit in plain units. People think in "replies" and "videos", not in dollars of AI credit, so the pricing
// pages say what a credit buys. Prices themselves are shown in US dollars only (owner rule 2026-12-06).
//
// Nothing here is a new price: a unit is the credit divided by what one reply or one video costs at the ASSUMED list prices (src/lib/ai/models.ts and
// src/lib/billing/economics.ts). Change a list price or a render cost and every label moves with it.

import { RENDER_USD } from "./economics";
import { microUsd } from "@/lib/ai/models";

/**
 * One smart reply (a buyer's question answered by Haiku): about 1,500 tokens in (instructions, catalog, chat so far)
 * and 180 out. At Haiku 5.5's list price ($0.10 / $0.50 per million) that is $0.00024 (the owner's economics note of
 * 2026-10-13 used the old $1 / $5, so $0.0024 and 33 replies for FREE's $0.08; now 333).
 */
export const REPLY_TOKENS = { in: 1500, out: 180 } as const;
/** One video script (Haiku): about 3,300 tokens in and 2,000 out = $0.00133 at the list price (the same note had $0.0133 at the old one). */
export const SCRIPT_TOKENS = { in: 3300, out: 2000 } as const;

/** Micro-dollars (1 USD = 1,000,000) of one smart reply at the current list price. */
export const replyCostMicro = (): number => microUsd("haiku", REPLY_TOKENS.in, REPLY_TOKENS.out);
/** Micro-dollars of one AI video: the script plus the voice and storage (RENDER_USD.video, the pessimistic figure). */
export const videoCostMicro = (): number => microUsd("haiku", SCRIPT_TOKENS.in, SCRIPT_TOKENS.out) + Math.round(RENDER_USD.video * 1e6);

/** USD of one smart reply (about 0.00024) and of one AI video (about 0.11, nearly all of it the render). */
export const costPerReply = (): number => replyCostMicro() / 1e6;
export const costPerVideo = (): number => videoCostMicro() / 1e6;

export interface Units {
  /** Smart replies the credit pays for, rounded DOWN. */
  replies: number;
  /** AI videos the credit pays for, rounded DOWN. */
  videos: number;
}

/**
 * What an amount of AI credit buys. The two numbers are ALTERNATIVES from the same credit (replies OR videos),
 * never both at once. Whole micro-dollars are used so 9 / 0.00024 is exactly 37,500 and not 37,499.9999.
 */
export function unitsFor(usd: number): Units {
  const micro = Math.max(0, Math.round(usd * 1e6));
  return { replies: Math.floor(micro / replyCostMicro()), videos: Math.floor(micro / videoCostMicro()) };
}
