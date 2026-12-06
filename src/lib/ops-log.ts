// Small ops trail in AuditLog (action prefix "ops."). Never throws, never stores secrets.
// AuditLog.tenantId is required, so rows hang on the oldest tenant (the owner's);
// the schema stays unchanged. A per-minute cap per action keeps a flood from filling the table.
import { db } from "@/lib/db";

const PER_MINUTE_CAP = 1;

export async function opsLog(
  action: string,
  reasoning: string,
  metadata?: Record<string, string | number | boolean | null>,
): Promise<void> {
  try {
    const name = action.startsWith("ops.") ? action : `ops.${action}`;
    const recent = await db.auditLog.count({
      where: { action: name, createdAt: { gte: new Date(Date.now() - 60_000) } },
    });
    if (recent >= PER_MINUTE_CAP) return;
    const tenant = await db.tenant.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
    if (!tenant) return;
    await db.auditLog.create({
      data: { tenantId: tenant.id, actor: "SYSTEM", action: name, reasoning: reasoning.slice(0, 500), metadata },
    });
  } catch {
    /* logging must never break a webhook */
  }
}
