// What the billing page and the chat plan card show about a workspace's Gituas AI plan, top-up balance and MCP plan.
// One reader for both, so the two always agree. The credit numbers come from allowanceOf() (src/lib/ai/meter.ts), the
// same numbers the meter spends from. Every failure (for example the columns are not in the database yet) reads as
// the Free state, so a page never breaks because of it.

import { allowanceOf } from "@/lib/ai/meter";
import { db } from "@/lib/db";
import { FREE_MCP_ACTIONS_PER_MONTH, MCP_MONTH_METRIC, mcpMonth, mcpUnlimited } from "@/lib/mcp/limits";
import { isAiPlan, type AiPlan } from "@/lib/shop/plans";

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
  mcpUsedThisMonth: number;
  mcpFreeLimit: number;
  /** From allowanceOf(): USD, or null when it could not be read. */
  allowance: { usedUsd: number; totalUsd: number; creditUsd: number } | null;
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
  const [t, allowance, used] = await Promise.all([
    safe(async () => db.tenant.findUnique({ where: { id: tenantId }, select: { gituasPlan: true, gituasPaidUntil: true, mcpPlan: true, mcpPaidUntil: true, unlimited: true } })),
    safe(async () => allowanceOf({ scope: tenantId })),
    safe(async () => db.usage.findUnique({ where: { tenantId_month_metric: { tenantId, month: mcpMonth(now), metric: MCP_MONTH_METRIC } }, select: { count: true } })),
  ]);
  const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
  const aiPlan = t && isAiPlan(t.gituasPlan) && t.gituasPlan !== "FREE" && live(t.gituasPaidUntil) ? t.gituasPlan : null;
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
    mcpFreeLimit: FREE_MCP_ACTIONS_PER_MONTH,
    allowance:
      allowance && typeof allowance.totalUsd === "number"
        ? { usedUsd: allowance.usedUsd ?? 0, totalUsd: allowance.totalUsd, creditUsd: allowance.creditUsd ?? 0 }
        : null,
  };
}
