// A workspace's monthly AI allowance. Every model call made for a workspace names it (a `Meter`);
// before the call the allowance is checked and the model chosen (Opus only while the plan's Opus
// part lasts, else Haiku, else nothing), and after it the cost is added. Kept in the `Usage` table,
// keyed by the workspace id, in micro-dollars at the assumed list prices.
//
// When the monthly allowance is used up, a top-up balance (credit.ts) keeps Haiku calls going; it is
// charged at cost plus the top-up margin and never goes below zero.
//
// The allowance is the workspace's, not each connected account's: see tenantLimits (plans.ts).

import { db } from "@/lib/db";
import { monthKey } from "@/lib/billing/month";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { creditCharge, creditOf, spendCredit } from "./credit";
import { addTrialSpend, trialSpentMicro, TRIAL_AI_CEILING_MICRO } from "@/lib/billing/free-trial";
import { microUsd, opusAvailable, type AiTier } from "./models";

export interface Meter {
  /** The workspace (tenant) the call is for. */
  scope: string;
  /**
   * A call made inside the Free trial's AI replies (src/lib/billing/free-trial.ts): Haiku only, paid from the trial's own
   * fence (TRIAL.aiCeilingUsd) and never counted against the monthly allowance or the top-up balance.
   */
  trial?: boolean;
  /**
   * Every call on this meter is an optional one (the chat). Past OPTIONAL_SHARE it may still go on, Haiku only, paid from the
   * top-up balance alone (the welcome gift and bought packs): what the balance pays is not counted in the allowance, so the reserved
   * rest stays for the essential work. Without it an optional call stops at OPTIONAL_SHARE whatever the balance.
   */
  creditPastShare?: boolean;
}

export const TOTAL = "ai_micro";
const OPUS = "ai_micro_opus";

/**
 * The share of the allowance that the features which can wait (smart replies, captions, analyses,
 * videos) may use. The rest is kept for the work that must go on: labelling buyers' messages and
 * reading order details, so a busy month never leaves buyers unanswered.
 */
export const OPTIONAL_SHARE = 0.7;

export interface Spent {
  total: number;
  opus: number;
}

export async function spentOf(scope: string, month = monthKey()): Promise<Spent> {
  const rows = await db.usage.findMany({ where: { tenantId: scope, month, metric: { in: [TOTAL, OPUS] } }, select: { metric: true, count: true } });
  const by = new Map(rows.map((r) => [r.metric, r.count]));
  return { total: by.get(TOTAL) ?? 0, opus: by.get(OPUS) ?? 0 };
}

export interface Allowance {
  usedUsd: number;
  totalUsd: number;
  opusUsedUsd: number;
  opusUsd: number;
  /** 0 to 100, of the whole allowance. */
  percent: number;
  /** 0 to 100, of the part the optional features may use. */
  optionalPercent: number;
  /** The top-up balance in USD (spent only after the monthly allowance). */
  creditUsd: number;
}

export async function allowanceOf(meter: Meter): Promise<Allowance> {
  const [limit, s, creditUsd] = await Promise.all([limitsOf(meter.scope), spentOf(meter.scope), creditOf(meter.scope)]);
  const usedUsd = s.total / 1e6;
  const pct = (used: number, cap: number) => (cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 100);
  return {
    usedUsd,
    totalUsd: limit.aiUsd,
    opusUsedUsd: s.opus / 1e6,
    opusUsd: limit.aiOpusUsd,
    percent: pct(usedUsd, limit.aiUsd),
    optionalPercent: pct(usedUsd, limit.aiUsd * OPTIONAL_SHARE),
    creditUsd,
  };
}

/**
 * The tier a call may use: the one asked for if the plan has it and its part of the allowance is not
 * used up, else Haiku, else null (the caller falls back to its rules). An `essential` call may use
 * the whole allowance; an optional one stops at OPTIONAL_SHARE of it.
 */
export async function chooseTier(meter: Meter, wanted: AiTier, opts: { essential?: boolean } = {}): Promise<AiTier | null> {
  // The Free trial's replies have their own fence and never Opus; the monthly allowance is not looked at.
  if (meter.trial) return (await trialSpentMicro(meter.scope)) < TRIAL_AI_CEILING_MICRO ? "haiku" : null;
  const [limit, s] = await Promise.all([limitsOf(meter.scope), spentOf(meter.scope)]);
  const full = limit.aiUsd * 1e6;
  const cap = full * (opts.essential ? 1 : OPTIONAL_SHARE);
  if (s.total >= cap) {
    // Only when the whole allowance is spent does a top-up balance, if any, pay for Haiku (never Opus).
    // Past the optional share but under the whole allowance an optional call stops: that part is kept
    // for the essential work, whatever the balance. A creditPastShare meter's call goes on when the balance pays for it.
    const balancePays = s.total >= full || (!opts.essential && meter.creditPastShare === true);
    return balancePays && (await creditOf(meter.scope)) > 0 ? "haiku" : null;
  }
  if (wanted === "opus" && opusAvailable() && limit.aiOpusUsd > 0 && s.opus < limit.aiOpusUsd * 1e6) return "opus";
  return "haiku";
}

/** Adds one call's cost. Two calls at once can both pass the check; one call over is accepted. */
export async function recordSpend(meter: Meter, tier: AiTier, tokensIn: number, tokensOut: number): Promise<number> {
  return book(meter, microUsd(tier, tokensIn, tokensOut), tier === "opus");
}

/**
 * Adds the real cost (USD, as the provider billed it: OpenRouter's usage.cost) of one call. Counted in micro-dollars, rounded
 * up and never 0; the allowance is spent first and what goes past it comes off the top-up balance at cost plus the margin.
 */
export async function recordCostUsd(meter: Meter, costUsd: number): Promise<number> {
  return book(meter, Math.max(1, Math.ceil((Number.isFinite(costUsd) ? Math.max(0, costUsd) : 0) * 1e6)), false);
}

async function book(meter: Meter, cost: number, opus: boolean): Promise<number> {
  if (meter.trial) {
    await addTrialSpend(meter.scope, cost);
    return cost;
  }
  const month = monthKey();
  // The allowance is spent first; only what goes past it is charged to the top-up balance.
  const [limit, before] = await Promise.all([limitsOf(meter.scope), spentOf(meter.scope, month)]);
  // A creditPastShare call is paid by the balance past the optional share, and that part is not counted in the allowance.
  const line = limit.aiUsd * 1e6 * (meter.creditPastShare ? OPTIONAL_SHARE : 1);
  const overflow = cost - Math.min(cost, Math.max(0, line - before.total));
  const counted = meter.creditPastShare ? cost - overflow : cost;
  const bump = (metric: string) =>
    db.usage.upsert({
      where: { tenantId_month_metric: { tenantId: meter.scope, month, metric } },
      create: { tenantId: meter.scope, month, metric, count: counted },
      update: { count: { increment: counted } },
    });
  await Promise.all([bump(TOTAL), ...(opus ? [bump(OPUS)] : []), ...(overflow > 0 ? [spendCredit(meter.scope, creditCharge(overflow / 1e6))] : [])]);
  return cost;
}
