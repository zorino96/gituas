// A workspace's AI allowance: per calendar month, or per payment while a bought AI plan's period runs (period.ts). Every model
// call made for a workspace names it (a `Meter`); before the call the allowance is checked and the model chosen (Opus only while
// the plan's Opus part lasts, else Haiku, else nothing), and after it the cost is added. Kept in the `Usage` table, keyed by the
// workspace id, in micro-dollars at the assumed list prices.
//
// When the allowance is used up, a top-up balance (credit.ts) keeps Haiku calls going; it is
// charged at cost plus the top-up margin and never goes below zero. What the balance paid is NOT counted
// in the allowance (a plan bought or renewed afterwards must be whole): it is kept apart, under CREDIT_PAID.
//
// The allowance is the workspace's, not each connected account's: see tenantLimits (plans.ts).

import { db } from "@/lib/db";
import { monthKey } from "@/lib/billing/month";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { creditCharge, creditOf } from "./credit";
import { aiPeriodOf, PERIOD_CARRY, PERIOD_CREDIT, PERIOD_OPUS, PERIOD_TOTAL, type AiPeriod } from "./period";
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
/** The month's cost (micro-dollars) that the top-up balance really paid. A refund gives from it back to the balance first. */
export const CREDIT_PAID = "ai_micro_credit";

/** The allowance, or a share of it, in whole micro-dollars (plans summed as dollars leave float noise; the counters are integers). */
const lineMicro = (aiUsd: number, share = 1): number => Math.round(Math.round(aiUsd * 1e6) * share);

/**
 * Takes `usd` off the top-up balance only when all of it is there, in one statement: true means exactly that much was taken,
 * false means nothing was. So two calls at once never both count on the same money. Never throws.
 */
export async function takeCredit(tenantId: string, usd: number): Promise<boolean> {
  try {
    const n = await db.$executeRaw`UPDATE "Tenant" SET "aiCreditUsd" = GREATEST(0, COALESCE("aiCreditUsd", 0) - ${usd}::double precision) WHERE "id" = ${tenantId} AND COALESCE("aiCreditUsd", 0) >= ${usd}::double precision - 0.000000001`;
    return n > 0;
  } catch {
    return false;
  }
}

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

export interface Budget {
  /** The allowance in USD, with what a change of plan carried into the period. */
  aiUsd: number;
  aiOpusUsd: number;
  spent: Spent;
  /** The paid period it is counted over; null = the calendar month. */
  period: AiPeriod | null;
}

/** What every decision about the allowance reads: how much there is and how much of it is spent. */
export async function budgetOf(scope: string): Promise<Budget> {
  const [limit, period] = await Promise.all([limitsOf(scope), aiPeriodOf(scope)]);
  if (!period) return { aiUsd: limit.aiUsd, aiOpusUsd: limit.aiOpusUsd, spent: await spentOf(scope), period };
  const rows = await db.usage.findMany({ where: { tenantId: scope, month: period.key, metric: { in: [PERIOD_TOTAL, PERIOD_OPUS, PERIOD_CARRY] } }, select: { metric: true, count: true } });
  const by = new Map(rows.map((r) => [r.metric, r.count]));
  const carry = by.get(PERIOD_CARRY) ?? 0;
  const aiUsd = carry ? (lineMicro(limit.aiUsd) + carry) / 1e6 : limit.aiUsd;
  return { aiUsd, aiOpusUsd: limit.aiOpusUsd, spent: { total: by.get(PERIOD_TOTAL) ?? 0, opus: by.get(PERIOD_OPUS) ?? 0 }, period };
}

/**
 * Counts one cost: in the calendar month (the record of what the workspace cost) and, inside a paid period, in the period's own
 * rows too. `opus` left out: not an Opus call. `credit` is what the top-up balance paid.
 */
export async function addSpend(scope: string, period: AiPeriod | null, s: { total: number; opus?: number; credit: number }): Promise<void> {
  const month = monthKey();
  const rows: [string, string, number | undefined][] = [
    [month, TOTAL, s.total],
    [month, OPUS, s.opus],
    [month, CREDIT_PAID, s.credit || undefined],
  ];
  if (period) rows.push([period.key, PERIOD_TOTAL, s.total], [period.key, PERIOD_OPUS, s.opus], [period.key, PERIOD_CREDIT, s.credit || undefined]);
  await Promise.all(
    rows.map(([month, metric, count]) =>
      count === undefined
        ? null
        : db.usage.upsert({
            where: { tenantId_month_metric: { tenantId: scope, month, metric } },
            create: { tenantId: scope, month, metric, count },
            update: { count: { increment: count } },
          }),
    ),
  );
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
  /** The top-up balance in USD (spent only after the allowance). */
  creditUsd: number;
  /** True inside a paid period: the allowance belongs to that payment, not to the calendar month. */
  perPayment: boolean;
  /** When the count starts again: the end of the period, or the first of the next month (UTC). */
  startsAgain: Date;
}

