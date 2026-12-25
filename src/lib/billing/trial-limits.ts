// The numbers of the Free trial (ML-4), kept apart from the database code so pure modules (economics, the pricing copy)
// can use them. How the trial works is described in ./free-trial.ts.

export const TRIAL = {
  /** Orders Gituas opens by itself (from comments and chats) before the trial is over. */
  orders: 15,
  /** AI replies written (comments and chats) before the trial is over. */
  replies: 300,
  /**
   * A fence on what the trial's AI may cost, in USD at the list prices (src/lib/ai/models.ts). 300 replies at a measured $0.00043
   * (Haiku 5.5) are about $0.13, so the fence is about six times that: only a runaway reaches it; the 300 replies end the trial
   * first. It is kept apart from the monthly allowance, so the Free plan's $0.08 is not spent by the trial.
   */
  aiCeilingUsd: 0.8,
} as const;

export const TRIAL_AI_CEILING_MICRO = Math.round(TRIAL.aiCeilingUsd * 1e6);
