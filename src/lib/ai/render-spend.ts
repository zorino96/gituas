// What a render costs, taken out of the AI credit of a workspace on a paid Gituas AI plan: an AI video (voice and
// storage), an AI picture and a buyer voice note read. It follows the AI plan's normal order (src/lib/ai/meter.ts):
// the optional share of the allowance first (meter.ts budgetOf), then the top-up balance at cost plus the top-up margin
// (credit.ts), never below zero.
//
// Only a workspace with a paid AI plan spends credit on renders, and there the credit is the only limit: such a plan has no
// counts (plans.ts AI_TIER_CAPS), so a render takes its place in the allowance in one step before it is made. A workspace on a
// legacy store plan, a lapsed or Free plan, or a test account (UNLIMITED) is left exactly as it was: its renders are limited by
// counts only, and its economics are the store plan's (src/lib/billing/economics.ts).
//
// Reading the plan never throws: a failure reads as "not an AI-plan workspace", so no render is ever blocked by it. A charge
// that cannot be written on a paid AI plan refuses the render (refused), because such a plan has no count that would stop free ones.

import { db } from "@/lib/db";
import { monthKey } from "@/lib/billing/month";
import { RENDER_USD } from "@/lib/billing/economics";
import { aiPlanOf, plansOf } from "@/lib/shop/tenant-plans";
import { addCredit, creditCharge, creditOf } from "./credit";
import { addSpend, allowanceRow, budgetOf, CREDIT_PAID, lineMicro, OPTIONAL_SHARE, takeCredit, TOTAL } from "./meter";
import { aiPeriodOf, PERIOD_CREDIT, PERIOD_TOTAL, periodKey } from "./period";

export type RenderKind = keyof typeof RENDER_USD;

const micro = (usd: number): number => Math.round(usd * 1e6);

/** Whether this workspace's renders are paid out of its AI credit: a paid AI plan, and not a test account. */
export async function rendersSpendCredit(scope: string): Promise<boolean> {
  try {
    if (!(await aiPlanOf(scope))) return false;
    return !(await plansOf(scope)).includes("UNLIMITED");
  } catch {
    return false;
  }
}

/** What the allowance pays of a render that costs `cost`, with `spent` counted so far: all of it (up to the allowance's end) while the optional share is not used up, else nothing. All in micro-dollars. */
const allowancePart = (aiUsd: number, spent: number, cost: number): number =>
  spent < lineMicro(aiUsd, OPTIONAL_SHARE) ? Math.max(0, Math.min(cost, lineMicro(aiUsd) - spent)) : 0;

/**
 * Whether a render of `costUsd` fits, and how much of it the top-up balance would pay (in USD, with the margin).
 * Pure, so the rule is tested without a database. Like an optional text call (chooseTier) a render uses
 * OPTIONAL_SHARE of the allowance, which keeps the rest for the work that must go on; from there on the top-up
 * balance pays, and a balance that cannot cover its part refuses the whole render.
 */
export function decideRenderCharge(i: { allowanceUsd: number; spentMicro: number; creditUsd: number; costUsd: number }): { ok: true; creditUsd: number } | { ok: false } {
  const cost = micro(i.costUsd);
  const rest = cost - allowancePart(i.allowanceUsd, i.spentMicro, cost);
  const creditUsd = rest > 0 ? creditCharge(rest / 1e6) : 0;
  return creditUsd > i.creditUsd + 1e-9 ? { ok: false } : { ok: true, creditUsd };
}

/** How many renders of `costUsd` fit one after the other by the rule above: those the allowance pays, then those the balance pays. Pure. */
export function countRenders(i: { allowanceUsd: number; spentMicro: number; creditUsd: number; costUsd: number }): number {
  const cost = micro(i.costUsd);
  if (cost <= 0) return 0;
  let fromAllowance = Math.ceil(Math.max(0, lineMicro(i.allowanceUsd, OPTIONAL_SHARE) - i.spentMicro) / cost);
  let credit = Math.max(0, i.creditUsd);
  // The last of them may reach past the allowance's end: the balance pays that part, or it is not made.
  const past = i.spentMicro + fromAllowance * cost - lineMicro(i.allowanceUsd);
  if (fromAllowance > 0 && past > 0) {
    const part = creditCharge(past / 1e6);
    if (part > credit + 1e-9) fromAllowance--;
    else credit -= part;
  }
  return fromAllowance + Math.floor((credit + 1e-9) / creditCharge(cost / 1e6));
}

/**
 * How many renders of this kind the workspace's AI credit still pays for (about: a video's script is a small text call on top).
 * Null for a workspace whose renders are not paid out of its credit: there the plan's counts are the limit.
 */
