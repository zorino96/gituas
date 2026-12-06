import { db } from "@/lib/db";

/**
 * ML-6: a shop's own "bad cash on delivery" list.
 *
 * The owner marks an order whose buyer refused it or never paid the courier. Later orders from the same phone number IN THE SAME SHOP
 * get a quiet warning. It is advisory only: it never blocks an order, never declines a buyer, and is never shown to a buyer.
 * Nothing is shared between shops or workspaces: every lookup is scoped to one tenant AND one store.
 */
export const COD_OUTCOMES = ["REFUSED", "NOT_COLLECTED"] as const;
export type CodOutcome = (typeof COD_OUTCOMES)[number];

export const isCodOutcome = (v: unknown): v is CodOutcome => typeof v === "string" && (COD_OUTCOMES as readonly string[]).includes(v);

/** Only an order that left the shop (or came back, or was cancelled after) can have failed at the door. */
export const MARKABLE_STATUSES = ["SENT", "RETURNED", "CANCELLED"] as const;
export const canMarkCod = (status: string): boolean => (MARKABLE_STATUSES as readonly string[]).includes(status);

/** An order that carries a mark: just what the scope check needs. */
export interface FlaggedOrder {
  id: string;
  storeId: string | null;
  phone: string | null;
}

/**
 * How many EARLIER orders of the same shop and phone were marked. `storeCount` is how many stores the workspace has:
 * an order without a store (older orders) belongs to "the shop" only when the workspace has exactly one, so with several
 * stores it is never matched against another store's marks. The order itself never counts.
 */
export function priorBadCodCount(order: { id: string; storeId: string | null; phone: string | null }, flagged: readonly FlaggedOrder[], storeCount: number): number {
  if (!order.phone) return 0;
  const single = storeCount === 1;
  return flagged.filter((f) => {
    if (f.id === order.id || f.phone !== order.phone) return false;
    if (order.storeId) return f.storeId === order.storeId || (f.storeId === null && single);
    return single; // no store on this order: only a one-store workspace has an unambiguous shop
  }).length;
}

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
