// The stretch one payment of the Gituas AI plan opened (Tenant.gituasPeriodStart and gituasPeriodEnd). A paid plan lasts 30 days
// and nearly always touches two calendar months, so counting its allowance by month let one payment use two of them: inside a
// period the allowance is counted from the payment on. A plan given by hand has no period and follows the calendar month, and so
// does a workspace that also holds an older shop plan (src/lib/billing/what-paying-does.ts).
//
// The calendar counters (ai_micro, ai_micro_opus) are still written for every workspace: they are the record of what it cost us.
// The period's own rows sit in Usage under month = periodKey with their own names, so no reader of ai_micro sees them twice.

import { db } from "@/lib/db";
import { aiPlanInForce } from "@/lib/shop/plans";

export const PERIOD_TOTAL = "ai_period_micro";
export const PERIOD_OPUS = "ai_period_micro_opus";
/** What the top-up balance paid inside the period (a refund gives from it back first). */
export const PERIOD_CREDIT = "ai_period_credit";
/** What was left unused of the allowance before a change of plan, added to this one (micro-dollars). */
export const PERIOD_CARRY = "ai_period_carry";
/**
 * When the time a payment paid for ends, in whole minutes since 1970. A change of plan converts the days left, so it can be months away.
 * It stays here when the tenant's own columns have moved on to the next payment: what a partner earned is worked out from it.
 */
export const PERIOD_END = "ai_period_end";

export interface AiPeriod {
  /** What the period's rows are kept under, in Usage.month. */
  key: string;
  start: Date;
  end: Date;
}

export interface PeriodRow {
  gituasPlan: string | null;
  gituasPaidUntil: Date | null;
  gituasPeriodStart?: Date | null;
  gituasPeriodEnd?: Date | null;
}

export const periodKey = (start: Date): string => "p" + start.toISOString();

/** The period of a workspace row at `now`, or null: no AI plan in force, or none that a payment opened and that still runs. */
export function periodInForce(row: PeriodRow | null | undefined, now: Date = new Date()): AiPeriod | null {
  if (!row || !aiPlanInForce(row, now.getTime())) return null;
  const { gituasPeriodStart: start, gituasPeriodEnd: end } = row;
  if (!start || !end || start.getTime() > now.getTime() || end.getTime() < now.getTime()) return null;
  return { key: periodKey(start), start, end };
}

/** The same, read from the database. Any failure reads as no period, so the allowance is then counted by calendar month. */
export async function aiPeriodOf(tenantId: string, now: Date = new Date()): Promise<AiPeriod | null> {
  try {
    const row = await db.tenant.findUnique({ where: { id: tenantId }, select: { gituasPlan: true, gituasPaidUntil: true, gituasPeriodStart: true, gituasPeriodEnd: true } });
    return periodInForce(row, now);
  } catch {
    return null;
  }
}
