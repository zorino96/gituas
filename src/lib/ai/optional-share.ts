/**
 * The share of the allowance that the features which can wait (smart replies, captions, analyses,
 * videos) may use. The rest is kept for the work that must go on: labelling buyers' messages and
 * reading order details, so a busy month never leaves buyers unanswered. Past it those features go on
 * for as long as the top-up balance pays for them.
 */
export const OPTIONAL_SHARE = 0.7;
