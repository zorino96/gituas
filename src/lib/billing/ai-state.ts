// What the billing page and the chat plan card show about a workspace's Gituas AI plan, top-up balance and MCP plan.
// One reader for both, so the two always agree. The credit numbers come from allowanceOf() (src/lib/ai/meter.ts), the
// same numbers the meter spends from. Every failure (for example the columns are not in the database yet) reads as
// the Free state, so a page never breaks because of it.

import { allowanceOf } from "@/lib/ai/meter";
import { db } from "@/lib/db";
import { FREE_MCP_MESSAGES_PER_MONTH, FREE_MCP_POSTS_PER_MONTH, FREE_MCP_REPLIES_PER_MONTH, MCP_MESSAGE_MONTH_METRIC, MCP_MONTH_METRIC, MCP_REPLY_MONTH_METRIC, mcpMonth, mcpUnlimited } from "@/lib/mcp/limits";
import { aiPlanInForce, type AiPlan } from "@/lib/shop/plans";

export interface AiBillingState {
  /** The paid AI plan that has not lapsed, or null (Free). */
  aiPlan: Exclude<AiPlan, "FREE"> | null;
  aiPaidUntil: Date | null;
  /** The paid MCP plan that has not lapsed, or null. */
  mcpPlan: "UNLIMITED" | null;
  mcpPaidUntil: Date | null;
  /** No monthly MCP cap: the MCP plan, or an AI plan that includes it. */
  mcpUnlimited: boolean;
  /** The AI plan includes MCP (so no separate MCP purchase is needed). */
  mcpFromAiPlan: boolean;
  /** The Free plan's monthly posts (the old fields keep meaning posts), comment replies and messages: used this month and the limit of each. */
  mcpUsedThisMonth: number;
  mcpFreeLimit: number;
  mcpRepliesUsedThisMonth: number;
  mcpRepliesFreeLimit: number;
  mcpMessagesUsedThisMonth: number;
  mcpMessagesFreeLimit: number;
  /** From allowanceOf(): USD, or null when it could not be read. perPayment: it came with a payment, not with the calendar month. */
  allowance: { usedUsd: number; totalUsd: number; creditUsd: number; perPayment: boolean } | null;
}

/** A read that fails or is not there reads as nothing. */
async function safe<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return (await read()) ?? null;
  } catch {
    return null;
  }
}

export async function loadAiBilling(tenantId: string, now = Date.now()): Promise<AiBillingState> {
  const [t, allowance, used, repliesUsed, messagesUsed] = await Promise.all([
    safe(async () => db.tenant.findUnique({ where: { id: tenantId }, select: { gituasPlan: true, gituasPaidUntil: true, mcpPlan: true, mcpPaidUntil: true } })),
    safe(async () => allowanceOf({ scope: tenantId })),
    safe(async () => db.usage.findUnique({ where: { tenantId_month_metric: { tenantId, month: mcpMonth(now), metric: MCP_MONTH_METRIC } }, select: { count: true } })),
    safe(async () => db.usage.findUnique({ where: { tenantId_month_metric: { tenantId, month: mcpMonth(now), metric: MCP_REPLY_MONTH_METRIC } }, select: { count: true } })),
    safe(async () => db.usage.findUnique({ where: { tenantId_month_metric: { tenantId, month: mcpMonth(now), metric: MCP_MESSAGE_MONTH_METRIC } }, select: { count: true } })),
  ]);
  const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
  const aiPlan = aiPlanInForce(t, now);
  const mcpPlan = t?.mcpPlan === "UNLIMITED" && live(t.mcpPaidUntil) ? ("UNLIMITED" as const) : null;
  const unlimited = mcpUnlimited(t, now);
  return {
    aiPlan,
    aiPaidUntil: aiPlan ? (t?.gituasPaidUntil ?? null) : null,
    mcpPlan,
    mcpPaidUntil: mcpPlan ? (t?.mcpPaidUntil ?? null) : null,
    mcpUnlimited: unlimited,
    mcpFromAiPlan: unlimited && !mcpPlan,
    mcpUsedThisMonth: used?.count ?? 0,
    mcpFreeLimit: FREE_MCP_POSTS_PER_MONTH,
    mcpRepliesUsedThisMonth: repliesUsed?.count ?? 0,
    mcpRepliesFreeLimit: FREE_MCP_REPLIES_PER_MONTH,
    mcpMessagesUsedThisMonth: messagesUsed?.count ?? 0,
    mcpMessagesFreeLimit: FREE_MCP_MESSAGES_PER_MONTH,
    allowance:
      allowance && typeof allowance.totalUsd === "number"
        ? { usedUsd: allowance.usedUsd ?? 0, totalUsd: allowance.totalUsd, creditUsd: allowance.creditUsd ?? 0, perPayment: allowance.perPayment ?? false }
        : null,
  };
}
