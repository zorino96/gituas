// Why a store's daily video is making nothing right now, for the Auto card of the Video screen. Nothing is stored about a skipped day, so
// this is read from what the page already knows, with the same checks (and in the same order) as runVideoAutomation (src/lib/advideo/auto.ts)
// makes before it claims the day. A plain module: the page decides, the card only words it.
//
// It says something only when the daily video is on, its hour has come and none was made yet today: before that nothing is late, and
// after it the day's video is the proof that nothing held it.

export type AutoHold = "paused" | "voice" | "allowance" | "daily" | "ai";

type Tier = "LITE" | "PRO";

export function autoHold(i: {
  /** Store.videoAutoMode. */
  mode: string;
  /** Store.videoAutoTier. */
  tier: Tier;
  /** The daily video's hour has come and none was made since the shop day began (isVideoDue). */
  due: boolean;
  /** Meta refuses every side the video would go to (videoStopped, src/lib/advideo/auto.ts): the engine makes none. */
  paused: boolean;
  /** A voice exists on this server for the store's video language (Sorani needs none of Gemini's, Arabic and English do). */
  hasVoice: boolean;
  /** With `byCredit`, `left` is what the AI credit still pays for, and `limit` only says that the kind is in the plan. */
  allowances: Record<Tier, { limit: number; left: number }>;
  /** A paid AI plan: there is no monthly count of videos, the AI credit is the limit. */
  byCredit?: boolean;
  /** The paid-failure fence (limits.ts): videos that failed today after their voice was paid, and how many stop the day. Not a count of videos made. */
  today: { used: number; max: number };
  /** Whether optional AI work goes on: its part of the allowance is not used up, or else a top-up balance pays (the engine's own gate). */
  aiOpen: boolean;
}): AutoHold | null {
  if ((i.mode !== "DRAFT" && i.mode !== "PUBLISH") || !i.due) return null;
  if (i.paused) return "paused";
  if (!i.hasVoice) return "voice";
  // The tier follows the plan, as the card and the engine do: a plan with Opus videos has no Haiku ones, and the others the other way round.
  const tier: Tier = i.allowances[i.tier].limit > 0 ? i.tier : i.allowances.PRO.limit > 0 ? "PRO" : "LITE";
  const none = i.allowances[tier].left <= 0;
  if (none && !i.byCredit) return "allowance";
  if (i.today.used >= i.today.max) return "daily";
  // With no count, nothing left means the credit does not cover a video: the same reason as a used-up AI part, and the same way on.
  if (!i.aiOpen || none) return "ai";
  return null;
}