export async function rendersLeft(scope: string, kind: RenderKind): Promise<number | null> {
  if (!(await rendersSpendCredit(scope))) return null;
  const [budget, creditUsd] = await Promise.all([budgetOf(scope), creditOf(scope)]);
  return countRenders({ allowanceUsd: budget.aiUsd, spentMicro: budget.spent.total, creditUsd, costUsd: RENDER_USD[kind] });
}

export type RenderCharge = { ok: true; charged: boolean } | { ok: false };

/**
 * Takes one render's cost out of the workspace's credit, when the workspace is on a paid AI plan. `charged` says whether
 * anything was taken (false for every other workspace: nothing to give back later). `ok: false` means the credit cannot
 * cover it: the caller refuses with its limit message. Both parts are taken in one step each (takeAllowance, takeCredit), so
 * renders started together never spend the same money twice: the ones there is no money for are refused.
 */
export async function chargeRender(scope: string, kind: RenderKind): Promise<RenderCharge> {
  if (!(await rendersSpendCredit(scope))) return { ok: true, charged: false };
  return chargeAllowance(scope, RENDER_USD[kind]).catch(refused);
}

/** A charge that could not be written: no render, rather than one that is in no books (some callers read an error as free). */
function refused(e: unknown): RenderCharge {
  console.error("[render-spend] the charge failed:", e instanceof Error ? e.name : "failed");
  return { ok: false };
}

/**
 * Takes a render's part out of the allowance (allowancePart) and says how much it was, in micro-dollars. The counter is raised only
 * while that part still fits, in the same statement, so of many renders started together only those there is room for get one.
 */
async function takeAllowance(row: { tenantId: string; month: string; metric: string }, aiUsd: number, cost: number): Promise<number> {
  // The counter must be there to be raised on a condition.
  await db.usage.upsert({ where: { tenantId_month_metric: row }, create: { ...row, count: 0 }, update: { count: { increment: 0 } }, select: { count: true } });
  for (let attempt = 0; attempt < 25; attempt++) {
    const at = (await db.usage.findUnique({ where: { tenantId_month_metric: row }, select: { count: true } }))?.count ?? 0;
    const part = allowancePart(aiUsd, at, cost);
    if (part <= 0) return 0;
    const done = await db.usage.updateMany({
      where: { ...row, count: { lt: lineMicro(aiUsd, OPTIONAL_SHARE), lte: lineMicro(aiUsd) - part } },
      data: { count: { increment: part } },
    });
    if (done.count === 1) return part;
  }
  return 0;
}

/**
 * Takes `costUsd` out of ANY workspace's AI allowance by the same rule as a render (decideRenderCharge: the optional share of the
 * allowance, then only the top-up balance pays, never below zero). Used for a cost that is not counted any other way on any plan (an AI voice
 * note sent to a customer): a workspace with no allowance and no balance is refused, so it is never free. `charged` is always true
 * when ok.
 */
export async function chargeAllowance(scope: string, costUsd: number): Promise<RenderCharge> {
  const [budget, credit] = await Promise.all([budgetOf(scope), creditOf(scope)]);
  const d = decideRenderCharge({ allowanceUsd: budget.aiUsd, spentMicro: budget.spent.total, creditUsd: credit, costUsd });
  if (!d.ok) return { ok: false };
  // The numbers above may have moved since they were read (renders started together): each part is taken in one step of its own,
  // and what the allowance did not pay the balance pays, or everything goes back and the render is refused.
  const cost = micro(costUsd);
  const row = allowanceRow(scope, budget.period);
  const part = await takeAllowance(row, budget.aiUsd, cost);
  const rest = cost - part;
  const charge = creditCharge(rest / 1e6);
  if (rest > 0 && !(await takeCredit(scope, charge))) {
    await takeCounted(scope, row.month, row.metric, part);
    return { ok: false };
  }
  try {
    // What the balance paid is not counted in the allowance (meter.ts).
    await addSpend(scope, budget.period, { total: part, credit: rest, taken: true });
  } catch (e) {
    await takeCounted(scope, row.month, row.metric, part);
    if (rest > 0) await addCredit(scope, charge);
    throw e;
  }
  return { ok: true, charged: true };
}

/** What a story's voice costs over an ad's: the part a store plan's video count was not priced at. */
export const STORY_EXTRA_USD = RENDER_USD.story - RENDER_USD.video;

/** A test account (UNLIMITED) pays for nothing. A plan that cannot be read counts as one, so no video is blocked by the read. */
async function testAccount(scope: string): Promise<boolean> {
  try {
    return (await plansOf(scope)).includes("UNLIMITED");
  } catch {
    return true;
  }
}