const nextMonth = (now = new Date()): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

export async function allowanceOf(meter: Meter): Promise<Allowance> {
  const [b, creditUsd] = await Promise.all([budgetOf(meter.scope), creditOf(meter.scope)]);
  const usedUsd = b.spent.total / 1e6;
  const pct = (used: number, cap: number) => (cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 100);
  return {
    usedUsd,
    totalUsd: b.aiUsd,
    opusUsedUsd: b.spent.opus / 1e6,
    opusUsd: b.aiOpusUsd,
    percent: pct(usedUsd, b.aiUsd),
    optionalPercent: pct(usedUsd, b.aiUsd * OPTIONAL_SHARE),
    creditUsd,
    perPayment: !!b.period,
    startsAgain: b.period?.end ?? nextMonth(),
  };
}

/**
 * The tier a call may use: the one asked for if the plan has it and its part of the allowance is not
 * used up, else Haiku, else null (the caller falls back to its rules). An `essential` call may use
 * the whole allowance; an optional one stops at OPTIONAL_SHARE of it.
 */
export async function chooseTier(meter: Meter, wanted: AiTier, opts: { essential?: boolean } = {}): Promise<AiTier | null> {
  // The Free trial's replies have their own fence and never Opus; the allowance is not looked at.
  if (meter.trial) return (await trialSpentMicro(meter.scope)) < TRIAL_AI_CEILING_MICRO ? "haiku" : null;
  const { aiUsd, aiOpusUsd, spent: s } = await budgetOf(meter.scope);
  const full = lineMicro(aiUsd);
  const cap = lineMicro(aiUsd, opts.essential ? 1 : OPTIONAL_SHARE);
  if (s.total >= cap) {
    // Only when the whole allowance is spent does a top-up balance, if any, pay for Haiku (never Opus).
    // Past the optional share but under the whole allowance an optional call stops: that part is kept
    // for the essential work, whatever the balance. A creditPastShare meter's call goes on when the balance pays for it.
    const balancePays = s.total >= full || (!opts.essential && meter.creditPastShare === true);
    return balancePays && (await creditOf(meter.scope)) > 0 ? "haiku" : null;
  }
  if (wanted === "opus" && opusAvailable() && aiOpusUsd > 0 && s.opus < aiOpusUsd * 1e6) return "opus";
  return "haiku";
}

/**
 * Takes what a call already made costs: all of `usd`, or else what is left of the balance. Says how much was really taken,
 * which is all a later refund may give back.
 */
async function takeUpTo(tenantId: string, usd: number): Promise<number> {
  if (await takeCredit(tenantId, usd)) return usd;
  for (let attempt = 0; attempt < 3; attempt++) {
    const part = Math.min(await creditOf(tenantId), usd);
    if (!(part > 0)) return 0;
    if (await takeCredit(tenantId, part)) return part;
  }
  return 0;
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
  // The allowance is spent first; only what goes past it is charged to the top-up balance.
  const budget = await budgetOf(meter.scope);
  // A creditPastShare call is paid by the balance past the optional share, and that part is not counted in the allowance.
  const line = lineMicro(budget.aiUsd, meter.creditPastShare ? OPTIONAL_SHARE : 1);
  const overflow = cost - Math.min(cost, Math.max(0, line - budget.spent.total));
  const charge = creditCharge(overflow / 1e6);
  const taken = overflow > 0 ? await takeUpTo(meter.scope, charge) : 0;
  // The micro-dollars the balance really paid (rounded down, so a refund never gives more than was taken).
  const paid = taken >= charge ? overflow : Math.floor((taken / creditCharge(1)) * 1e6);
  // What the balance did not pay stays counted; a creditPastShare call never counts its part past the share.
  const counted = cost - (meter.creditPastShare ? overflow : paid);
  await addSpend(meter.scope, budget.period, { total: counted, opus: opus ? counted : undefined, credit: paid });
  return cost;
}
