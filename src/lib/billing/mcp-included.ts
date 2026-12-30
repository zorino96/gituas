// MCP Unlimited is part of a PRO or MAX AI plan: somebody who holds one must be told before paying for it again.

import { db } from "@/lib/db";
import { AI_PLAN_LIMITS, aiPlanInForce } from "@/lib/shop/plans";

/** Within this of the AI plan's end, MCP Unlimited may be bought ahead (with the warning). */
const ENDS_SOON_MS = 3 * 86_400_000;

/**
 * The running PRO or MAX plan that already holds MCP Unlimited: money paid for it now buys nothing until that plan ends.
 * Null when there is none, or it cannot be read.
 */
export async function mcpIncludedIn(tenantId: string, now: Date = new Date()): Promise<{ plan: "PRO" | "MAX"; until: Date; endsSoon: boolean } | null> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { gituasPlan: true, gituasPaidUntil: true } });
    const plan = aiPlanInForce(t, now.getTime());
    if ((plan !== "PRO" && plan !== "MAX") || !AI_PLAN_LIMITS[plan].mcpUnlimited) return null;
    const until = t!.gituasPaidUntil!;
    return { plan, until, endsSoon: until.getTime() - now.getTime() <= ENDS_SOON_MS };
  } catch {
    return null;
  }
}

/**
 * Whether that plan stops the purchase. Off until the platform owner decides (MCP_INCLUDED_BLOCK=1): until then the person is
 * told, and may still pay.
 */
export const mcpBlocked = (has: { endsSoon: boolean } | null): boolean => process.env.MCP_INCLUDED_BLOCK === "1" && !!has && !has.endsSoon;
