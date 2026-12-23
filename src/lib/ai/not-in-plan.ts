// Two different questions that used to be one:
//   1. Are AI pictures and AI videos part of the plan at all? (mediaNotInPlan: the plan's own monthly numbers, from limitsOf, are 0.)
//      A Free workspace has none. That is "comes with a paid plan", never "used up, back next month".
//   2. Is the AI allowance itself (the words: chat, replies, captions) spent? A Free workspace has a small one (SHOP_LIMITS.FREE.aiUsd),
//      so it can really run out, and that is told as "used up". Only a workspace with no allowance at all (no shop yet) reads 0 here.
// This is its own tiny module (no imports) so the screens and tools that tell the person about it never depend on the meter just to ask.

/** The part of a workspace's limits (limitsOf) that says whether pictures and videos are in the plan. Missing parts are "not known", never "not in the plan". */
export interface MediaLimits {
  videos?: { LITE?: number; PRO?: number };
  images?: number;
}

/**
 * True when the plan has no AI allowance for words at all (cap 0, a workspace with no shop). `percent` reads 100 then, because nothing
 * may be spent, but that is "not included", not "used up". A Free shop's small allowance is NOT this: it is real and can be used up.
 */
export const aiNotInPlan = (a: { totalUsd: number } | null | undefined): boolean => !!a && a.totalUsd <= 0;

/**
 * When the AI allowance is full again, for the model to repeat. One that came with a payment does not come back by itself on any day:
 * only the next payment starts it again (src/lib/ai/period.ts). Every other one starts again with the calendar month.
 */
export const allowanceComesBack = (a: { perPayment?: boolean; startsAgain?: Date }): string | undefined =>
  a.perPayment
    ? "only when the AI plan is paid for again (paying early starts it again in full the same day). It does NOT come back on the first of the month or on any other day by itself. A top-up lets the owner go on without renewing"
    : a.startsAgain && `on ${a.startsAgain.toISOString().slice(0, 10)}, by itself`;

/**
 * Which of AI pictures and AI videos the plan does not include: the workspace's monthly picture number and video number (limitsOf) are 0,
 * whatever credit it holds and whatever it has used. Paid plans, a test code (UNLIMITED) and a Gituas AI plan bring both, so they are false
 * there, and a paid plan that has really spent its month keeps a positive number: it is "used up", not "not in the plan".
 */
export function mediaNotInPlan(l: MediaLimits | null | undefined): { pictures: boolean; videos: boolean } {
  if (!l) return { pictures: false, videos: false };
  const videosKnown = !!l.videos && (typeof l.videos.LITE === "number" || typeof l.videos.PRO === "number");
  return {
    pictures: typeof l.images === "number" && l.images <= 0,
    videos: videosKnown && (l.videos!.LITE ?? 0) + (l.videos!.PRO ?? 0) <= 0,
  };
}

/**
 * The sentence for the model when pictures and/or videos are not in the plan (undefined when both are). `only` leaves out a kind the
 * deployment has switched off, so the person is not sent to a paid plan for something that exists nowhere. The caller adds how to upgrade.
 */
export function mediaNotInPlanNote(l: MediaLimits | null | undefined, only: { pictures?: boolean; videos?: boolean } = {}): string | undefined {
  const m = mediaNotInPlan(l);
  const pictures = m.pictures && only.pictures !== false;
  const videos = m.videos && only.videos !== false;
  if (!pictures && !videos) return undefined;
  const what = pictures && videos ? "AI pictures and AI videos" : pictures ? "AI pictures" : "AI videos";
  return `${what} come with a paid plan: this plan has none of them. It is NOT used up and it does NOT restart next month, so never say it is used up or that it comes back next month. Tell the person in one line that ${what} come with a paid plan.`;
}
