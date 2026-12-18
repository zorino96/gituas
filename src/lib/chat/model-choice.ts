// Which OpenRouter model a chat turn uses: the thread's own choice, else the person's default, else the workspace's. Each id is
// checked against the catalog AND the workspace's plan or credit; an unknown or forbidden id is skipped. null = the default chain
// (Anthropic Haiku), exactly as before. The key being set is checked later, in chatStep.
//
// "auto" (AUTO_MODEL, src/lib/ai/auto.ts) is a choice like any other, never the default: when it is the first choice that is set (an explicit
// model of the thread beats the person's Auto, and so on), the turn's own words and tools decide per turn between the cheap and the strong
// tier, and the result is a plain catalog id checked against the plan or credit, so it is metered exactly like a model picked by hand.

import { AUTO_MODEL, autoEscalationFor, autoModelFor, isAutoModel, type AutoTask } from "@/lib/ai/auto";
import { pickerEntries, resolveCatalogModel, type Modality, type ModelAccess } from "@/lib/ai/catalog";
import type { ChatModelsDto } from "@/app/app/assistant/chat-model";
import { db } from "@/lib/db";
import type { StorePlan } from "@/lib/shop/plans";
import { aiPlanOf, plansOf } from "@/lib/shop/tenant-plans";

/**
 * Whether a person's model choice is used at all. AI_MODEL_PICKER=0 (the owner's choice, 2026-12-18: every chat on Haiku, every video
 * script on DeepSeek) hides the picker and ignores saved choices: chat turns and video writers then take the default orders.
 */
export function modelPickerOn(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.AI_MODEL_PICKER?.trim();
  return v !== "0" && v !== "auto";
}

/**
 * AI_MODEL_PICKER=auto (the owner's choice, 2026-12-18): the picker is hidden, saved choices are ignored, and every chat turn and video
 * writer of a shop takes Auto (src/lib/ai/auto.ts): the cheapest model that does the task well, from what the plan allows, in the background.
 */
export function autoOnly(env: Record<string, string | undefined> = process.env): boolean {
  return env.AI_MODEL_PICKER?.trim() === "auto";
}

export type ModelChoices = { thread?: string | null; user?: string | null; workspace?: string | null };

/**
 * Pure: the first of thread > user > workspace that is "auto" or is in the catalog and allowed, else null. An "auto" choice is worked out
 * for `task` (a chat turn when none is given); it may end in null (the default chain) and then no later choice is looked at.
 */
export function chooseChatModel(c: ModelChoices, access: ModelAccess, task: AutoTask = {}): string | null {
  for (const id of [c.thread, c.user, c.workspace]) {
    if (isAutoModel(id)) return autoModelFor(task, access);
    const ok = resolveCatalogModel(id, access);
    if (ok) return ok;
  }
  return null;
}

/** The choice as the picker and the stores keep it: "auto", or an allowed catalog id, else null. */
export function keptChoice(id: string | null | undefined, access: ModelAccess): string | null {
  return isAutoModel(id) ? AUTO_MODEL : resolveCatalogModel(id, access);
}

/**
 * What the workspace may use: its paid AI plan and whether it has credit. A test-code workspace (store plan UNLIMITED) counts as Max with
 * credit. Free (also with gift credit or inside its trial) gets no catalog model: Haiku only (owner, 2026-12-12). Never throws (a failure reads as nothing).
 */
export async function modelAccessOf(tenantId: string, customerText = false): Promise<ModelAccess> {
  const [plan, plans] = await Promise.all([aiPlanOf(tenantId), plansOf(tenantId).catch((): StorePlan[] => [])]);
  if (plans.includes("UNLIMITED")) return { plan: "MAX", hasCredit: true, customerText };
  // hasCredit opens the FREE-tier catalog models: here it means "on any plan above Free", so a shop plan opens them too.
  return { plan, hasCredit: !!plan || plans.some((p) => p !== "FREE"), customerText };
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
  return { enabled: true, current: keptChoice(threadModel, access), models };
}

/** A model id the person asked for at the start of a chat: kept only when it is in the catalog and this workspace may use it, else null. Never throws. */
export async function allowedModelOf(tenantId: string, id: string | null | undefined): Promise<string | null> {
  try {
    return id ? keptChoice(id, await modelAccessOf(tenantId)) : null;
  } catch {
    return null;
  }
}

