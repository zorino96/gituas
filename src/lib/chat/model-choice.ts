// Which OpenRouter model a chat turn uses: the thread's own choice, else the person's default, else the workspace's. Each id is
// checked against the catalog AND the workspace's plan or credit; an unknown or forbidden id is skipped. null = the default chain
// (Anthropic Haiku), exactly as before. The key being set is checked later, in chatStep.

import { resolveCatalogModel, type ModelAccess } from "@/lib/ai/catalog";
import { creditOf } from "@/lib/ai/credit";
import { db } from "@/lib/db";
import { aiPlanOf } from "@/lib/shop/tenant-plans";

export type ModelChoices = { thread?: string | null; user?: string | null; workspace?: string | null };

/** Pure: the first of thread > user > workspace that is in the catalog and allowed, else null. */
export function chooseChatModel(c: ModelChoices, access: ModelAccess): string | null {
  for (const id of [c.thread, c.user, c.workspace]) {
    const ok = resolveCatalogModel(id, access);
    if (ok) return ok;
  }
  return null;
}

/** What the workspace may use: its paid AI plan and whether it has credit. Never throws (a failure reads as nothing). */
export async function modelAccessOf(tenantId: string, customerText = false): Promise<ModelAccess> {
  const [plan, credit] = await Promise.all([aiPlanOf(tenantId), creditOf(tenantId)]);
  return { plan, hasCredit: credit > 0, customerText };
}

/** The model for this turn (a shop with a meter only; the caller passes undefined to the step otherwise). Never throws. */
export async function chatModelFor(i: { tenantId: string; userId: string; threadModel?: string | null; customerText?: boolean }): Promise<string | undefined> {
  try {
    const [t, u, access] = await Promise.all([
      db.tenant.findUnique({ where: { id: i.tenantId }, select: { aiModel: true } }),
      db.user.findUnique({ where: { id: i.userId }, select: { aiModel: true } }),
      modelAccessOf(i.tenantId, i.customerText),
    ]);
    return chooseChatModel({ thread: i.threadModel, user: u?.aiModel, workspace: t?.aiModel }, access) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Saves the thread's choice (null clears it). False when the id is not allowed or the thread is not the person's. */
export async function setThreadModel(id: string, who: { tenantId: string; userId: string }, model: string | null): Promise<boolean> {
  if (model !== null) {
    const ok = resolveCatalogModel(model, await modelAccessOf(who.tenantId));
    if (!ok) return false;
    model = ok;
  }
  return (await db.chatThread.updateMany({ where: { id, tenantId: who.tenantId, userId: who.userId }, data: { model } })).count === 1;
}
