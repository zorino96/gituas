// The request side of a chat turn: who may ask, which thread, the lock, the plan's chat turns, the attachments, and then the loop.
// The route handler only turns the session into an Actor and the response into a stream; everything that decides is here.

import { z } from "zod";

import { AllowanceExhausted, chatStep, stepCostMicro } from "@/lib/ai/chat";
import { aiForTenant } from "@/lib/ai/for-store";
import { claimSlot, refundSlot, slotsUsed, takeDaily } from "@/lib/ai/slots";
import { plainName } from "@/lib/assistant/ask";
import { db } from "@/lib/db";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { ownLinkFacts } from "@/lib/shop/own-links";
import { budgetOf, OPTIONAL_SHARE } from "@/lib/ai/meter";
import { creditCharge, creditOf } from "@/lib/ai/credit";

import { CHAT_QUICK_PER_DAY, CHAT_REFUNDS_PER_DAY, CHAT_SLOTS, chatCaps, LIMITS, maxParallel, NO_SHOP_CHAT_CAPS, NO_SHOP_QUICK_PER_DAY, TURN_COST_MICRO } from "./budget";
import type { Actor } from "./confirm";
import { titleFrom } from "./guard";
import { quickTitle, runQuick, runTurn, type TurnDeps } from "./loop";
import { allowedModelOf, chatModelPlanFor } from "./model-choice";
import { quickPlanOf } from "./quick";
import { bookNoShop, NO_SHOP_AI_USD, noShopRoom, noShopSpentMicro, TITLE_MICRO } from "./no-shop-budget";
import { notifyTurn, type NotifyKind } from "@/lib/push/notify";
import { toolsFor } from "./registry";
import { snapshotFor } from "./snapshot";
import type { TelegramTier } from "./telegram-gate";
import { hasTelegramToken, redactTelegramToken, runTokenTurn } from "./telegram-token";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import {
  attachmentsOf,
  countRunningThreads,
  createThread,
  getAutonomy,
  getOwnThread,
  isOwnAttachment,
  loadMessages,
  lockThread,
  nextAttachmentId,
  runsOfThread,
  setTitle,
  unlockThread,
  type ChatThread,
} from "./store";
import { errorText } from "./text";
import { titleFor } from "./title";
import { coachEnabled } from "@/lib/coach/enabled";
import { ALL_TOOLS } from "./tools";
import { isQuickId, type QuickId, type ChatAttachment, type ChatErrorCode, type ChatEvent, type ChatKind, type ChatTool } from "./types";

const Body = z.object({
  workspaceId: z.string().min(1).max(60),
  threadId: z.string().max(40).optional(),
  text: z.string().max(LIMITS.userTextChars * 2).default(""),
  attachments: z.array(z.unknown()).max(12).optional(),
  review: z.boolean().optional(),
  quick: z.string().max(20).optional(),
  /** The model chosen before the first message (a new chat only); checked against the catalog and the plan. */
  model: z.string().max(80).optional(),
});

/** The files the person attached: only the workspace's own uploads, at most six, each with the next free id of the thread. */
export function cleanIncoming(raw: unknown[] | undefined, tenantId: string, existing: { id: string }[]): ChatAttachment[] {
  const out: ChatAttachment[] = [];
  for (const x of (raw ?? []).slice(0, 6)) {
    const a = (x ?? {}) as Partial<ChatAttachment>;
    const candidate = { ...a, id: nextAttachmentId([...existing, ...out]) };
    if (isOwnAttachment(candidate, tenantId)) out.push({ id: candidate.id, url: candidate.url, pathname: candidate.pathname, kind: candidate.kind, name: plainName(String(a.name ?? "")).slice(0, 80) });
  }
  return out;
}

/** The turns and shortcuts this workspace may take, and whether its AI is metered. A shop's follow its plan's AI allowance. */
async function chatPlanOf(actor: Actor): Promise<{ caps: { month: number; day: number }; quickPerDay: number; unmetered: boolean; aiUsd: number }> {
  const limits = await limitsOf(actor.tenantId);
  const noShop = limits.aiUsd <= 0;
  return { caps: noShop ? NO_SHOP_CHAT_CAPS : chatCaps(limits.aiUsd), quickPerDay: noShop ? NO_SHOP_QUICK_PER_DAY : CHAT_QUICK_PER_DAY, unmetered: noShop, aiUsd: limits.aiUsd };
}

