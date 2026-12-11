// "Last active" for the Team page: one small write per person and workspace every few minutes, never on the hot path's critical
// route (fire and forget; a failure only leaves the old time).
import { db } from "@/lib/db";

export const ACTIVE_EVERY_MS = 5 * 60 * 1000;
const seen = new Map<string, number>();

export function touchActive(tenantId: string, userId: string, now = Date.now()): void {
  const key = `${tenantId}:${userId}`;
  const last = seen.get(key);
  if (last !== undefined && now - last < ACTIVE_EVERY_MS) return;
  if (seen.size > 5000) seen.clear();
  seen.set(key, now);
  try {
    void Promise.resolve(db.membership.updateMany({ where: { tenantId, userId }, data: { lastActiveAt: new Date(now) } })).catch(() => undefined);
  } catch {
    /* a missing column or a stub: the time just stays as it was */
  }
}

export function resetActiveForTests(): void {
  seen.clear();
}
