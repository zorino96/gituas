import { db } from "@/lib/db";

/**
 * The older shop plans are not sold to new buyers (catalog.ts): only a workspace that holds one now, or has paid for one before,
 * may pay for one. One rule for the billing page, the payment page and the checkout itself.
 */
export async function mayBuyShopPlan(tenantId: string): Promise<boolean> {
  const held = await db.store.findFirst({ where: { tenantId, plan: { not: "FREE" } }, select: { id: true } });
  if (held) return true;
  return !!(await db.invoice.findFirst({ where: { tenantId, product: "SHOP", status: "PAID" }, select: { id: true } }));
}
