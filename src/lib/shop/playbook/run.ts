// One due shop per call, from the minute cron (PB5). Never throws.
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { workspacePlan } from "@/lib/shop/tenant-plans";

import { buildPlaybook } from "./build";
import { collectPlaybook } from "./collect";
import { cadenceDays, playbookEnabled } from "./flag";

export type PlaybookRun = "off" | "idle" | "taken" | "unchanged" | "few" | "reset" | "saved" | "error";

type Due = { storeId: string; tenantId: string; isNew: boolean; generatedAt: Date | null; resetAt: Date | null };

/** A shop with smart replies that has no playbook yet, else the one that has waited longest. */
async function pickDue(now: Date): Promise<Due | null> {
  const fresh = await db.store.findFirst({ where: { aiReplies: true, playbook: { is: null } }, orderBy: { createdAt: "asc" }, select: { id: true, tenantId: true } });
  if (fresh) return { storeId: fresh.id, tenantId: fresh.tenantId, isNew: true, generatedAt: null, resetAt: null };
  const row = await db.shopPlaybook.findFirst({
    where: { nextAt: { lte: now }, store: { aiReplies: true } },
    orderBy: { nextAt: "asc" },
    select: { storeId: true, tenantId: true, generatedAt: true, resetAt: true },
  });
  return row ? { ...row, isNew: false } : null;
}

/** Sets the next date before any work, so two calls at once never build the same shop. */
async function claim(due: Due, now: Date): Promise<boolean> {
  const { name } = await workspacePlan(due.tenantId);
  const nextAt = new Date(now.getTime() + cadenceDays(name) * 86_400_000);
  if (!due.isNew) return (await db.shopPlaybook.updateMany({ where: { storeId: due.storeId, nextAt: { lte: now } }, data: { nextAt } })).count > 0;
  try {
    await db.shopPlaybook.create({ data: { storeId: due.storeId, tenantId: due.tenantId, nextAt } });
    return true;
  } catch (e) {
    if ((e as { code?: unknown })?.code === "P2002") return false;
    throw e;
  }
}

export async function runDuePlaybook(now = new Date()): Promise<PlaybookRun> {
  if (!playbookEnabled()) return "off";
  try {
    const due = await pickDue(now);
    if (!due) return "idle";
    if (!(await claim(due, now))) return "taken";
    const { storeId, tenantId, generatedAt, resetAt } = due;
    if (generatedAt && !(await db.conversationMessage.findFirst({ where: { storeId, direction: "INBOUND", createdAt: { gt: generatedAt } }, select: { id: true } }))) {
      return "unchanged";
    }
    const built = await buildPlaybook(tenantId, await collectPlaybook(tenantId, storeId, resetAt, now));
    if (!built) return "few";
    // A reset made while this was building wins: the row no longer has the reset date it was read with.
    const { count } = await db.shopPlaybook.updateMany({
      where: { storeId, resetAt },
      data: { data: built.data as unknown as Prisma.InputJsonValue, source: built.source, basedOn: built.basedOn, generatedAt: now },
    });
    return count ? "saved" : "reset";
  } catch (e) {
    console.error("playbook run failed", e instanceof Error ? e.name : "unknown");
    return "error";
  }
}
