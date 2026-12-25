// The notice that a shop's AI is nearly used up (80 %) or used up (owner, 2026-12-25): in Gituas as a banner
// (src/app/app/ai-room-banner.tsx) and by e-mail, once per level and purchase, with a button to buy a plan or top up. It only
// reads what the AI itself decides by (src/lib/ai/meter.ts and src/lib/shop/smart-room.ts) and never charges or blocks anything:
// a failing read says nothing, and a fault here never reaches an answer to a buyer. AI_NOTICES=0 switches all of it off.

import { creditOf } from "@/lib/ai/credit";
import { budgetOf, lineMicro, OPTIONAL_SHARE } from "@/lib/ai/meter";
import { db } from "@/lib/db";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { dict, isLang, type Lang } from "@/lib/i18n";
import { AI_ROOM_WORDS } from "@/lib/i18n/ai-room-words";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";
import { aiRoomEmail, emailEnabled, sendEmail } from "@/lib/mailer";
import { AI_PLAN_LIMITS, aiPlanInForce, isAiPlan, PLAN_SELECT, workspacePlanFrom } from "@/lib/shop/plans";
import { smartShortage } from "@/lib/shop/smart-room";

import { trialOf } from "./free-trial";
import { monthKey } from "./month";
import { AI_USD, formatUsdFixed, maxPlanOpen, PERIOD_DAYS, planLabel, TOPUP_MARGIN } from "./prices";
import { baghdadDate, renewPath, topUpPath } from "./reminders";
import { WELCOME_CREDIT_USD } from "./welcome";

export type AiRoomLevel = "ok" | "low" | "out";
export type PaidAiPlan = "BASIC" | "PRO" | "MAX";

export interface AiRoom {
  level: AiRoomLevel;
  /** The paid Gituas AI plan in force, or null. */
  plan: PaidAiPlan | null;
  /** The end of its paid period; null when the allowance follows the calendar month. */
  periodEnd: Date | null;
  /** Whether work that can wait (smart replies, videos) is in use; false: the AI only reads buyers' messages. */
  optional: boolean;
  /** No AI plan, no older shop plan and no credit ever bought: what is used up is the free AI. Only read when low or out. */
  free: boolean;
  /** The last paid invoice of credit or of an AI plan, else "free": a notice is sent once for each. Only read when low or out. */
  refId: string;
  /** Without a plan in force: the AI plan it had last, when that one is still for sale. Left out: Basic is offered. */
  offer?: PaidAiPlan;
  /** Out because the older plans' monthly count of smart replies is used up in every shop that answers. */
  count?: boolean;
  /**
   * Renewing opens no new allowance now, so it is not offered: a plan next to an older shop plan (the allowance follows the calendar
   * month), or one that already runs longer than a payment would buy (given by hand: the confirm page has nothing to sell).
   */
  calendar?: boolean;
}

const DAY = 86_400_000;
/** "Low" is under this share of what there is to use: the part of the allowance for this work, and the free gift. */
const LOW_SHARE_PERCENT = 20;

export const aiNoticesOn = (): boolean => process.env.AI_NOTICES?.trim() !== "0";

/**
 * How much room is left. `optional`: the work that can wait is in use, so the line is its share of the allowance, else all of it.
 * The balance counts for what it can still buy (it is charged at cost plus the margin). Pure.
 */
export function roomLevel(i: { aiUsd: number; spentMicro: number; balanceUsd: number; giftUsd: number; optional: boolean }): AiRoomLevel {
  const line = lineMicro(i.aiUsd, i.optional ? OPTIONAL_SHARE : 1);
  const balance = Math.max(0, i.balanceUsd);
  if (i.spentMicro >= line && balance <= 0) return "out";
  // Whole micro-dollars, so that exactly 20 % left is never read as less by a float's last digit.
  const left = Math.max(0, line - i.spentMicro) + Math.round((balance / (1 + TOPUP_MARGIN)) * 1e6);
  const base = line + Math.round(i.giftUsd * 1e6);
  return left * 100 < base * LOW_SHARE_PERCENT ? "low" : "ok";
}

/**
 * Where a workspace stands, or null when there is nobody to tell: not a shop workspace, a test account, or neither a shop with its
 * automation on nor a paid AI plan. The first query alone answers that, so a page costs little for everybody else. A failing read gives null.
 */
