// A workspace's AI allowance: per calendar month, or per payment while a bought AI plan's period runs (period.ts). Every model
// call made for a workspace names it (a `Meter`); before the call the allowance is checked and the model chosen (Opus only while
// the plan's Opus part lasts, else Haiku, else nothing), and after it the cost is added. Kept in the `Usage` table, keyed by the
// workspace id, in micro-dollars at the assumed list prices.
//
// Optional work (smart replies, captions, analyses, videos, the chat) uses OPTIONAL_SHARE of the allowance, essential work
// (reading buyers' messages and orders) all of it. Where a call's part ends, a top-up balance (credit.ts) keeps Haiku calls going;
// it is charged at cost plus the top-up margin and never goes below zero. What the balance paid is NOT counted in the allowance
// (a plan bought or renewed afterwards must be whole): it is kept apart, under CREDIT_PAID.
//
// The allowance is the workspace's, not each connected account's: see tenantLimits (plans.ts).

import { db } from "@/lib/db";
import { monthKey } from "@/lib/billing/month";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { creditCharge, creditOf } from "./credit";
import { aiPeriodOf, PERIOD_CARRY, PERIOD_CREDIT, PERIOD_OPUS, PERIOD_TOTAL, type AiPeriod } from "./period";
import { addTrialSpend, trialSpentMicro, TRIAL_AI_CEILING_MICRO } from "@/lib/billing/free-trial";
import { deepseekMicroUsd, microUsd, OPENROUTER_FEE, opusAvailable, type AiTier } from "./models";
import { OPTIONAL_SHARE } from "./optional-share";

export interface Meter {
  /** The workspace (tenant) the call is for. */
  scope: string;
  /**
   * A call made inside the Free trial's AI replies (src/lib/billing/free-trial.ts): Haiku only, paid from the trial's own
   * fence (TRIAL.aiCeilingUsd) and never counted against the monthly allowance or the top-up balance.
   */
  trial?: boolean;
  /**
   * Work that must go on (labelling a buyer's message, reading an order, the owner's own question): it may use the whole allowance,
   * and the top-up balance pays only past its end. Left out, the call is optional: it may use OPTIONAL_SHARE of the allowance, and
   * from there on the balance pays, so the reserved rest stays for the essential work. It is said here, on the meter, so that the
   * check before a call (chooseTier) and the booking after it always follow the same line.
   */
  essential?: boolean;
}

export const TOTAL = "ai_micro";
const OPUS = "ai_micro_opus";
/** The month's cost (micro-dollars) that the top-up balance really paid. A refund gives from it back to the balance first. */
export const CREDIT_PAID = "ai_micro_credit";

/** The allowance, or a share of it, in whole micro-dollars (plans summed as dollars leave float noise; the counters are integers). */
export const lineMicro = (aiUsd: number, share = 1): number => Math.round(Math.round(aiUsd * 1e6) * share);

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

// Defined in its own file so that pure modules (billing/units.ts, the pricing pages) can use it without the database.
export { OPTIONAL_SHARE };

export interface Spent {
  total: number;
  opus: number;
}

export async function spentOf(scope: string, month = monthKey()): Promise<Spent> {
  const rows = await db.usage.findMany({ where: { tenantId: scope, month, metric: { in: [TOTAL, OPUS] } }, select: { metric: true, count: true } });
  const by = new Map(rows.map((r) => [r.metric, r.count]));
  return { total: by.get(TOTAL) ?? 0, opus: by.get(OPUS) ?? 0 };
}

