// Which OpenRouter model a chat turn uses: the thread's own choice, else the person's default, else the workspace's. Each id is
// checked against the catalog AND the workspace's plan or credit; an unknown or forbidden id is skipped. null = the default chain
// (Anthropic Haiku), exactly as before. The key being set is checked later, in chatStep.

import { pickerEntries, resolveCatalogModel, type ModelAccess } from "@/lib/ai/catalog";
import type { ChatModelsDto } from "@/app/app/assistant/chat-model";
import { creditOf } from "@/lib/ai/credit";
import { db } from "@/lib/db";
import { trialOf } from "@/lib/billing/free-trial";
import type { StorePlan } from "@/lib/shop/plans";
import { aiPlanOf, plansOf } from "@/lib/shop/tenant-plans";

export type ModelChoices = { thread?: string | null; user?: string | null; workspace?: string | null };

/** Pure: the first of thread > user > workspace that is in the catalog and allowed, else null. */
export function chooseChatModel(c: ModelChoices, access: ModelAccess): string | null {
  for (const id of [c.thread, c.user, c.workspace]) {
    const ok = resolveCatalogModel(id, access);
    if (ok) return ok;
  }
  return null;
}

/**
 * What the workspace may use: its paid AI plan and whether it has credit. A test-code workspace (store plan UNLIMITED) counts as Max with
 * credit; one inside its Free trial may use the cheapest FREE-tier models only. Never throws (a failure reads as nothing).
 */
export async function modelAccessOf(tenantId: string, customerText = false): Promise<ModelAccess> {
  const [plan, credit, plans, trial] = await Promise.all([aiPlanOf(tenantId), creditOf(tenantId), plansOf(tenantId).catch((): StorePlan[] => []), trialOf(tenantId)]);
  if (plans.includes("UNLIMITED")) return { plan: "MAX", hasCredit: true, customerText };
  return { plan, hasCredit: credit > 0, trial: trial.kind === "active", customerText };
}

/**
 * The picker for a shop chat: always on (when the OpenRouter key is set, which the caller checks), even when the workspace may use
 * no model yet. Every catalog model is listed; one the workspace may not use carries the plan that opens it. Pure.
 */
export function pickerDtoOf(access: ModelAccess, threadModel: string | null | undefined): ChatModelsDto {
  const models = pickerEntries(access).map(({ model: m, allowed, needs }) => ({
    id: m.id,
    label: m.label,
    cost: m.cost,
    image: m.inputs.includes("image"),
    file: m.inputs.includes("file"),
    video: m.inputs.includes("video"),
    ...(allowed ? {} : { needs }),
  }));
  return { enabled: true, current: resolveCatalogModel(threadModel, access), models };
}

/** A model id the person asked for at the start of a chat: kept only when it is in the catalog and this workspace may use it, else null. Never throws. */
export async function allowedModelOf(tenantId: string, id: string | null | undefined): Promise<string | null> {
  try {
    return id ? resolveCatalogModel(id, await modelAccessOf(tenantId)) : null;
  } catch {
    return null;
  }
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

/**
 * The model the AI-video writers (script, director, strategist, picture prompts) try first: the same choice as a chat turn (the thread's, else
 * the person's, else the workspace's), checked against the catalog and the workspace's plan or credit. The thread comes either as its model
 * (threadModel) or as its id (threadId, read here). The person is optional (a video made by the page or the automation may have none).
 * undefined = no choice or none allowed: the AI-video order is then exactly as it always was. Never throws.
 */
export async function videoModelFor(i: { tenantId: string; userId?: string | null; threadModel?: string | null; threadId?: string | null }): Promise<string | undefined> {
  try {
    const [t, u, th, access] = await Promise.all([
      db.tenant.findUnique({ where: { id: i.tenantId }, select: { aiModel: true } }),
      i.userId ? db.user.findUnique({ where: { id: i.userId }, select: { aiModel: true } }) : null,
      i.threadModel === undefined && i.threadId ? db.chatThread.findFirst({ where: { id: i.threadId, tenantId: i.tenantId }, select: { model: true } }) : null,
      modelAccessOf(i.tenantId),
    ]);
    return chooseChatModel({ thread: i.threadModel ?? th?.model, user: u?.aiModel, workspace: t?.aiModel }, access) ?? undefined;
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