export async function aiRoomOf(tenantId: string, now = new Date()): Promise<AiRoom | null> {
  if (!aiNoticesOn()) return null;
  try {
    const t = await db.tenant.findUnique({
      where: { id: tenantId },
      select: {
        kind: true,
        unlimited: true,
        gituasPlan: true,
        gituasPaidUntil: true,
        aiCreditUsd: true,
        stores: { select: { id: true, tenantId: true, automationEnabled: true, aiReplies: true, ...PLAN_SELECT } },
      },
    });
    if (!t || t.kind !== "MERCHANT" || t.unlimited) return null;
    const plan = aiPlanInForce(t, now.getTime());
    const own = workspacePlanFrom(t.stores, plan, now.getTime());
    if (own.name === "UNLIMITED") return null;
    const on = t.stores.filter((s) => s.automationEnabled);
    if (!plan && !on.length) return null;

    const answering = on.filter((s) => s.aiReplies);
    const optional = !!plan || answering.length > 0;
    const shopPlan = own.shops.some((p) => p !== "FREE");
    const older = !plan && shopPlan;
    const runsLonger = !!t.gituasPaidUntil && t.gituasPaidUntil.getTime() > now.getTime() + PERIOD_DAYS * DAY;
    const ok: AiRoom = { level: "ok", plan, periodEnd: null, optional, free: false, refId: "free", ...(plan && (shopPlan || runsLonger) ? { calendar: true } : {}) };
    // A running Free trial has its own count and fence: nothing is used up while it runs.
    if (!plan && !older && (await trialOf(tenantId)).kind === "active") return ok;

    const budget = await budgetOf(tenantId);
    // A failed read of the plan counts only a shop's free cents against a paid period's spend: then nothing is known.
    if (plan && budget.aiUsd < AI_PLAN_LIMITS[plan].aiUsd) return null;
    // creditOf reads a failing database as an empty balance; the row just read keeps that from saying "used up" to someone with money.
    const balanceUsd = Math.max(await creditOf(tenantId), t.aiCreditUsd ?? 0);
    let level = roomLevel({
      aiUsd: budget.aiUsd,
      spentMicro: budget.spent.total,
      balanceUsd,
      giftUsd: plan ? 0 : WELCOME_CREDIT_USD / (1 + TOPUP_MARGIN),
      optional,
    });
    // Money may be left and still no smart reply be written (the trial is over, an older plan's count is used up).
    const short = level !== "out" && answering.length ? await allShort(answering) : null;
    if (short) level = "out";
    const room: AiRoom = { ...ok, level, periodEnd: budget.period?.end ?? null, ...(short === "count" ? { count: true } : {}) };
    if (level === "ok") return room;

    const bought = await db.invoice.findFirst({
      where: { tenantId, status: "PAID", env: "live", product: { in: ["CREDITS", "AI"] } },
      orderBy: { paidAt: "desc" },
      select: { id: true },
    });
    // Without a plan in force the button offers the one it had last, so a Pro customer is not sent to Basic.
    const had = !plan && bought ? await db.invoice.findFirst({ where: { tenantId, status: "PAID", env: "live", product: "AI" }, orderBy: { paidAt: "desc" }, select: { plan: true } }) : null;
    const offer = had && isAiPlan(had.plan) && had.plan !== "FREE" && (had.plan !== "MAX" || maxPlanOpen()) ? had.plan : undefined;
    return { ...room, refId: bought?.id ?? "free", free: !plan && !older && !bought, ...(offer ? { offer } : {}) };
  } catch {
    return null;
  }
}

/** Why none of these shops can write a smart reply ("count": the monthly count stops every one of them); null when one still can. */
async function allShort(stores: Parameters<typeof smartShortage>[0][]): Promise<"count" | "other" | null> {
  let count = true;
  for (const s of stores) {
    const why = await smartShortage(s);
    if (!why) return null;
    if (why !== "count") count = false;
  }
  return count ? "count" : "other";
}

export interface RoomNotice {
  title: string;
  body: string;
  button: { label: string; path: string };
  /** A paid plan can also be renewed, where that opens a new allowance now. */
  second?: { label: string; path: string };
}

