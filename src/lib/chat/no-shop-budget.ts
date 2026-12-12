// A workspace with no shop has no AI allowance (tenantLimits: aiUsd 0), so its few chat turns, assistant questions and chat titles
// run without a meter. They are booked here instead, against a small fixed budget per workspace and month (one Usage row), on top of
// the turn counts (NO_SHOP_CHAT_CAPS, NO_SHOP_CAPS): the spend is recorded, and a scripted pile of sign-ups gets this much each at most.

import { db } from "@/lib/db";
import { monthKey } from "@/lib/billing/month";
import { microUsd } from "@/lib/ai/models";
import { WELCOME_USD } from "@/lib/billing/welcome";

/**
 * USD a month a workspace with no shop may spend on AI (chat, assistant, titles together), at the assumed list prices: $0.30 (about
 * 75 chat turns at Haiku 5.5's price), never less than the welcome gift's tokens (src/lib/billing/welcome.ts).
 */
export const NO_SHOP_AI_USD = Math.max(0.3, WELCOME_USD);
export const NO_SHOP_METRIC = "ai_micro_noshop";
const BUDGET_MICRO = Math.round(NO_SHOP_AI_USD * 1e6);

/** What one assistant question is booked at (its reply is not measured): the knowledge sheet and state in, 700 tokens out, at Haiku's price. */
export const ASSISTANT_QUESTION_MICRO = microUsd("haiku", 15_000, 700);
/** What one chat title is booked at: up to 300 characters of the message in, 60 tokens out. */
export const TITLE_MICRO = microUsd("haiku", 800, 60);

/** Pure: whether a budget with `spentMicro` used has room for another call. */
export const noShopHasRoom = (spentMicro: number): boolean => spentMicro < BUDGET_MICRO;

export async function noShopSpentMicro(tenantId: string, month = monthKey()): Promise<number> {
  const row = await db.usage.findUnique({ where: { tenantId_month_metric: { tenantId, month, metric: NO_SHOP_METRIC } }, select: { count: true } });
  return row?.count ?? 0;
}

/** Whether this month's budget has room for another call. A read that fails says no (a no-shop call is never worth an unbounded spend). */
export async function noShopRoom(tenantId: string): Promise<boolean> {
  return noShopHasRoom(await noShopSpentMicro(tenantId).catch(() => Number.POSITIVE_INFINITY));
}

/** Books one call's cost (micro-dollars, at least 1). Never throws: a booking that cannot be written must not fail the answer. */
export async function bookNoShop(tenantId: string, micro: number): Promise<void> {
  const count = Math.max(1, Math.ceil(Number.isFinite(micro) ? micro : 0));
  const month = monthKey();
  await db.usage
    .upsert({
      where: { tenantId_month_metric: { tenantId, month, metric: NO_SHOP_METRIC } },
      create: { tenantId, month, metric: NO_SHOP_METRIC, count },
      update: { count: { increment: count } },
    })
    .catch(() => undefined);
}
