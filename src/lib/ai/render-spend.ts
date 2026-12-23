// What a render costs, taken out of the AI credit of a workspace on a paid Gituas AI plan: an AI video (voice and
// storage), an AI picture and a buyer voice note read. It follows the AI plan's normal order (src/lib/ai/meter.ts):
// the monthly allowance first, then the top-up balance at cost plus the top-up margin (credit.ts), never below zero.
//
// Only a workspace with a paid AI plan spends credit on renders. A workspace on a legacy store plan, a lapsed or Free
// plan, or a test account (UNLIMITED) is left exactly as it was: its renders are limited by counts only, and its
// economics are the store plan's (src/lib/billing/economics.ts).
//
// Never throws: any failure to read the plan reads as "not an AI-plan workspace", so no render is ever blocked by it.

import { db } from "@/lib/db";
import { monthKey } from "@/lib/billing/month";
import { RENDER_USD } from "@/lib/billing/economics";
import { aiPlanOf, limitsOf, plansOf } from "@/lib/shop/tenant-plans";
import { addCredit, creditCharge, creditOf } from "./credit";
import { CREDIT_PAID, OPTIONAL_SHARE, spentOf, takeCredit, TOTAL } from "./meter";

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

/**
 * Whether a render of `costUsd` fits, and how much of it the top-up balance would pay (in USD, with the margin).
 * Pure, so the rule is tested without a database. Like an optional text call (chooseTier) a render stops at
 * OPTIONAL_SHARE of the monthly allowance, which keeps the rest for the work that must go on; only when the whole
 * allowance is spent does the top-up balance pay, and a balance that cannot cover the whole render refuses it.
 */
export function decideRenderCharge(i: { allowanceUsd: number; spentMicro: number; creditUsd: number; costUsd: number }): { ok: true; creditUsd: number } | { ok: false } {
  const full = micro(i.allowanceUsd);
  const cost = micro(i.costUsd);
  let fromAllowance = 0;
  if (i.spentMicro < full) {
    if (i.spentMicro >= full * OPTIONAL_SHARE) return { ok: false };
    fromAllowance = Math.min(cost, full - i.spentMicro);
  }
  const overflow = cost - fromAllowance;
  const creditUsd = overflow > 0 ? creditCharge(overflow / 1e6) : 0;
  return creditUsd > i.creditUsd + 1e-9 ? { ok: false } : { ok: true, creditUsd };
}

export type RenderCharge = { ok: true; charged: boolean } | { ok: false };

/**
 * Takes one render's cost out of the workspace's credit, when the workspace is on a paid AI plan. `charged` says whether
 * anything was taken (false for every other workspace: nothing to give back later). `ok: false` means the credit cannot
 * cover it: the caller refuses with its existing limit message. Two renders at once can both pass the check; the balance
 * part is taken only when all of it is there (takeCredit), so the second is refused if the first used the balance up.
 */
export async function chargeRender(scope: string, kind: RenderKind): Promise<RenderCharge> {
  if (!(await rendersSpendCredit(scope))) return { ok: true, charged: false };
  return chargeAllowance(scope, RENDER_USD[kind]);
}

/**
 * Takes `costUsd` out of ANY workspace's AI allowance by the same rule as a render (decideRenderCharge: stops at the optional share,
 * then only the top-up balance pays, never below zero). Used for a cost that is not counted any other way on any plan (an AI voice
 * note sent to a customer): a workspace with no allowance and no balance is refused, so it is never free. `charged` is always true
 * when ok.
 */
export async function chargeAllowance(scope: string, costUsd: number): Promise<RenderCharge> {
  const [limit, spent, credit] = await Promise.all([limitsOf(scope), spentOf(scope), creditOf(scope)]);
  const d = decideRenderCharge({ allowanceUsd: limit.aiUsd, spentMicro: spent.total, creditUsd: credit, costUsd });
  if (!d.ok) return { ok: false };
  const cost = micro(costUsd);
  // What the balance pays is not counted in the allowance (meter.ts). It is taken first, so a refused render counts nothing.
  const overflow = d.creditUsd > 0 ? cost - Math.max(0, Math.min(cost, micro(limit.aiUsd) - spent.total)) : 0;
  if (overflow > 0 && !(await takeCredit(scope, d.creditUsd))) return { ok: false };
  const month = monthKey();
  const bump = (metric: string, count: number) =>
    db.usage.upsert({
      where: { tenantId_month_metric: { tenantId: scope, month, metric } },
      create: { tenantId: scope, month, metric, count },
      update: { count: { increment: count } },
    });
  try {
    await bump(TOTAL, cost - overflow);
    if (overflow > 0) await bump(CREDIT_PAID, overflow);
  } catch (e) {
    if (overflow > 0) await addCredit(scope, d.creditUsd);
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
 */
export async function chargeVideoRender(scope: string, story: boolean): Promise<RenderCharge> {
  if (await rendersSpendCredit(scope)) return chargeAllowance(scope, RENDER_USD[story ? "story" : "video"]);
  if (!story || (await testAccount(scope))) return { ok: true, charged: false };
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
 * Gives a render's cost back (it never came out and nothing was billed to us), to the month it was charged in.
 * What went past the monthly allowance is given back to the top-up balance first, at what it was charged.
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
 * Takes up to `wanted` off one monthly counter and says how much was really taken. Never below zero, and the update only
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

/**
 * Gives back what chargeAllowance took (the call it paid for was never made or failed before the provider billed it). What the
 * top-up balance paid this month goes back to the balance first, the rest comes off the allowance counter. Never throws.
 */
export async function refundAllowance(scope: string, costUsd: number, at: Date = new Date()): Promise<void> {
  try {
    const month = monthKey(at);
    const cost = micro(costUsd);
    const toBalance = await takeCounted(scope, month, CREDIT_PAID, cost);
    if (toBalance > 0) await addCredit(scope, creditCharge(toBalance / 1e6));
    await takeCounted(scope, month, TOTAL, cost - toBalance);
  } catch {
    /* a refund that cannot be written is a few cents the customer keeps spent; never break the caller */
  }
}