/** What the banner and the e-mail say about a workspace that is low or out, and where their buttons go (the confirm page only). */
export function roomNotice(room: AiRoom, lang: Lang, tenantId: string): RoomNotice {
  const w = AI_ROOM_WORDS[lang];
  const out = room.level === "out";
  const title = out ? w.outTitle : w.lowTitle;
  if (room.plan) {
    const name = planLabel(room.plan, lang);
    const rw = RENEW_WORDS[lang];
    const renew = !room.calendar;
    return {
      title,
      body: out ? w.outPaid(name, renew) : w.lowPaid(name, renew),
      button: { label: rw.topUp, path: topUpPath(tenantId) },
      ...(renew ? { second: { label: rw.renew, path: renewPath({ product: "AI", plan: room.plan, refId: "" }, tenantId) } } : {}),
    };
  }
  const offer = room.offer ?? "BASIC";
  const name = planLabel(offer, lang);
  const price = formatUsdFixed(AI_USD[offer]);
  const button = { label: w.planButton(name), path: renewPath({ product: "AI", plan: offer, refId: "" }, tenantId) };
  if (room.count) return { title: w.countTitle, body: w.outCount(name, price), button };
  const say = room.optional ? (out ? w.outFree : w.lowFree) : out ? w.outRead : w.lowRead;
  return { title, body: say(name, price, room.free), button };
}

/**
 * The banner's dismiss key, one for each workspace: "nearly used up" stays closed for its period or month, "used up" comes back
 * the next day.
 */
export function aiRoomKey(room: Pick<AiRoom, "level" | "periodEnd">, now: Date, tenantId: string): string {
  if (room.level === "out") return `AI.out-${tenantId}.${baghdadDate(now.getTime())}`;
  return `AI.low-${tenantId}.${room.periodEnd ? baghdadDate(room.periodEnd.getTime()) : `${monthKey(now)}-01`}`;
}

/** The answers of the last 30 days, said in the e-mail from this many on. */
const ANSWERS_SAID_FROM = 5;

async function answeredBuyers(tenantId: string, now: Date): Promise<number> {
  try {
    const stores = await db.store.findMany({ where: { tenantId }, select: { id: true }, take: 100 });
    // By message: a comment answered publicly and privately is one answer.
    const messages = await db.outboxJob.groupBy({
      by: ["messageId"],
      where: {
        storeId: { in: stores.map((s) => s.id) },
        status: "SENT",
        kind: { in: ["DM_ANSWER", "PRIVATE_REPLY", "PUBLIC_REPLY"] },
        updatedAt: { gte: new Date(now.getTime() - 30 * DAY) },
      },
    });
    return messages.length;
  } catch {
    return 0;
  }
}

export type AiRoomTold = "sent" | "failed" | "duplicate" | "quiet";

/** A mail that failed is tried again, three tries in all: how old the row must be for the next one, and what a failure then leaves. */
const RETRY: Record<string, { afterMs: number; next: string }> = {
  failed: { afterMs: DAY, next: "failed2" },
  failed2: { afterMs: 2 * DAY, next: "failed3" },
};

/**
 * Checks one workspace and e-mails its owner when it is low or out and that was not told yet. The RenewalReminder row is written
 * first (its unique key makes a second call a no-op); one whose mail failed is claimed again later (RETRY). Without an e-mail key
 * nothing is written, so the notices start by themselves once it is set. Throws on a database error: noteAiRoom and sweepAiRoom
 * catch it.
 */
export async function tellAiRoom(tenantId: string, now = new Date()): Promise<AiRoomTold> {
  if (!emailEnabled) return "quiet";
  const room = await aiRoomOf(tenantId, now);
  if (!room || room.level === "ok") return "quiet";
  const [t, stored] = await Promise.all([
    db.tenant.findUnique({ where: { id: tenantId }, select: { owner: { select: { email: true } } } }),
    db.tenantUiLang.findUnique({ where: { tenantId }, select: { lang: true } }).catch(() => null),
  ]);
  const email = t?.owner?.email;
  if (!email) return "quiet";
  const lang: Lang = stored && isLang(stored.lang) ? stored.lang : "ckb";

  const kind = room.level === "out" ? "AI_OUT" : "AI_LOW";
  const row = { tenantId, product: "AI", refId: room.refId, periodEnd: room.periodEnd ?? new Date(0) };
  // Already told; and when "used up" was told, "nearly used up" is not sent afterwards for the same purchase.
  const told = await db.renewalReminder.findMany({
    where: { ...row, kind: { in: kind === "AI_LOW" ? ["AI_LOW", "AI_OUT"] : ["AI_OUT"] } },
    select: { id: true, kind: true, channel: true, createdAt: true },
  });
  let id: string;
  let failed = "failed";
  if (told.length) {
    const mine = told.every((r) => r.kind === kind) ? told[0] : null;
    const again = mine ? RETRY[mine.channel] : undefined;
    if (!mine || !again || now.getTime() - mine.createdAt.getTime() <= again.afterMs) return "duplicate";
    // Claimed before it is sent, so two servers never both send it.
    const claim = await db.renewalReminder.updateMany({ where: { id: mine.id, channel: mine.channel }, data: { channel: "pending" } });
    if (!claim.count) return "duplicate";
    id = mine.id;
    failed = again.next;
  } else {
    try {
      id = (await db.renewalReminder.create({ data: { ...row, kind }, select: { id: true } })).id;
    } catch (e) {
      if ((e as { code?: string } | null)?.code === "P2002") return "duplicate";
      throw e;
    }
  }

  const notice = roomNotice(room, lang, tenantId);
  const answers = await answeredBuyers(tenantId, now);
  const link = (b: { label: string; path: string }) => ({ label: b.label, url: `${SHOP_ORIGIN}${b.path}` });
  const message = aiRoomEmail({
    lang,
    title: notice.title,
    lines: [...(answers >= ANSWERS_SAID_FROM ? [AI_ROOM_WORDS[lang].answers(dict(lang).fmt.num(answers))] : []), notice.body],
    button: link(notice.button),
    ...(notice.second ? { second: link(notice.second) } : {}),
    why: AI_ROOM_WORDS[lang].why,
  });
  const r = await sendEmail({ to: email, ...message });
  await db.renewalReminder.update({ where: { id }, data: r.ok ? { channel: "email", sentAt: new Date() } : { channel: failed } }).catch(() => {});
  return r.ok ? "sent" : "failed";
}

