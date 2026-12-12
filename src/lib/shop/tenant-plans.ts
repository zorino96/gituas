import { db } from "@/lib/db";
import { isAiPlan, isStorePlan, storeCaps, tenantLimits, type AiPlan, type ShopLimits, type StorePlan, type TenantLimits } from "./plans";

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

/**
 * Whether the workspace is on any plan above Free (a Gituas AI plan in force, a shop plan, or a test code). Owner, 2026-12-12: everyone
 * else gets Haiku only, so nothing of theirs may be sent to OpenRouter; gift credit and the Free trial do not count. Never throws: a failure reads as no.
 */
export async function subscribedOf(tenantId: string): Promise<boolean> {
  try {
    if (await aiPlanOf(tenantId)) return true;
    return (await plansOf(tenantId)).some((p) => p !== "FREE");
  } catch {
    return false;
  }
}

/** What the workspace may use this month: see tenantLimits. */
export async function limitsOf(tenantId: string): Promise<TenantLimits> {
  const [plans, aiPlan] = await Promise.all([plansOf(tenantId), aiPlanOf(tenantId)]);
  return tenantLimits(plans, aiPlan);
}

/**
 * The feature caps of one store: the higher of its own plan and the workspace's paid AI plan (storeCaps).
 * An unknown plan value counts as FREE; a missing or lapsed AI plan adds nothing.
 */
export async function capsOfStore(store: { plan: string; tenantId: string }): Promise<ShopLimits> {
  const plan: StorePlan = isStorePlan(store.plan) ? store.plan : "FREE";
  // A test account keeps its limits: no need to ask for the AI plan.
  return storeCaps(plan, plan === "UNLIMITED" ? null : await aiPlanOf(store.tenantId));
}