/** Everything the workspace's calls cost this month, in micro-dollars: what is counted in the allowance and what the top-up balance paid. */
export async function monthCostMicro(scope: string): Promise<number> {
  const rows = await db.usage.findMany({ where: { tenantId: scope, month: monthKey(), metric: { in: [TOTAL, CREDIT_PAID] } }, select: { metric: true, count: true } });
  return rows.reduce((sum, r) => sum + r.count, 0);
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
 * rows too. `opus` left out: not an Opus call. `credit` is what the top-up balance paid. `taken`: the total is already on the
 * counter that decides (allowanceRow), because a render takes its place there before it is made (render-spend.ts).
 */
export async function addSpend(scope: string, period: AiPeriod | null, s: { total: number; opus?: number; credit: number; taken?: boolean }): Promise<void> {
  const month = monthKey();
  const decides = s.taken ? undefined : s.total;
  const rows: [string, string, number | undefined][] = [
    [month, TOTAL, period ? s.total : decides],
    [month, OPUS, s.opus],
    [month, CREDIT_PAID, s.credit || undefined],
  ];
  if (period) rows.push([period.key, PERIOD_TOTAL, decides], [period.key, PERIOD_OPUS, s.opus], [period.key, PERIOD_CREDIT, s.credit || undefined]);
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

/** The one counter that decides how much of the allowance is used: the paid period's, else the calendar month's. */
export const allowanceRow = (scope: string, period: AiPeriod | null): { tenantId: string; month: string; metric: string } =>
  period ? { tenantId: scope, month: period.key, metric: PERIOD_TOTAL } : { tenantId: scope, month: monthKey(), metric: TOTAL };

export interface Allowance {
  usedUsd: number;
  totalUsd: number;
  opusUsedUsd: number;
  opusUsd: number;
  /** 0 to 100, of the whole allowance. */
  percent: number;
  /** 0 to 100, of the part the optional features may use. */
  optionalPercent: number;
  /** The top-up balance in USD: it pays where a call's part of the allowance ends. */
  creditUsd: number;
  /** Whether optional work (smart replies, captions, analyses, the chat) goes on now: its part of the allowance, or else the balance. */
  optionalOpen: boolean;
  /** Whether essential work (reading buyers' messages and orders) goes on now: the allowance, or else the balance. */
  essentialOpen: boolean;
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
    optionalOpen: b.spent.total < lineMicro(b.aiUsd, OPTIONAL_SHARE) || creditUsd > 0,
    essentialOpen: b.spent.total < lineMicro(b.aiUsd) || creditUsd > 0,
    perPayment: !!b.period,
    startsAgain: b.period?.end ?? nextMonth(),
  };
}

/**
 * The tier a call may use: the one asked for if the plan has it and its part of the allowance is not
 * used up, else Haiku, else null (the caller falls back to its rules). An essential meter may use
 * the whole allowance, an optional one OPTIONAL_SHARE of it; past that the top-up balance pays for both.
 */
export async function chooseTier(meter: Meter, wanted: AiTier): Promise<AiTier | null> {
  // The Free trial's replies have their own fence and never Opus; the allowance is not looked at.
  if (meter.trial) return (await trialSpentMicro(meter.scope)) < TRIAL_AI_CEILING_MICRO ? "haiku" : null;
  const { aiUsd, aiOpusUsd, spent: s } = await budgetOf(meter.scope);
  // Past its part of the allowance a call goes on only when a top-up balance pays for it, with Haiku (never Opus). What an
  // optional call leaves of the allowance stays for the essential work.
  if (s.total >= partOf(meter, aiUsd)) return (await creditOf(meter.scope)) > 0 ? "haiku" : null;
  if (wanted === "opus" && opusAvailable() && aiOpusUsd > 0 && s.opus < aiOpusUsd * 1e6) return "opus";
  return "haiku";
}

/** How far into the allowance this meter's calls may go, in micro-dollars: all of it, or the optional share. */
const partOf = (meter: Meter, aiUsd: number): number => lineMicro(aiUsd, meter.essential ? 1 : OPTIONAL_SHARE);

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

/**
 * Adds one call's cost. Two calls at once can both pass the check; one call over is accepted. `deepseek`: the DeepSeek model that
 * answered; the call is priced at DeepSeek's own price and counted on the same rows as the tier (Haiku, never Opus).
 */
export async function recordSpend(meter: Meter, tier: AiTier, tokensIn: number, tokensOut: number, deepseek?: string): Promise<number> {
  return book(meter, deepseek ? deepseekMicroUsd(deepseek, tokensIn, tokensOut) : microUsd(tier, tokensIn, tokensOut), tier === "opus");
}

/**
 * Adds the real cost (USD, as the provider billed it: OpenRouter's usage.cost) of one call. Counted in micro-dollars, rounded
 * up and never 0; the call's part of the allowance is spent first and what goes past it comes off the top-up balance at cost plus the margin.
 * `openrouter`: the figure is OpenRouter's, which leaves out its fee on the credit (models.ts OPENROUTER_FEE): it is added here.
 */
export async function recordCostUsd(meter: Meter, costUsd: number, from: { openrouter?: boolean } = {}): Promise<number> {
  const usd = Number.isFinite(costUsd) ? Math.max(0, costUsd) : 0;
  const micro = from.openrouter ? usd * (1 + OPENROUTER_FEE) * 1e6 - 1e-6 : usd * 1e6;
  return book(meter, Math.max(1, Math.ceil(micro)), false);
}

async function book(meter: Meter, cost: number, opus: boolean): Promise<number> {
  if (meter.trial) {
    await addTrialSpend(meter.scope, cost);
    return cost;
  }
  // The call's part of the allowance is spent first; only what goes past it is charged to the top-up balance.
  const budget = await budgetOf(meter.scope);
  const overflow = cost - Math.min(cost, Math.max(0, partOf(meter, budget.aiUsd) - budget.spent.total));
  const charge = creditCharge(overflow / 1e6);
  const taken = overflow > 0 ? await takeUpTo(meter.scope, charge) : 0;
  // The micro-dollars the balance really paid (rounded down, so a refund never gives more than was taken).
  const paid = taken >= charge ? overflow : Math.floor((taken / creditCharge(1)) * 1e6);
  // What the balance did not pay stays counted in the allowance: no cost is ever left out of the books.
  const counted = cost - paid;
  await addSpend(meter.scope, budget.period, { total: counted, opus: opus ? counted : undefined, credit: paid });
  return cost;
}