/** A workspace is checked at most this often after its messages, sooner when a message just went unanswered for lack of AI. */
const CHECK_EVERY_MS = 5 * 60_000;
const SHORT_EVERY_MS = 60_000;
/** The memory of the last checks stays this small; the oldest is forgotten first. */
const REMEMBERED = 5_000;
const checkedAt = new Map<string, number>();

/** Called after each buyer message: returns at once, never throws; the check runs by itself. */
export function noteAiRoom(tenantId: string, i: { short?: boolean } = {}): void {
  try {
    if (!aiNoticesOn()) return;
    const now = Date.now();
    const last = checkedAt.get(tenantId);
    if (last !== undefined && now - last < (i.short ? SHORT_EVERY_MS : CHECK_EVERY_MS)) return;
    checkedAt.delete(tenantId);
    checkedAt.set(tenantId, now);
    if (checkedAt.size > REMEMBERED) checkedAt.delete(checkedAt.keys().next().value!);
    void tellAiRoom(tenantId).catch((e) => console.error("[ai-room] check failed", e instanceof Error ? e.message.slice(0, 160) : "failed"));
  } catch {
    // A notice is never worth a fault in what called it.
  }
}

export interface AiRoomSweep {
  /** No e-mail key, or AI_NOTICES=0: nothing was looked at. */
  disabled?: boolean;
  checked: number;
  sent: number;
  failed: number;
}

/** The daily run stays small beside the cron's other work: what it does not reach, another day does. */
const SWEEP_MAX = 500;
const SWEEP_BUDGET_MS = 8_000;
/** Without a paid AI plan a workspace is only looked at when a buyer wrote this recently: else there is nothing to tell. */
const BUYER_DAYS = 14;

/**
 * The daily catch-up (billing cron) for workspaces whose messages did not trigger a check: every paid AI plan, and the other shops
 * that answer buyers. One after the other; one that fails never stops the rest.
 */
export async function sweepAiRoom(now = new Date()): Promise<AiRoomSweep> {
  const run: AiRoomSweep = { checked: 0, sent: 0, failed: 0 };
  if (!aiNoticesOn() || !emailEnabled) return { ...run, disabled: true };
  const rows = await db.tenant.findMany({
    where: {
      kind: "MERCHANT",
      unlimited: false,
      OR: [
        { gituasPlan: { in: ["BASIC", "PRO", "MAX"] }, gituasPaidUntil: { gt: now } },
        {
          AND: [
            { stores: { some: { automationEnabled: true } } },
            { stores: { some: { messages: { some: { direction: "INBOUND", createdAt: { gte: new Date(now.getTime() - BUYER_DAYS * DAY) } } } } } },
          ],
        },
      ],
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: SWEEP_MAX,
  });
  // Started at another place each time, so a run cut short by its time never leaves the same workspaces out.
  const start = rows.length ? Math.floor(Math.random() * rows.length) : 0;
  const started = Date.now();
  for (let n = 0; n < rows.length && Date.now() - started < SWEEP_BUDGET_MS; n++) {
    run.checked++;
    try {
      const r = await tellAiRoom(rows[(start + n) % rows.length].id, now);
      if (r === "sent") run.sent++;
      else if (r === "failed") run.failed++;
    } catch {
      run.failed++;
    }
  }
  return run;
}
