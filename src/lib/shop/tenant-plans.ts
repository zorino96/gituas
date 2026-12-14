import { db } from "@/lib/db";
import { aiPlanInForce, PLAN_SELECT, planInForceFrom, tenantLimits, workspacePlanFrom, type AiPlan, type PlanInForce, type ShopLimits, type StoredPlan, type StorePlan, type TenantLimits, type WorkspacePlan } from "./plans";

/**
 * THE plan of a shop, for every limit, feature gate and label: the test code, else the workspace's paid AI plan, else the shop's own
 * plan whose days have not run out, else FREE (planInForceFrom). Pass the store row (PLAN_SELECT and tenantId); one small query reads
 * the AI plan, and none is made for a test account.
 */
export async function planInForce(store: StoredPlan & { tenantId: string }): Promise<PlanInForce> {
  const own = planInForceFrom(store, null);
  return own.name === "UNLIMITED" ? own : planInForceFrom(store, await aiPlanOf(store.tenantId));
}

/** THE plan of a workspace, for what belongs to the workspace and not to one shop. */
export async function workspacePlan(tenantId: string): Promise<WorkspacePlan> {
  const [stores, aiPlan] = await Promise.all([storedPlans(tenantId), aiPlanOf(tenantId)]);
  return workspacePlanFrom(stores, aiPlan);
}

const storedPlans = (tenantId: string): Promise<StoredPlan[]> => db.store.findMany({ where: { tenantId }, select: PLAN_SELECT, take: 100 });

/**
 * The own (older) plans of a workspace's shops, without the AI plan: on its own this does not say whether a workspace pays
 * (workspacePlan and subscribedOf do). An unknown value counts as FREE.
 */
export async function plansOf(tenantId: string): Promise<StorePlan[]> {
  return workspacePlanFrom(await storedPlans(tenantId), null).shops;
}

/**
 * The workspace's paid Gituas AI plan, or null (Free). A lapsed plan counts as Free at once. Any failure
 * (for example the columns are not in the database yet) reads as Free, so the legacy limits never break.
 */
export async function aiPlanOf(tenantId: string): Promise<AiPlan | null> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { gituasPlan: true, gituasPaidUntil: true } });
    return aiPlanInForce(t);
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

/** The feature caps of one store: the higher of its own plan and the workspace's paid AI plan. */
export async function capsOfStore(store: StoredPlan & { tenantId: string }): Promise<ShopLimits> {
  return (await planInForce(store)).caps;
}
