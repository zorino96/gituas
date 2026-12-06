// ML-6: the pure rules of the shop's bad-COD list (no database, so a client component may import them). The reads are in ./bad-cod.ts.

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