/** What the person's own workspace says about itself (so a number or handle the model repeats from it is not taken for a stranger's). */
async function ownerFactsOf(actor: Actor): Promise<string[]> {
  const tenantId = actor.tenantId;
  const [tenant, stores] = await Promise.all([
    db.tenant.findUnique({ where: { id: tenantId }, select: { whatsappNumber: true } }),
    db.store.findMany({ where: { tenantId }, select: { igUsername: true, name: true, aiBrief: true, defaultDm: true }, take: 15 }),
  ]);
  // The shop's saved instructions and default message are the owner's words: "add a line to them" must not cost them their number.
  // The owner's saved links, numbers and handles too, as over /mcp (own-links.ts never throws).
  const own = await ownLinkFacts(tenantId);
  return [tenant?.whatsappNumber, ...stores.flatMap((s) => [s.igUsername ? `@${s.igUsername}` : null, s.name, s.aiBrief, s.defaultDm]), ...own].filter((x): x is string => !!x);
}

export interface ServiceDeps extends Pick<TurnDeps, "step" | "now"> {
  tools: ChatTool[];
  snapshot: TurnDeps["snapshot"];
  /** Is a screen still listening to this turn? Unset = yes. When it is gone, a finished run or a waiting card is pushed to the person. */
  attached?: () => boolean;
  /** Sends that push (tests bring a fake). */
  notify?: (who: { userId: string; tenantId: string; lang: Actor["lang"] }, thread: { id: string; title: string }, kind: NotifyKind) => Promise<unknown>;
}

export function defaultDeps(actor: Actor, telegram: TelegramTier = false): ServiceDeps {
  return { step: (o) => chatStep({ tenantId: actor.tenantId, lang: actor.lang, ...o }), now: Date.now, tools: toolsFor(ALL_TOOLS, actor.kind, actor.role, { telegram }), snapshot: () => snapshotFor(actor) };
}

/**
 * One chat request. Everything the person sees is sent through `emit`, in order. Never throws.
 * The caller has already checked the session, the workspace kind and the role (the route does); this checks the rest.
 */
