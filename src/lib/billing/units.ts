// The AI credit in plain units. People think in "replies" and "videos", not in dollars of AI credit, so the pricing
// pages say what a credit buys. Prices themselves are shown in US dollars only (owner rule 2026-12-06).
//
// A reply is what answering one buyer message was MEASURED to cost (ANSWER_USD); a video is its script at the list price
// (src/lib/ai/models.ts) plus the render (src/lib/billing/economics.ts). A plan's credit counts only the share that replies
// and videos may use (OPTIONAL_SHARE): the rest is kept for reading buyers' messages. A top-up is charged at cost plus the
// margin, so it buys that much less. Every number is rounded down, so no page promises more than there is.

import { RENDER_USD } from "./economics";
import { TOPUP_MARGIN } from "./prices";
import { microUsd } from "@/lib/ai/models";
import { OPTIONAL_SHARE } from "@/lib/ai/optional-share";

/**
 * What one answered buyer message costs, all in: the written reply (about $0.00043) and the reading of the messages around it,
 * also of those that got no answer (in all $0.00083, rounded up here). Measured in December 2026 over the 721 answers of two
 * live shops. Measure again when the reply model or its prompt changes.
 */
export const ANSWER_USD = 0.00085;
/** One video script (Haiku): about 3,300 tokens in and 2,000 out = $0.00133 at the list price. */
export const SCRIPT_TOKENS = { in: 3300, out: 2000 } as const;

/** Micro-dollars (1 USD = 1,000,000) of one AI video: the script plus the voice and storage (RENDER_USD.video, the pessimistic figure). */
export const videoCostMicro = (): number => microUsd("haiku", SCRIPT_TOKENS.in, SCRIPT_TOKENS.out) + Math.round(RENDER_USD.video * 1e6);

/** USD of one AI video (about 0.11, nearly all of it the render). */
export const costPerVideo = (): number => videoCostMicro() / 1e6;

export interface Units {
  /** Smart replies the credit pays for, rounded DOWN. */
  replies: number;
  /** AI videos the credit pays for, rounded DOWN. */
  videos: number;
}

/** Down to a whole number of steps; the tiny extra keeps float noise (2.8 / 0.00085 and the like) from falling one step short. */
const down = (n: number, step: number): number => Math.floor(n / step + 1e-9) * step;
const roundReplies = (n: number): number => down(n, n >= 10_000 ? 1000 : n >= 1000 ? 500 : n >= 100 ? 50 : n >= 10 ? 10 : 1);
const roundVideos = (n: number): number => down(n, n >= 50 ? 10 : n >= 10 ? 5 : 1);

/** What `usd` of AI cost buys. The two numbers are ALTERNATIVES from the same money (replies OR videos), never both at once. */
const unitsOf = (usd: number): Units => ({ replies: roundReplies(usd / ANSWER_USD), videos: roundVideos(usd / costPerVideo()) });

/** What a plan's credit of `aiUsd` buys, or with `usedUsd` what is left of it: only the share replies and videos may use. */
export function planUnits(aiUsd: number, usedUsd = 0): Units {
  return unitsOf(Math.max(0, aiUsd * OPTIONAL_SHARE - usedUsd));
}

/** What `usd` of top-up balance buys: the balance is charged the AI cost plus the margin. */
export function topUpUnits(usd: number): Units {
  return unitsOf(Math.max(0, usd) / (1 + TOPUP_MARGIN));
}
