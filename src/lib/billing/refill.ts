// The refill of a workspace's monthly quotas when a plan is paid for BEFORE its running period has ended. The AI plan's dollars are
// not part of it: each of its payments opens a period with a whole allowance of its own (src/lib/ai/period.ts). The exception is a
// workspace that also holds an older shop plan: it stays on the calendar month, so they are refilled here as before.
//
// Why it exists: the counters in `Usage` are kept per calendar month, so paying early used to change only paid-until and a
// subscriber who had used the month's allowance in a few minutes still had to wait for the 1st. A subscriber is held to the
// plan they paid for and nothing else, so a payment that arrives while the period is still running brings the plan's quotas
// back to full. Called by confirmInvoice() inside the transaction that claims the invoice, so a payment is refilled once.
//
// The refill is the paid plan's OWN share, never the whole workspace's: the allowance of a workspace is the sum of its paid
// stores' plans and its AI plan (tenantLimits), so paying one plan gives back that plan's part and not the others'. The
// counters are never taken below zero. Daily fences are not touched (they are platform-safety fences, not plan quotas).

import { PERIOD_CREDIT, PERIOD_OPUS, PERIOD_TOTAL } from "@/lib/ai/period";
import type { db } from "@/lib/db";
import { baghdadDay } from "@/lib/ai/slots";
import { monthKey } from "@/lib/billing/month";
import { MCP_MESSAGE_MONTH_METRIC, MCP_MONTH_METRIC, MCP_REPLY_MONTH_METRIC } from "@/lib/mcp/limits";
import { AI_PLAN_LIMITS, AI_TIER_CAPS, SHOP_LIMITS, aiPlanOpusUsd, isAiPlan, isStorePlan, planUsesOpus } from "@/lib/shop/plans";

type Tx = Pick<typeof db, "usage">;

/** The monthly counters (Usage.metric), as the code that counts them names them. */
export const REFILL_METRICS = {
  aiMicro: "ai_micro", // src/lib/ai/meter.ts TOTAL
  aiOpusMicro: "ai_micro_opus", // src/lib/ai/meter.ts OPUS
  images: "ai_image", // IMAGE_SLOTS.month
  videosLite: "advideo_lite",
  videosPro: "advideo_pro",
  storeVary: "shop_ai_vary", // per store (src/lib/shop/quota.ts)
  storeSmart: "shop_ai_smart", // per store
} as const;

/**
 * The two counters that are also the record of what a workspace cost, and the row beside each (same month or period) that keeps what a
 * refill took off it. src/lib/partners/earnings.ts adds it back: a partner's share must see everything that was really used.
 */
export const GIVEN_BACK: Readonly<Record<string, string>> = { [REFILL_METRICS.aiMicro]: "ai_micro_given_back", [PERIOD_TOTAL]: "ai_period_given_back" };

interface Part {
  tenantId: string;
  month: string;
  metric: string;
  /** How much to give back; null = back to zero. */
  by: number | null;
}

/** Takes `by` off a counter, never below zero (null: to zero). Each statement is atomic, so a call being counted at the same time is not lost. */
async function giveBack(tx: Tx, p: Part): Promise<void> {
  const where = { tenantId: p.tenantId, month: p.month, metric: p.metric };
  if (p.by === null) {
    await tx.usage.updateMany({ where: { ...where, count: { gt: 0 } }, data: { count: 0 } });
    return;
  }
  if (p.by <= 0) return;
  const record = Object.hasOwn(GIVEN_BACK, p.metric) ? GIVEN_BACK[p.metric] : null;
  const take = async (n: number): Promise<boolean> => {
    if ((await tx.usage.updateMany({ where: { ...where, count: { gte: n } }, data: { count: { decrement: n } } })).count === 0) return false;
    if (record) {
      const row = { ...where, metric: record };
      await tx.usage.upsert({ where: { tenantId_month_metric: row }, create: { ...row, count: n }, update: { count: { increment: n } } });
    }
    return true;
  };
  if (await take(p.by)) return;
  // Less than the plan's share was used: all of it goes back. It is read first, so what is written down is what was taken.
  const had = record ? ((await tx.usage.findUnique({ where: { tenantId_month_metric: where }, select: { count: true } }))?.count ?? 0) : 0;
  if (had > 0 && had < p.by && (await take(had))) return;
  await tx.usage.updateMany({ where: { ...where, count: { gt: 0, lt: p.by } }, data: { count: 0 } });
}

const micro = (usd: number): number => Math.round(usd * 1e6);

