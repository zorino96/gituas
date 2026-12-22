// Reading and resetting a shop's playbook. Nothing here throws: a missing table or a database
// problem reads as "no playbook".

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { workspacePlan } from "@/lib/shop/tenant-plans";
import { parsePlaybook, promptLines, type PlaybookData } from "./codes";
import { cadenceDays, playbookEnabled } from "./flag";

export type StoredPlaybook = {
  data: PlaybookData | null;
  source: string | null;
  basedOn: number;
  generatedAt: Date | null;
  resetAt: Date | null;
};

/** The playbook of one of the tenant's shops, or null when there is none. */
export async function loadPlaybook(tenantId: string, storeId: string): Promise<StoredPlaybook | null> {
  try {
    const row = await db.shopPlaybook.findFirst({ where: { storeId, tenantId } });
    if (!row) return null;
    const { source, basedOn, generatedAt, resetAt } = row;
    return { data: parsePlaybook(row.data), source, basedOn, generatedAt, resetAt };
  } catch {
    return null;
  }
}

/** The soft hints for the reply prompt. Empty when the flag is off (no database call) or on any error. */
export async function playbookPromptLines(storeId: string): Promise<string[]> {
  if (!playbookEnabled()) return [];
  try {
    const row = await db.shopPlaybook.findUnique({ where: { storeId }, select: { data: true } });
    const data = parsePlaybook(row?.data);
    return data ? promptLines(data) : [];
  } catch {
    return [];
  }
}

/** Forget what was learned about a shop. Chats before now are not read again. False when nothing was reset. */
export async function resetPlaybook(tenantId: string, storeId: string): Promise<boolean> {
  try {
    if (!(await db.store.findFirst({ where: { id: storeId, tenantId }, select: { id: true } }))) return false;
    const now = new Date();
    const days = cadenceDays((await workspacePlan(tenantId)).name);
    const reset = { data: Prisma.DbNull, resetAt: now, nextAt: new Date(now.getTime() + days * 86_400_000) };
    await db.shopPlaybook.upsert({ where: { storeId }, create: { storeId, tenantId, ...reset }, update: reset });
    return true;
  } catch {
    return false;
  }
}