/**
 * What one video takes out of the AI allowance. On a paid AI plan: the whole render (an ad, or a story at about twice the voice).
 * On a store plan the video count already pays for an ad's voice, so an ad takes nothing and a story takes only its extra voice
 * (STORY_EXTRA_USD): every story is paid for, on every plan. `ok: false` means what is left cannot cover it.
 * `byCredit`: the caller read a plan with no count of videos. When the plan cannot be read again here nothing is taken and the answer says so
 * ("not charged", which such a caller refuses): a story must not go through for its extra voice alone.
 */
export async function chargeVideoRender(scope: string, story: boolean, byCredit = false): Promise<RenderCharge> {
  if (await rendersSpendCredit(scope)) return chargeAllowance(scope, RENDER_USD[story ? "story" : "video"]).catch(refused);
  if (byCredit || !story || (await testAccount(scope))) return { ok: true, charged: false };
  return chargeAllowance(scope, STORY_EXTRA_USD);
}

/** Gives back what chargeVideoRender took for a video that never came out. Never throws. */
export async function refundVideoRender(scope: string, story: boolean, at: Date = new Date()): Promise<void> {
  try {
    if (await rendersSpendCredit(scope)) return await refundAllowance(scope, RENDER_USD[story ? "story" : "video"], at);
    if (!story || (await testAccount(scope))) return;
    await refundAllowance(scope, STORY_EXTRA_USD, at);
  } catch {
    /* as refundAllowance */
  }
}

/**
 * Gives a render's cost back (it never came out and nothing was billed to us), to the month or period it was charged in.
 * What went past the allowance is given back to the top-up balance first, at what it was charged.
 */
export async function refundRender(scope: string, kind: RenderKind, at: Date = new Date()): Promise<void> {
  try {
    if (!(await rendersSpendCredit(scope))) return;
    await refundAllowance(scope, RENDER_USD[kind], at);
  } catch {
    /* as below */
  }
}

/**
 * Takes up to `wanted` off one counter and says how much was really taken. Never below zero, and the update only
 * happens while that much is still there, so two refunds at once cannot take the same micro-dollars.
 */
async function takeCounted(scope: string, month: string, metric: string, wanted: number): Promise<number> {
  for (let attempt = 0; wanted > 0 && attempt < 10; attempt++) {
    const rows = await db.usage.findMany({ where: { tenantId: scope, month, metric: { in: [metric] } }, select: { metric: true, count: true } });
    const take = Math.min(wanted, rows[0]?.count ?? 0);
    if (take <= 0) return 0;
    const done = await db.usage.updateMany({ where: { tenantId: scope, month, metric, count: { gte: take } }, data: { count: { decrement: take } } });
    if (done.count === 1) return take;
  }
  return 0;
}

/** The paid period that was running at `at`: the latest one that had started by then (its counter is there from the payment on). */
async function periodKeyAt(scope: string, at: Date): Promise<string | undefined> {
  const rows = await db.usage.findMany({ where: { tenantId: scope, metric: { in: [PERIOD_TOTAL, PERIOD_CREDIT] } }, select: { month: true } });
  return rows.map((r) => r.month).filter((m) => m <= periodKey(at)).sort().at(-1);
}

/**
 * Gives back what chargeAllowance took (the call it paid for was never made or failed before the provider billed it). What the
 * top-up balance paid goes back to the balance first, the rest comes off the allowance counter. `at` is when it was charged:
 * inside the running paid period the period's rows are corrected with the month's; from before it (a renewal while the call ran),
 * the balance gets back what it paid then and only the month's record is corrected, so a new allowance is never enlarged by an old
 * charge. Never throws.
 */
export async function refundAllowance(scope: string, costUsd: number, at: Date = new Date()): Promise<void> {
  try {
    const month = monthKey(at);
    const cost = micro(costUsd);
    const period = await aiPeriodOf(scope);
    if (period && at.getTime() < period.start.getTime()) {
      const before = await periodKeyAt(scope, at);
      const paid = before ? await takeCounted(scope, before, PERIOD_CREDIT, cost) : 0;
      if (paid > 0) await addCredit(scope, creditCharge(paid / 1e6));
      await takeCounted(scope, month, TOTAL, cost - paid);
      return;
    }
    const toBalance = period ? await takeCounted(scope, period.key, PERIOD_CREDIT, cost) : await takeCounted(scope, month, CREDIT_PAID, cost);
    if (toBalance > 0) {
      await addCredit(scope, creditCharge(toBalance / 1e6));
      // The month's row of what the balance paid goes down too, or it would be given back again once the period is over.
      if (period) await takeCounted(scope, month, CREDIT_PAID, toBalance);
    }
    if (period) await takeCounted(scope, period.key, PERIOD_TOTAL, cost - toBalance);
    await takeCounted(scope, month, TOTAL, cost - toBalance);
  } catch {
    /* a refund that cannot be written is a few cents the customer keeps spent; never break the caller */
  }
}