export async function executeChatRequest(actor: Actor, rawBody: unknown, emit: (e: ChatEvent) => void, deps: ServiceDeps = defaultDeps(actor)): Promise<void> {
  const started = deps.now();
  const fail = (code: ChatErrorCode, contact = false) => emit({ t: "error", code, message: errorText(code, actor.lang), contact });
  const parsed = Body.safeParse(rawBody);
  if (!parsed.success) return fail("badrequest");
  const body = parsed.data;
  if (body.workspaceId !== actor.tenantId) return fail("workspace");
  const quick: QuickId | undefined = isQuickId(body.quick) ? body.quick : undefined;
  if (body.quick !== undefined && !quick) return fail("badrequest");
  // The weekly note's shortcut works only while the growth coach is switched on.
  if (quick === "coach" && !coachEnabled()) return fail("badrequest");
  const typed = body.text.replace(/\u0000/g, "").trim().slice(0, LIMITS.userTextChars);
  // Telegram: a bot token pasted in the chat is cut out before anything stores, titles or reads it (telegram-token.ts). Only while Telegram is on.
  const tokenTurn = !body.quick && actor.kind === "shop" && telegramEnabledFor(actor.tenantId) && hasTelegramToken(typed);
  const text = tokenTurn ? redactTelegramToken(typed) : typed;
  if (!quick && !text) return fail("badrequest");

  let slot: Awaited<ReturnType<typeof claimSlot>> | null = null;
  let locked: ChatThread | null = null;
  // Work that follows the `done` event (the screen is already free): a better title for a new thread.
  let afterDone: (() => Promise<void>) | null = null;
  // What to tell the person if nobody is listening when the turn ends.
  let pushKind: NotifyKind | null = null;
  // Nothing usable was made: the place goes back, once. A failure that may have been paid for gives it back a few times a day only
  // (so it cannot loop for free); a refusal before any work (busy, no such thread) costs nothing and always gives it back.
  let refunded = false;
  // A metered shop's turns are not counted against it (budget.ts chatCaps), so there is no count to guard: its place always goes back.
  // The AI cost of a failed turn is metered either way. No-shop workspaces keep the per-day refund cap.
  let meteredShop = false;
  const giveBackSlot = async (free = false) => {
    if (!slot?.ok || refunded) return;
    refunded = true;
    if (free || meteredShop || (await takeDaily(actor.tenantId, "chat_refund_day", 1, CHAT_REFUNDS_PER_DAY).catch(() => 0)) > 0) await refundSlot(actor.tenantId, CHAT_SLOTS, slot).catch(() => undefined);
  };
  try {
    // The plan's chat turns: one per question, whatever the number of model calls it takes. A shortcut takes none.
    const plan = await chatPlanOf(actor);
    const noShop = plan.unmetered;
    const caps = plan.caps;
    meteredShop = actor.kind === "shop" && !plan.unmetered;
    // A workspace with no shop has no allowance: its AI is booked against a small fixed monthly budget (no-shop-budget.ts).
    const noShopBudget = noShop;
    if (!quick && noShopBudget && !(await noShopRoom(actor.tenantId))) return fail("limit_month");
    if (!quick) {
      slot = await claimSlot(actor.tenantId, CHAT_SLOTS, caps);
      if (!slot.ok) return fail(slot.error === "daily" ? "limit_day" : "limit_month");
    } else if ((await takeDaily(actor.tenantId, "chat_quick_day", 1, plan.quickPerDay)) < 1) {
      return fail("limit_day");
    }

    let thread: ChatThread | null;
    let isNew = false;
    if (body.threadId) {
      thread = await getOwnThread(body.threadId, { tenantId: actor.tenantId, userId: actor.userId });
      if (!thread) {
        await giveBackSlot(true);
        return fail("not_found");
      }
    } else {
      const startModel = !quick && actor.kind === "shop" && body.model ? await allowedModelOf(actor.tenantId, body.model) : null;
      thread = await createThread({ tenantId: actor.tenantId, userId: actor.userId, kind: actor.kind, title: quick ? quickTitle(actor.kind, actor.lang, quick) : titleFrom(text), model: startModel });
      isNew = true;
    }
    emit({ t: "thread", id: thread.id, title: thread.title, isNew });
    if (!(await lockThread(thread.id, deps.now()))) {
      await giveBackSlot(true);
      return fail("busy");
    }
    locked = thread;
    // The workspace may run only so many typed turns at once (this one holds a lock already, so it is counted): the next is refused and
    // its place given back. The turn itself is detached from the screen: it ends and is saved whether or not the browser stays.
    if (!quick && (await countRunningThreads(actor.tenantId, deps.now())) > maxParallel()) {
      await giveBackSlot(true);
      return fail("busy_workspace");
    }

    if (quick) {
      await runQuick({ actor, thread, emit }, quick, quickPlanOf(actor.kind, quick), { tools: deps.tools, now: deps.now });
    } else if (tokenTurn) {
      await runTokenTurn({ threadId: thread.id, typed, text, appLang: actor.lang, emit });
      await giveBackSlot(true);
    } else {
      const [messages, runs] = await Promise.all([loadMessages(thread.id), runsOfThread(thread.id)]);
      const attachments = cleanIncoming(body.attachments, actor.tenantId, attachmentsOf(messages, runs, actor.tenantId));
      const [autonomy, ownerFacts, ai] = await Promise.all([getAutonomy(actor.tenantId), ownerFactsOf(actor), aiForTenant(actor.tenantId)]);
      // An OpenRouter model only for a metered shop; every other turn takes the default chain.
      // An "auto" choice reads this turn's words and files to pick the tier (rules only, no model call); `escalate` is the strong model a cheap turn moves up to once it needs several tool steps.
      const picked =
        noShop || actor.kind !== "shop"
          ? {}
          : await chatModelPlanFor({
              tenantId: actor.tenantId,
              userId: actor.userId,
              threadModel: thread.model,
              customerText: thread.taintedSeq > 0,
              text,
              needs: [...new Set(attachments.map((a) => (a.kind === "document" ? "file" : a.kind) as "image" | "video" | "file"))],
              lang: actor.lang,
            });
      const model = picked.model;
      // Without a meter, each model call of a no-shop turn is checked against and booked to the no-shop budget (a used-up budget stops
      // the turn like a used-up allowance).
      const step: TurnDeps["step"] = noShopBudget
        ? async (o) => {
            if (!(await noShopRoom(actor.tenantId))) throw new AllowanceExhausted();
            const r = await deps.step(o);
            await bookNoShop(actor.tenantId, stepCostMicro(r));
            return r;
          }
        : deps.step;
      const outcome = await runTurn(
        { actor, thread, text, attachments, review: body.review !== false, autonomy, ownerFacts, emit },
        { step, tools: deps.tools, snapshot: deps.snapshot, meter: noShop ? undefined : ai.meter, model, escalateModel: picked.escalate, now: deps.now },
      );
      if (!outcome.answered) await giveBackSlot();
      // The danger filter refused the words: nothing went to a model or was paid for, so the turn is not counted.
      else if (outcome.screened) await giveBackSlot(true);
      if (outcome.answered && !outcome.error) pushKind = (outcome.pending ?? 0) > 0 ? "approval" : "done";
      // A no-shop workspace has no allowance to speak of: its used-up budget reads as the month's turns being used.
      if (outcome.error) fail(noShopBudget && outcome.error === "allowance" ? "limit_month" : outcome.error, outcome.error === "unavailable");
      if (isNew && outcome.answered && !outcome.error) {
        const id = thread.id;
        afterDone = async () => {
          // A no-shop title is booked to its budget; with none left the thread keeps the first words as its title.
          if (noShopBudget) {
            if (!(await noShopRoom(actor.tenantId))) return;
            await bookNoShop(actor.tenantId, TITLE_MICRO);
          }
          const title = await titleFor(text, actor.lang, noShop ? undefined : ai.meter);
          if (title) await setTitle(id, title);
        };
      }
    }
    emit({ t: "done", remaining: await remainingOf(actor.tenantId, actor.kind), ms: deps.now() - started });
    // The screen is gone (tab closed, phone locked): tell the person. A failed push never fails the turn.
    if (pushKind && deps.attached && !deps.attached()) {
      const t = thread;
      try {
        await (deps.notify ?? notifyTurn)({ userId: actor.userId, tenantId: actor.tenantId, lang: actor.lang }, { id: t.id, title: t.title }, pushKind);
      } catch {
        // a push never fails the turn
      }
    }
    if (afterDone) await afterDone().catch(() => undefined);
  } catch (e) {
    console.error("[chat] turn failed:", e instanceof Error ? e.name : "unknown");
    await giveBackSlot();
    fail("internal");
  } finally {
    if (locked) await unlockThread(locked.id).catch(() => undefined);
  }
}