export type ChatModelInput = {
  tenantId: string;
  userId: string;
  threadModel?: string | null;
  customerText?: boolean;
  /** The person's words and what they attached, for "auto" (the choice of a model never reads them otherwise). */
  text?: string;
  needs?: readonly Modality[];
  lang?: AutoTask["lang"];
};

/**
 * The model for this turn (a shop with a meter only; the caller passes undefined to the step otherwise), and for an "auto" turn the strong
 * model a cheap turn moves up to once it becomes multi-step work (the loop uses it from its third tool step). Never throws.
 */
export async function chatModelPlanFor(i: ChatModelInput): Promise<{ model?: string; escalate?: string }> {
  if (!modelPickerOn() && !autoOnly()) return {};
  try {
    const [t, u, access] = await Promise.all([
      autoOnly() ? null : db.tenant.findUnique({ where: { id: i.tenantId }, select: { aiModel: true } }),
      autoOnly() ? null : db.user.findUnique({ where: { id: i.userId }, select: { aiModel: true } }),
      modelAccessOf(i.tenantId, i.customerText),
    ]);
    const choices: ModelChoices = autoOnly() ? { thread: AUTO_MODEL } : { thread: i.threadModel, user: u?.aiModel, workspace: t?.aiModel };
    const task: AutoTask = { kind: "chat", text: i.text, needs: i.needs, lang: i.lang };
    const model = chooseChatModel(choices, access, task);
    const auto = isAutoModel([choices.thread, choices.user, choices.workspace].find((x) => x && (isAutoModel(x) || resolveCatalogModel(x, access))));
    const escalate = auto ? autoEscalationFor(model, task, access) : undefined;
    return { ...(model ? { model } : {}), ...(escalate ? { escalate } : {}) };
  } catch {
    return {};
  }
}

/** The model for this turn (a shop with a meter only; the caller passes undefined to the step otherwise). Never throws. */
export async function chatModelFor(i: ChatModelInput): Promise<string | undefined> {
  return (await chatModelPlanFor(i)).model;
}

/**
 * The model the AI-video writers (script, director, strategist, picture prompts) try first: the same choice as a chat turn (the thread's, else
 * the person's, else the workspace's), checked against the catalog and the workspace's plan or credit. The thread comes either as its model
 * (threadModel) or as its id (threadId, read here). The person is optional (a video made by the page or the automation may have none).
 * undefined = no choice or none allowed: the AI-video order is then exactly as it always was. Never throws.
 */
export async function videoModelFor(i: { tenantId: string; userId?: string | null; threadModel?: string | null; threadId?: string | null }): Promise<string | undefined> {
  if (autoOnly()) {
    try {
      return chooseChatModel({ thread: AUTO_MODEL }, await modelAccessOf(i.tenantId), { kind: "video" }) ?? undefined;
    } catch {
      return undefined;
    }
  }
  if (!modelPickerOn()) return undefined;
  try {
    const [t, u, th, access] = await Promise.all([
      db.tenant.findUnique({ where: { id: i.tenantId }, select: { aiModel: true } }),
      i.userId ? db.user.findUnique({ where: { id: i.userId }, select: { aiModel: true } }) : null,
      i.threadModel === undefined && i.threadId ? db.chatThread.findFirst({ where: { id: i.threadId, tenantId: i.tenantId }, select: { model: true } }) : null,
      modelAccessOf(i.tenantId),
    ]);
    // An "auto" choice is worked out for a video writer: script, director, strategist and picture prompts are hard work (the strong tier).
    return chooseChatModel({ thread: i.threadModel ?? th?.model, user: u?.aiModel, workspace: t?.aiModel }, access, { kind: "video" }) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Saves the thread's choice (null clears it). False when the id is not allowed or the thread is not the person's. */
export async function setThreadModel(id: string, who: { tenantId: string; userId: string }, model: string | null): Promise<boolean> {
  if (model !== null) {
    const ok = keptChoice(model, await modelAccessOf(who.tenantId));
    if (!ok) return false;
    model = ok;
  }
  return (await db.chatThread.updateMany({ where: { id, tenantId: who.tenantId, userId: who.userId }, data: { model } })).count === 1;
}
