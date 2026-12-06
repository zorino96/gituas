import { db } from "@/lib/db";

import { priorBadCodCount, type FlaggedOrder } from "./bad-cod-rules";

export * from "./bad-cod-rules";

/** This workspace's marked orders (never another workspace's) and how many stores it has. Two small, indexed reads. */
export async function loadBadCod(tenantId: string): Promise<{ flagged: FlaggedOrder[]; storeCount: number }> {
  const [flagged, storeCount] = await Promise.all([
    db.order.findMany({ where: { tenantId, codOutcome: { not: null }, phone: { not: null } }, select: { id: true, storeId: true, phone: true }, take: 5000 }),
    db.store.count({ where: { tenantId } }),
  ]);
  return { flagged, storeCount };
}

/** The still-open orders (new or confirmed) whose phone has a mark in the same shop: how many, for the Today note. */
export async function openOrdersWithBadCod(tenantId: string): Promise<number> {
  const { flagged, storeCount } = await loadBadCod(tenantId);
  if (!flagged.length) return 0;
  const open = await db.order.findMany({
    where: { tenantId, status: { in: ["NEW", "CONFIRMED"] }, phone: { in: [...new Set(flagged.map((f) => f.phone as string))] } },
    select: { id: true, storeId: true, phone: true },
    take: 500,
  });
  return open.filter((o) => priorBadCodCount(o, flagged, storeCount) > 0).length;
}
