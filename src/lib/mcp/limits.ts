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
}

/** True when the workspace has no monthly cap: a paid MCP Unlimited plan, or a paid Gituas PRO / MAX AI plan (both must not have lapsed). */
export function mcpUnlimited(t: McpPlanFields | null | undefined, now = Date.now()): boolean {
  if (!t) return false;
  const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
  if (t.mcpPlan === "UNLIMITED" && live(t.mcpPaidUntil)) return true;
  return !!t.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && live(t.gituasPaidUntil);
}

async function isUnlimited(tenantId: string, now: number): Promise<boolean> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { mcpPlan: true, mcpPaidUntil: true, gituasPlan: true, gituasPaidUntil: true } });
    return mcpUnlimited(t, now);
  } catch {
    return false; // unreadable: counted like Free
  }
}

export type WriteKind = "post" | "reply" | "message";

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
    kind === "post"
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
  if (!(await isUnlimited(tenantId, now))) {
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
