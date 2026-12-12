// A Free workspace has no AI allowance at all. This is its own tiny module (no imports) so the screens and tools that tell the
// person about the allowance never depend on the meter just to ask this one question.

/**
 * True when the plan has no AI allowance (cap 0, a Free workspace) and no top-up credit. `percent` reads 100 then, because nothing
 * may be spent, but that is "not included in the plan", not "used up": it must never be told as "used up, back next month".
 */
export const aiNotInPlan = (a: { totalUsd: number; creditUsd: number } | null | undefined): boolean => !!a && a.totalUsd <= 0 && a.creditUsd <= 0;
