// A Free workspace has no AI allowance at all. This is its own tiny module (no imports) so the screens and tools that tell the
// person about the allowance never depend on the meter just to ask this one question.

/**
 * True when the plan has no AI allowance (cap 0, a Free workspace), whatever credit it holds: credit pays for the chat's words, and every
 * new workspace has some from the welcome gift, but it opens no picture or video. `percent` reads 100 then, because nothing
 * may be spent, but that is "not included in the plan", not "used up": it must never be told as "used up, back next month".
 */
export const aiNotInPlan = (a: { totalUsd: number } | null | undefined): boolean => !!a && a.totalUsd <= 0;
