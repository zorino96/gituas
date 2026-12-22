import { db } from "@/lib/db";
import type { OrderStatus } from "@/generated/prisma/client";
import { noticeOrderStatusChange } from "@/lib/orders/notice";

/**
 * The one place an order's status is changed, for the app and for Telegram. No session and no role check here: the caller
 * proves who asks and passes the tenant. Every query is scoped by that tenant.
 */

export type StatusChange =
  | { ok: true; changed: boolean; previous: OrderStatus; status: OrderStatus }
  | { ok: false; reason: "not_found" | "wrong_state"; status?: OrderStatus };

export interface StatusChangeInput {
  tenantId: string;
  orderId: string;
  status: OrderStatus;
  /** Only change an order that is now in one of these statuses. */
  from?: OrderStatus[];
  storeId?: string;
}

/** The buyer notice goes out only after a real change. Never awaited, never throws: it cannot slow or undo the change. */
export async function changeOrderStatus({ tenantId, orderId, status, from, storeId }: StatusChangeInput): Promise<StatusChange> {
  const where = { id: orderId, tenantId, ...(storeId ? { storeId } : {}) };
  const before = await db.order.findFirst({ where, select: { status: true } });
  const { count } = await db.order.updateMany({ where: from ? { ...where, status: { in: from } } : where, data: { status } });
  if (!count) {
    if (!from) return { ok: false, reason: "not_found" };
    const now = await db.order.findFirst({ where, select: { status: true } });
    if (!now) return { ok: false, reason: "not_found" };
    if (now.status === status) return { ok: true, changed: false, previous: status, status };
    return { ok: false, reason: "wrong_state", status: now.status };
  }
  const previous = before ? before.status : status;
  const changed = previous !== status;
  if (changed) void noticeOrderStatusChange(tenantId, orderId, previous, status);
  return { ok: true, changed, previous, status };
}

export type ReviewMark = { ok: true; changed: boolean } | { ok: false; reason: "not_found" | "wrong_state" };

/**
 * Puts a "needs review" line at the top of the order note (first, so the 500 limit never cuts it). A note that already
 * holds one of `marks` is left alone. The status stays and the buyer gets no message.
 */
export async function markOrderForReview({ tenantId, storeId, orderId, line, marks }: { tenantId: string; storeId: string; orderId: string; line: string; marks: string[] }): Promise<ReviewMark> {
  const where = { id: orderId, tenantId, storeId };
  // Two tries: the write is refused when someone edited the note between the read and the write.
  for (let attempt = 0; attempt < 2; attempt++) {
    const order = await db.order.findFirst({ where, select: { note: true } });
    if (!order) return { ok: false, reason: "not_found" };
    const old = order.note;
    if (marks.some((mark) => old?.includes(mark))) return { ok: true, changed: false };
    const note = Array.from(old ? `${line}\n${old}` : line).slice(0, 500).join("");
    const { count } = await db.order.updateMany({ where: { ...where, note: old }, data: { note } });
    if (count) return { ok: true, changed: true };
  }
  return { ok: false, reason: "wrong_state" };
}
