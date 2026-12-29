// Small ops trail in AuditLog (action prefix "ops."). Never throws, never stores secrets.
// AuditLog.tenantId is required, so rows hang on the platform owner's workspace (ops/platform-owner.ts), and there is
// no row when there is none; the schema stays unchanged. A per-minute cap per action keeps a flood from filling the table.
import { db } from "@/lib/db";
import { platformOwner } from "@/lib/ops/platform-owner";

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
    const owner = await platformOwner();
    if (!owner) return;
    await db.auditLog.create({
      data: { tenantId: owner.tenantId, actor: "SYSTEM", action: name, reasoning: reasoning.slice(0, 500), metadata },
    });
  } catch {
    /* logging must never break a webhook */
  }
}