/** What is left of the plan's chat turns today and this month. */
export async function remainingOf(tenantId: string, kind: ChatKind = "shop"): Promise<{ day: number; month: number }> {
  const plan = await chatPlanOf({ tenantId, kind } as Actor);
  const limits = { aiUsd: plan.aiUsd };
  const caps = plan.caps;
  const used = await slotsUsed(tenantId, CHAT_SLOTS).catch(() => ({ day: 0, month: 0 }));
  let month = caps.month - used.month;
  // Never promise more turns than the rest of the allowance can pay for (chat stops at the optional share of it), plus what the
  // top-up balance (the welcome gift too) pays for after it, at cost plus the margin.
  if (limits.aiUsd > 0) {
    // budgetOf counts over the paid period when one runs, else over the month; if it cannot be read, nothing is taken as spent.
    const [budget, credit] = await Promise.all([
      Promise.resolve().then(() => budgetOf(tenantId)).catch(() => ({ aiUsd: limits.aiUsd, spent: { total: 0 } })),
      creditOf(tenantId).catch(() => 0),
    ]);
    const fromAllowance = Math.max(0, Math.floor((budget.aiUsd * 1e6 * OPTIONAL_SHARE - budget.spent.total) / TURN_COST_MICRO));
    const fromCredit = Math.floor((credit + 1e-9) / creditCharge(TURN_COST_MICRO / 1e6));
    month = Math.min(month, fromAllowance + fromCredit);
  } else {
    // A workspace with no shop: what is left of its no-shop budget.
    const spent = await noShopSpentMicro(tenantId).catch(() => 0);
    month = Math.min(month, Math.max(0, Math.floor((NO_SHOP_AI_USD * 1e6 - spent) / TURN_COST_MICRO)));
  }
  month = Math.max(0, month);
  return { day: Math.max(0, Math.min(caps.day - used.day, month)), month };
}
