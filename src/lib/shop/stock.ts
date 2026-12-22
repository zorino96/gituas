import { db } from "@/lib/db";

export type StockResult = { ok: true; changed: number } | { ok: false; reason: "not_found" };

/** Marks one size (`label`) or, without one, the whole product sold out or back. Only rows that differ are written and counted. */
export async function setProductStock({ tenantId, productId, storeId, label, inStock }: { tenantId: string; productId: string; storeId?: string; label?: string | null; inStock: boolean }): Promise<StockResult> {
  const product = await db.product.findFirst({ where: { id: productId, store: { tenantId, id: storeId } }, select: { id: true } });
  if (!product) return { ok: false, reason: "not_found" };
  const { count } = await db.productVariant.updateMany({ where: { productId, ...(label ? { label } : {}), inStock: !inStock }, data: { inStock } });
  return { ok: true, changed: count };
}
