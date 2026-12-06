// The numbers of the Free trial (ML-4), kept apart from the database code so pure modules (economics, the pricing copy)
// can use them. How the trial works is described in ./free-trial.ts.

export const TRIAL = {
  /** Orders Gituas opens by itself (from comments and chats) before the trial is over. */
  orders: 15,
  /** AI replies written (comments and chats) before the trial is over. */
  replies: 300,
  /**
   * A fence on what the trial's AI may cost, in USD at the ASSUMED list prices (src/lib/ai/models.ts). 300 replies at
   * about $0.0024 are $0.72; the real Haiku 5.5 price is about a tenth of that. It is kept apart from the monthly allowance,
   * so the Free plan's $0.08 does not stop the trial after 33 replies.
   */
  aiCeilingUsd: 0.8,
} as const;

export const TRIAL_AI_CEILING_MICRO = Math.round(TRIAL.aiCeilingUsd * 1e6);