/**
 * A plan was just paid for: what the top-up balance paid before it (src/lib/ai/meter.ts CREDIT_PAID) is closed, so a later
 * failed render paid from the new allowance is not "given back" to the balance as money.
 */
export async function closeCreditPaid(tx: Tx, tenantId: string, now: Date): Promise<void> {
  await giveBack(tx, { tenantId, month: monthKey(now), metric: "ai_micro_credit", by: null });
}

/** The parts of one paid plan: its share of the money allowance and of the workspace's monthly caps. Pure. */
export function planShare(product: "SHOP" | "AI", plan: string): { aiUsd: number; aiOpusUsd: number; images: number; videosLite: number; videosPro: number } | null {
  if (product === "SHOP") {
    if (!isStorePlan(plan) || plan === "FREE" || plan === "UNLIMITED") return null;
    const l = SHOP_LIMITS[plan];
    const opus = planUsesOpus(plan);
    return { aiUsd: l.aiUsd, aiOpusUsd: l.aiOpusUsd, images: l.imagesPerMonth, videosLite: opus ? 0 : l.videosPerMonth, videosPro: opus ? l.videosPerMonth : 0 };
  }
  if (!isAiPlan(plan) || plan === "FREE") return null;
  // An AI plan has no counts (its numbers only stop a runaway loop), so giving them back simply starts the month's counters at zero.
  const opusUsd = aiPlanOpusUsd(plan);
  const tier = AI_TIER_CAPS[plan];
  return {
    aiUsd: AI_PLAN_LIMITS[plan].aiUsd,
    aiOpusUsd: opusUsd,
    images: tier.imagesPerMonth,
    videosLite: opusUsd > 0 ? 0 : tier.videosPerMonth,
    videosPro: opusUsd > 0 ? tier.videosPerMonth : 0,
  };
}

/**
 * Gives back the quotas of a plan paid for early. SHOP / AI: pictures and videos of this month (the workspace's). SHOP, and AI with
 * `calendar`: the plan's share of the AI allowance (and its Opus part), for SHOP also inside a running AI `period` (its key). Never
 * for another AI payment: the new period does that, and the month's counters stay the record of what the workspace cost. Chat turns and assistant questions are no longer a count limit for a shop (only the allowance is), so they are not touched, and for a shop its own smart-reply and variation
 * counters. MCP: the monthly buckets of the Free MCP plan (Baghdad month). Returns what it did, for the audit row.
 */
export async function refillQuotas(
  tx: Tx,
  i: { product: "SHOP" | "AI" | "MCP"; plan: string; tenantId: string; storeId: string | null; now: Date; calendar?: boolean; period?: string | null },
): Promise<{ refilled: boolean }> {
  const parts: Part[] = [];
  if (i.product === "MCP") {
    const month = baghdadDay(i.now.getTime()).slice(0, 7);
    for (const metric of [MCP_MONTH_METRIC, MCP_REPLY_MONTH_METRIC, MCP_MESSAGE_MONTH_METRIC]) parts.push({ tenantId: i.tenantId, month, metric, by: null });
  } else {
    const s = planShare(i.product, i.plan);
    if (!s) return { refilled: false };
    const month = monthKey(i.now);
    const t = i.tenantId;
    if (i.product === "SHOP" || i.calendar) {
      parts.push(
        { tenantId: t, month, metric: REFILL_METRICS.aiMicro, by: micro(s.aiUsd) },
        { tenantId: t, month, metric: REFILL_METRICS.aiOpusMicro, by: micro(s.aiOpusUsd) },
      );
    }
    if (i.product === "SHOP" && i.period) {
      parts.push(
        { tenantId: t, month: i.period, metric: PERIOD_TOTAL, by: micro(s.aiUsd) },
        { tenantId: t, month: i.period, metric: PERIOD_OPUS, by: micro(s.aiOpusUsd) },
        // As closeCreditPaid does for the month: what the balance paid before this payment is not given back to it later.
        { tenantId: t, month: i.period, metric: PERIOD_CREDIT, by: null },
      );
    }
    parts.push(
      { tenantId: t, month, metric: REFILL_METRICS.images, by: s.images },
      { tenantId: t, month, metric: REFILL_METRICS.videosLite, by: s.videosLite },
      { tenantId: t, month, metric: REFILL_METRICS.videosPro, by: s.videosPro },
    );
    if (i.product === "SHOP" && i.storeId) {
      parts.push({ tenantId: i.storeId, month, metric: REFILL_METRICS.storeVary, by: null }, { tenantId: i.storeId, month, metric: REFILL_METRICS.storeSmart, by: null });
    }
  }
  for (const p of parts) await giveBack(tx, p);
  return { refilled: true };
}
