// The daily fences of the MCP write tools. They share the chat's own counters (a post counts in the same 15 a day, a change in the
// same 40 a day), so the chat and an AI app can not together do more than the workspace allows; outbound words (a public reply or a
// private message) have their own day and hour fences on top. A call that did not happen gives its places back.
// On top of the fences, a Free workspace has a calendar-month allowance of write actions (F-10); reads are free and never counted.
import { baghdadDay, takeDaily } from "@/lib/ai/slots";
import { ACTIONS_PER_DAY, MCP_OUTBOUND_PER_DAY, MCP_OUTBOUND_PER_HOUR, POSTS_PER_DAY } from "@/lib/chat/budget";
import { mcpPayLink, MCP_PRICE_LABEL } from "@/lib/billing/pay-link";
import { db } from "@/lib/db";
import { mcpWords } from "@/lib/i18n/mcp-words";

// The same metric names the chat uses (src/lib/chat/confirm.ts); the outbound ones are ours.
export const ACTIONS_METRIC = "chat_action_day";
export const POSTS_METRIC = "chat_post_day";
export const OUTBOUND_METRIC = "mcp_outbound_day";
export const outboundHourMetric = (now = Date.now()): string => `mcp_outbound_h_${new Date(now + 3 * 3_600_000).toISOString().slice(0, 13)}`;

/** Write actions a month on the Free MCP plan (post_now, schedule_post, reply_to_comment, send_message; reads are not counted). */
export const FREE_MCP_ACTIONS_PER_MONTH = 30;
export const MCP_MONTH_METRIC = "mcp_action_month";
/** The Gituas AI plans that include MCP Unlimited. */
const AI_PLANS_WITH_MCP = new Set(["PRO", "MAX"]);
/** A Free workspace is warned when this many or fewer of its monthly actions are left. */
export const FREE_WARN_AT = 5;

/** The month a monthly place is counted in (Baghdad calendar, like the day fences), YYYY-MM. */
export const mcpMonth = (now = Date.now()): string => baghdadDay(now).slice(0, 7);

export interface McpPlanFields {
  mcpPlan?: string | null;
  mcpPaidUntil?: Date | null;
  gituasPlan?: string | null;
  gituasPaidUntil?: Date | null;
  /** A redeemed test code (Settings > Test code) removes every limit, the /mcp month included. */
  unlimited?: boolean | null;
}

/** True when the workspace has no monthly cap: a redeemed test code, a paid MCP Unlimited plan, or a paid Gituas PRO / MAX AI plan (both must not have lapsed). */
export function mcpUnlimited(t: McpPlanFields | null | undefined, now = Date.now()): boolean {
  if (!t) return false;
  if (t.unlimited) return true;
  const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
  if (t.mcpPlan === "UNLIMITED" && live(t.mcpPaidUntil)) return true;
  return !!t.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && live(t.gituasPaidUntil);
}

async function isUnlimited(tenantId: string, now: number): Promise<boolean> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { mcpPlan: true, mcpPaidUntil: true, gituasPlan: true, gituasPaidUntil: true, unlimited: true } });
    return mcpUnlimited(t, now);
  } catch {
    return false; // unreadable: counted like Free
  }
}

/**
 * "change" is a setting of the shop's own account (a template, quick questions, a menu, a map pin, order notices): it sends nothing to
 * anyone, so it is held only by the day's change fence (40 a day, shared with the chat) and never uses the Free plan's monthly allowance.
 */
export type WriteKind = "post" | "reply" | "message" | "change";

