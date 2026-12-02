import { db } from "@/lib/db";
import { isAiPlan, isStorePlan, tenantLimits, type AiPlan, type StorePlan, type TenantLimits } from "./plans";

/** The plans of a workspace's stores (an unknown value counts as FREE). */
export async function plansOf(tenantId: string): Promise<StorePlan[]> {
  const rows = await db.store.findMany({ where: { tenantId }, select: { plan: true, planPaidUntil: true }, take: 100 });
  const now = Date.now();
  return rows.map((r) => {
    const plan = isStorePlan(r.plan) ? r.plan : "FREE";
    // The daily sweep downgrades a lapsed plan; until it runs, the allowance already follows the date.
    return plan !== "FREE" && r.planPaidUntil && r.planPaidUntil.getTime() < now ? "FREE" : plan;
  });
}

/**
 * The workspace's paid Gituas AI plan, or null (Free). A lapsed plan counts as Free at once. Any failure
 * (for example the columns are not in the database yet) reads as Free, so the legacy limits never break.
 */
export async function aiPlanOf(tenantId: string): Promise<AiPlan | null> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { gituasPlan: true, gituasPaidUntil: true } });
    if (!t || !isAiPlan(t.gituasPlan) || t.gituasPlan === "FREE") return null;
    if (!t.gituasPaidUntil || t.gituasPaidUntil.getTime() < Date.now()) return null;
    return t.gituasPlan;
  } catch {
    return null;
  }
}

/** What the workspace may use this month: see tenantLimits. */
export async function limitsOf(tenantId: string): Promise<TenantLimits> {
  const [plans, aiPlan] = await Promise.all([plansOf(tenantId), aiPlanOf(tenantId)]);
  return tenantLimits(plans, aiPlan);
}
