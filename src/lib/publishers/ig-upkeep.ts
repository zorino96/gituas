// ---------------------------------------------------------------------------
//  Instagram token upkeep — runs in the daily cron
// ---------------------------------------------------------------------------
//
//  Instagram tokens last 60 days and are otherwise only refreshed when a post
//  or a read uses them. A token nobody uses would lapse, so every day we
//  refresh each one that expires within 14 days (and has not expired yet; an
//  expired token cannot be recovered and needs a reconnect).

import { db } from "@/lib/db";
import { noteFault } from "@/lib/ops/fault-words";
import { vaultDecrypt } from "@/lib/vault";
import { refreshIgToken } from "./instagram";

const DAY = 86_400_000;
const WINDOW_DAYS = 14;

export async function igUpkeep(now: Date = new Date()): Promise<{ checked: number; refreshed: number; failed: number }> {
  const creds = await db.oAuthCredential.findMany({
    where: { provider: "META_INSTAGRAM", expiresAt: { gt: now, lt: new Date(now.getTime() + WINDOW_DAYS * DAY) } },
    select: { id: true, tenantId: true, providerAccountId: true, tokenEncrypted: true, expiresAt: true },
  });
  let refreshed = 0;
  let failed = 0;
  for (const c of creds) {
    let ok = false;
    try {
      const token = vaultDecrypt(c.tokenEncrypted);
      ok = !!(await refreshIgToken({ id: c.id, igUserId: c.providerAccountId, token, expiresAt: c.expiresAt }));
    } catch {
      ok = false;
    }
    if (ok) {
      refreshed++;
      continue;
    }
    failed++;
    try {
      await db.auditLog.create({
        data: {
          tenantId: c.tenantId,
          actor: "SYSTEM",
          action: "integrations.refresh_failed",
          reasoning: "The Instagram token could not be refreshed before it expires; the account may need to be reconnected.",
          metadata: { provider: "META_INSTAGRAM", expiresAt: c.expiresAt?.toISOString() ?? null },
        },
      });
      noteFault("connection", "instagram refresh", c.tenantId);
      if (process.env.TELEGRAM_OWNER_ALERTS === "1") void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.onTenantFault(c.tenantId, "INSTAGRAM")).catch(() => {});
    } catch {
      /* the cron never throws */
    }
  }
  return { checked: creds.length, refreshed, failed };
}