/** The first day of the month after the one `now` is in (Baghdad calendar), YYYY-MM-DD: when the monthly allowance starts again. */
export function monthResetsOn(now = Date.now()): string {
  const [y, m] = mcpMonth(now).split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

export interface Taken {
  metric: string;
  /** Set for a monthly place: the month it was counted in (the day fences use today's day). */
  month?: string;
}

/** The facts of a refusal for the monthly allowance, for the models that read JSON (the sentence says the same in words). */
export interface MonthFullData {
  limit: number;
  used: number;
  resetsOn: string;
  payUrl: string;
  price: string;
}

export type TakeResult =
  // `used` (Free only): this month's count after this call, so the caller can warn when little is left.
  | { ok: true; taken: Taken[]; used?: number }
  // `monthFull` is set when the monthly allowance refused.
  | { ok: false; sentence: string; monthFull?: MonthFullData };

/** The soft warning after a successful Free write that leaves FREE_WARN_AT or fewer of the month's allowance; null when there is nothing to say. */
export function monthWarning(tenantId: string, used: number | undefined, now = Date.now()): { free_left: number; sentence: string } | null {
  if (used == null) return null; // an unlimited plan counts nothing
  const left = Math.max(0, FREE_MCP_ACTIONS_PER_MONTH - used);
  if (left > FREE_WARN_AT) return null;
  return { free_left: left, sentence: mcpWords("en").refuse.monthLow(left, FREE_MCP_ACTIONS_PER_MONTH, monthResetsOn(now), mcpPayLink(tenantId)) };
}

/** Places given back for a call that did not happen. */
export async function giveBackSlots(tenantId: string, taken: readonly Taken[]): Promise<void> {
  for (const t of taken) {
    await db.usage.updateMany({ where: { tenantId, month: t.month ?? baghdadDay(), metric: t.metric, count: { gt: 0 } }, data: { count: { decrement: 1 } } }).catch(() => undefined);
  }
}

/**
 * Takes this call's place in every fence it belongs to. The first fence that is full refuses the call (with the plain sentence and
 * the count left, which is 0 for the fence that refused) and gives back what was taken before it.
 */
export async function takeSlots(tenantId: string, kind: WriteKind, now = Date.now()): Promise<TakeResult> {
  const w = mcpWords("en").refuse;
  const steps: { metric: string; cap: number; sentence: string }[] =
    kind === "change"
      ? [{ metric: ACTIONS_METRIC, cap: ACTIONS_PER_DAY, sentence: w.actionLeft(0) }]
      : kind === "post"
      ? [
          { metric: ACTIONS_METRIC, cap: ACTIONS_PER_DAY, sentence: w.actionLeft(0) },
          { metric: POSTS_METRIC, cap: POSTS_PER_DAY, sentence: w.postLeft(0) },
        ]
      : [
          { metric: outboundHourMetric(now), cap: MCP_OUTBOUND_PER_HOUR, sentence: w.burst },
          { metric: OUTBOUND_METRIC, cap: MCP_OUTBOUND_PER_DAY, sentence: kind === "reply" ? w.replyLeft(0) : w.messageLeft(0) },
          { metric: ACTIONS_METRIC, cap: ACTIONS_PER_DAY, sentence: w.actionLeft(0) },
        ];
  const taken: Taken[] = [];
  let monthUsed: number | undefined;
  // The month's allowance is taken first, so a call that is over it does not use up any of today's places.
  if (kind !== "change" && !(await isUnlimited(tenantId, now))) {
    const month = mcpMonth(now);
    const used = (await db.usage.upsert({ where: { tenantId_month_metric: { tenantId, month, metric: MCP_MONTH_METRIC } }, create: { tenantId, month, metric: MCP_MONTH_METRIC, count: 1 }, update: { count: { increment: 1 } }, select: { count: true } })).count;
    if (used > FREE_MCP_ACTIONS_PER_MONTH) {
      await giveBackSlots(tenantId, [{ metric: MCP_MONTH_METRIC, month }]);
      const payUrl = mcpPayLink(tenantId);
      const resetsOn = monthResetsOn(now);
      return {
        ok: false,
        sentence: w.monthFull(FREE_MCP_ACTIONS_PER_MONTH, resetsOn, payUrl),
        monthFull: { limit: FREE_MCP_ACTIONS_PER_MONTH, used: FREE_MCP_ACTIONS_PER_MONTH, resetsOn, payUrl, price: MCP_PRICE_LABEL },
      };
    }
    monthUsed = used;
    taken.push({ metric: MCP_MONTH_METRIC, month });
  }
  for (const s of steps) {
    if ((await takeDaily(tenantId, s.metric, 1, s.cap)) < 1) {
      await giveBackSlots(tenantId, taken);
      return { ok: false, sentence: s.sentence };
    }
    taken.push({ metric: s.metric });
  }
  return { ok: true, taken, ...(monthUsed != null ? { used: monthUsed } : {}) };
}

export interface Left {
  posts: number;
  changes: number;
  outbound: number;
}

/** What is left of today's fences (null when it cannot be read: the call already happened and is not undone by that). */
export async function leftToday(tenantId: string): Promise<Left | null> {
  try {
    const rows = await db.usage.findMany({ where: { tenantId, month: baghdadDay(), metric: { in: [ACTIONS_METRIC, POSTS_METRIC, OUTBOUND_METRIC] } }, select: { metric: true, count: true } });
    const used = (m: string) => rows.find((r) => r.metric === m)?.count ?? 0;
    const left = (cap: number, m: string) => Math.max(0, cap - used(m));
    return { posts: left(POSTS_PER_DAY, POSTS_METRIC), changes: left(ACTIONS_PER_DAY, ACTIONS_METRIC), outbound: left(MCP_OUTBOUND_PER_DAY, OUTBOUND_METRIC) };
  } catch {
    return null;
  }
}

export type PlanName = "Free" | "MCP Unlimited" | "PRO" | "MAX";

/** What get_plan and list_accounts tell the AI app about the workspace's plan and this month's allowance (dates are Baghdad calendar days). */
export interface PlanInfo {
  plan: PlanName;
  unlimited: boolean;
  /** The day the paid plan ends (null on Free). */
  paidUntil: string | null;
  /** Free only, and only when a paid plan ran out: which one and the day it ended. */
  lapsed: { plan: PlanName; on: string } | null;
  month: string;
  /** Free only (null on an unlimited plan, which counts nothing). */
  limit: number | null;
  used: number | null;
  left: number | null;
  restartsOn: string | null;
  payUrl: string | null;
  price: string | null;
}

const day = (d: Date): string => baghdadDay(d.getTime());

/**
 * The workspace's plan for MCP, from the same rule the write fences use (mcpUnlimited): a live PRO / MAX AI plan or a live MCP Unlimited
 * plan has no monthly cap; anything else, a lapsed plan included, is Free with FREE_MCP_ACTIONS_PER_MONTH. Reading counts nothing.
 * Null when it cannot be read.
 */
export async function readPlan(tenantId: string, now = Date.now()): Promise<PlanInfo | null> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { mcpPlan: true, mcpPaidUntil: true, gituasPlan: true, gituasPaidUntil: true, unlimited: true } });
    const month = mcpMonth(now);
    if (mcpUnlimited(t, now)) {
      const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
      const ai = !!t?.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && live(t.gituasPaidUntil);
      const plan: PlanName = ai ? (t!.gituasPlan as "PRO" | "MAX") : "MCP Unlimited";
      const until = ai ? t!.gituasPaidUntil : t!.mcpPlan === "UNLIMITED" && live(t!.mcpPaidUntil) ? t!.mcpPaidUntil : null;
      return { plan, unlimited: true, paidUntil: until ? day(until) : null, lapsed: null, month, limit: null, used: null, left: null, restartsOn: null, payUrl: null, price: null };
    }
    // Free. A plan that ran out is named, so the AI can say "it ended on ...".
    const ended: { plan: PlanName; at: Date }[] = [];
    if (t?.mcpPlan === "UNLIMITED" && t.mcpPaidUntil) ended.push({ plan: "MCP Unlimited", at: t.mcpPaidUntil });
    if (t?.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && t.gituasPaidUntil) ended.push({ plan: t.gituasPlan as "PRO" | "MAX", at: t.gituasPaidUntil });
    ended.sort((a, b) => b.at.getTime() - a.at.getTime());
    const row = await db.usage.findUnique({ where: { tenantId_month_metric: { tenantId, month, metric: MCP_MONTH_METRIC } }, select: { count: true } });
    const used = Math.min(FREE_MCP_ACTIONS_PER_MONTH, Math.max(0, row?.count ?? 0));
    return {
      plan: "Free",
      unlimited: false,
      paidUntil: null,
      lapsed: ended[0] ? { plan: ended[0].plan, on: day(ended[0].at) } : null,
      month,
      limit: FREE_MCP_ACTIONS_PER_MONTH,
      used,
      left: FREE_MCP_ACTIONS_PER_MONTH - used,
      restartsOn: monthResetsOn(now),
      payUrl: mcpPayLink(tenantId),
      price: MCP_PRICE_LABEL,
    };
  } catch {
    return null;
  }
}

/** The sentence get_plan ends with: an instruction to the AI app to tell the user in the user's language and show the pay link unchanged. */
export function planSentence(p: PlanInfo): string {
  const w = mcpWords("en").plan;
  if (p.unlimited) return w.unlimited(p.plan, p.paidUntil ?? "");
  const free = w.free(p.left ?? 0, p.limit ?? FREE_MCP_ACTIONS_PER_MONTH, p.restartsOn ?? "", p.payUrl ?? "");
  return p.lapsed ? `${w.lapsed(p.lapsed.plan, p.lapsed.on)} ${free}` : free;
}

/** The one line list_accounts adds so the AI app knows the plan early; the pay link only appears when the allowance is low or used up. */
export function planLine(p: PlanInfo): string {
  const w = mcpWords("en").plan;
  if (p.unlimited) return w.lineUnlimited(p.plan);
  const left = p.left ?? 0;
  return left <= FREE_WARN_AT ? w.lineFreeLow(left, p.limit ?? FREE_MCP_ACTIONS_PER_MONTH, p.payUrl ?? "") : w.lineFree(left, p.limit ?? FREE_MCP_ACTIONS_PER_MONTH);
}
