// The counters of the MCP write tools. They share the chat's own counters (src/lib/chat/budget.ts). Owner decision 2026-12-07: a
// subscriber has no limit from us but the plan they paid for, so the daily and hourly fences (changes, posts, outbound words) are NO_CAP
// and always grant; the counters are still written, harmlessly, and a call that did not happen gives its places back.
// What stays is the Free plan itself (F-10): a Free workspace has a calendar-month allowance per kind of write: posts, comment replies and
// messages each have their own bucket, so a reply never uses a post. Own-account settings ("change") are not counted. Reads that call a
// social platform have a fair-use limit per day on the Free plan only (300); a paid plan has none; reads that never leave Gituas are free and uncounted.
import { baghdadDay, takeDaily } from "@/lib/ai/slots";
import { ACTIONS_PER_DAY, MCP_OUTBOUND_PER_DAY, MCP_OUTBOUND_PER_HOUR, POSTS_PER_DAY } from "@/lib/chat/budget";
import { mcpMonthUsdLastKnown, mcpUsdFor } from "@/lib/billing/mcp-offer";
import { mcpOfferPhrase } from "@/lib/billing/mcp-offer-words";
import { MCP_YEAR_PRICE_LABEL, mcpPayLink, mcpPriceLabel, mcpYearPayLink } from "@/lib/billing/pay-link";
import { AI_USD, formatUsd, MCP_USD } from "@/lib/billing/prices";
import { phaseOf, renewPath, whenWords } from "@/lib/billing/reminders";
import { db } from "@/lib/db";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { mcpWords } from "@/lib/i18n/mcp-words";
import type { ClientFamily } from "@/lib/mcp/client-trust";
import { PLANS_PAGE, planLink, planWords } from "@/lib/mcp/plan-voice";

// The same metric names the chat uses (src/lib/chat/confirm.ts); the outbound ones are ours.
export const ACTIONS_METRIC = "chat_action_day";
export const POSTS_METRIC = "chat_post_day";
export const OUTBOUND_METRIC = "mcp_outbound_day";
export const outboundHourMetric = (now = Date.now()): string => `mcp_outbound_h_${new Date(now + 3 * 3_600_000).toISOString().slice(0, 13)}`;

/** What a Free MCP workspace may do in a Baghdad calendar month: posts (every tool of kind "post"), comment replies (kind "reply") and messages (kind "message"). */
export const FREE_MCP_POSTS_PER_MONTH = 30;
export const FREE_MCP_REPLIES_PER_MONTH = 100;
export const FREE_MCP_MESSAGES_PER_MONTH = 100;
/** Platform reads a day (a read tool that calls a social platform): the Free plan's fair-use limit. A paid plan has no daily read count. */
export const FREE_MCP_READS_PER_DAY = 300;
/** The posts bucket keeps its old name, so the counts of this month carry on. */
export const MCP_MONTH_METRIC = "mcp_action_month";
export const MCP_REPLY_MONTH_METRIC = "mcp_reply_month";
export const MCP_MESSAGE_MONTH_METRIC = "mcp_message_month";
export const MCP_READ_DAY_METRIC = "mcp_read_day";
/** Marks the day on which a write already said that the plan is about to end. */
export const PLAN_END_METRIC = "plan_end_told_day";

/** The kinds of write that use a monthly bucket on the Free plan. */
export type MonthKind = "post" | "reply" | "message";
export const MONTH_BUCKETS: Record<MonthKind, { metric: string; limit: number; warnAt: number }> = {
  post: { metric: MCP_MONTH_METRIC, limit: FREE_MCP_POSTS_PER_MONTH, warnAt: 5 },
  reply: { metric: MCP_REPLY_MONTH_METRIC, limit: FREE_MCP_REPLIES_PER_MONTH, warnAt: 10 },
  message: { metric: MCP_MESSAGE_MONTH_METRIC, limit: FREE_MCP_MESSAGES_PER_MONTH, warnAt: 10 },
};
/** The Gituas AI plans that include MCP Unlimited. */
const AI_PLANS_WITH_MCP = new Set(["PRO", "MAX"]);
/** A Free workspace is warned when this many or fewer of its monthly posts are left (10 for replies and messages: see MONTH_BUCKETS). */
export const FREE_WARN_AT = MONTH_BUCKETS.post.warnAt;

/** The month a monthly place is counted in (Baghdad calendar, like the day fences), YYYY-MM. */
export const mcpMonth = (now = Date.now()): string => baghdadDay(now).slice(0, 7);

export interface McpPlanFields {
  mcpPlan?: string | null;
  mcpPaidUntil?: Date | null;
  gituasPlan?: string | null;
  gituasPaidUntil?: Date | null;
  /** Limits switched off by a test code: such a workspace is never told that a plan is ending. */
  unlimited?: boolean | null;
}

/** True when the workspace has no monthly cap: a paid MCP Unlimited plan, or a paid Gituas PRO / MAX AI plan (both must not have lapsed). */
export function mcpUnlimited(t: McpPlanFields | null | undefined, now = Date.now()): boolean {
  if (!t) return false;
  const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
  if (t.mcpPlan === "UNLIMITED" && live(t.mcpPaidUntil)) return true;
  return !!t.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && live(t.gituasPaidUntil);
}

const PLAN_SELECT = { mcpPlan: true, mcpPaidUntil: true, gituasPlan: true, gituasPaidUntil: true, unlimited: true } as const;

async function planRow(tenantId: string): Promise<McpPlanFields | null> {
  try {
    return await db.tenant.findUnique({ where: { id: tenantId }, select: PLAN_SELECT });
  } catch {
    return null; // unreadable: counted like Free
  }
}

/** The plan that keeps a workspace unlimited, when it ends today or in the next 3 Baghdad days (the same days as the e-mails). */
export interface PlanEnding {
  plan: "MCP Unlimited" | "PRO" | "MAX";
  on: string;
  days: number;
}

/**
 * Null when nothing is about to end. With both plans live the later one counts (unlimited lasts until then), so a renewal, or another
 * plan that runs longer, says nothing; so does a plan given by hand far ahead, and a workspace whose limits a test code switched off.
 */
export function planEnding(t: McpPlanFields | null | undefined, now = Date.now()): PlanEnding | null {
  if (!t || t.unlimited) return null;
  const live: { plan: PlanEnding["plan"]; until: Date }[] = [];
  if (t.mcpPlan === "UNLIMITED" && t.mcpPaidUntil && t.mcpPaidUntil.getTime() > now) live.push({ plan: "MCP Unlimited", until: t.mcpPaidUntil });
  if (t.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && t.gituasPaidUntil && t.gituasPaidUntil.getTime() > now) live.push({ plan: t.gituasPlan as "PRO" | "MAX", until: t.gituasPaidUntil });
  const last = live.sort((a, b) => b.until.getTime() - a.until.getTime())[0];
  const p = last ? phaseOf(last.until, new Date(now)) : null;
  return p ? { plan: last.plan, on: baghdadDay(last.until.getTime()), days: p.days } : null;
}

/** How to renew it: the payment link of this workspace (a PRO / MAX plan: the address the reminder e-mail uses) and what it costs this workspace now. */
async function renewalOf(tenantId: string, e: PlanEnding): Promise<PlanEnding & { payUrl: string; price: string }> {
  if (e.plan === "MCP Unlimited") return { ...e, payUrl: mcpPayLink(tenantId), price: mcpPriceLabel(await mcpUsdFor(tenantId)) };
  return { ...e, payUrl: `${SHOP_ORIGIN}${renewPath({ product: "AI", plan: e.plan, refId: "" }, tenantId)}`, price: `${formatUsd(AI_USD[e.plan])}/month` };
}

/** The sentence about a plan that is about to end. ChatGPT gets the plans page: no payment link and no price (plan-voice.ts). */
function endingSentence(e: PlanEnding & { payUrl: string; price: string }, client?: ClientFamily): string {
  const name = e.plan === "MCP Unlimited" ? e.plan : `Gituas AI ${e.plan}`;
  return planWords(client).plan.ending(name, e.on, whenWords(e.days, "en"), client === "openai" ? PLANS_PAGE : e.payUrl, e.price);
}

/**
 * The line a successful write ends with while the plan is about to end: once per workspace and Baghdad day, "" otherwise. `ending`
 * comes from takeSlots, so a plan that is not ending costs nothing here. It never throws: the write is already done.
 */
export async function planEndNote(tenantId: string, ending: PlanEnding | undefined, client?: ClientFamily): Promise<string> {
  if (!ending) return "";
  try {
    if ((await takeDaily(tenantId, PLAN_END_METRIC, 1, 1)) < 1) return "";
    return `\n${endingSentence(await renewalOf(tenantId, ending), client)}`;
  } catch {
    return "";
  }
}

/**
 * "change" is a setting of the shop's own account (a template, quick questions, a menu, a map pin, order notices): it sends nothing to
 * anyone and never uses the Free plan's monthly allowance.
 * A post, a comment reply and a message each use their own monthly bucket on the Free plan (the daily and hourly fences never refuse).
 */
export type WriteKind = "post" | "reply" | "message" | "change";
export const isMonthKind = (k: WriteKind): k is MonthKind => k === "post" || k === "reply" || k === "message";

/** The first day of the month after the one `now` is in (Baghdad calendar), YYYY-MM-DD: when the monthly allowance starts again. */
export function monthResetsOn(now = Date.now()): string {
  const [y, m] = mcpMonth(now).split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

export interface Taken {
  metric: string;
  /** How many places this entry holds (a batch takes one entry for all its sends); 1 when left out. */
  amount?: number;
  /** Set for a monthly place: the month it was counted in (the day fences use today's day). */
  month?: string;
}

/** The facts of a refusal for the monthly allowance, for the models that read JSON (the sentence says the same in words). */
export interface MonthFullData {
  kind: MonthKind;
  limit: number;
  used: number;
  resetsOn: string;
  /** Not for ChatGPT, whose directory allows no payment link or price: it gets plansPage instead. */
  payUrl?: string;
  price?: string;
  /** The yearly plan (twelve months for the price of eleven) and its own payment link; not for ChatGPT either. */
  yearPrice?: string;
  yearPayUrl?: string;
  plansPage?: string;
}

export type TakeResult =
  // `used` (Free only): this month's count after this call, so the caller can warn when little is left.
  // `ending`: the paid plan is about to end (planEndNote says it after a write that went through).
  | { ok: true; taken: Taken[]; used?: number; ending?: PlanEnding }
  // `monthFull` is set when the monthly allowance refused.
  | { ok: false; sentence: string; monthFull?: MonthFullData };

/** The price phrase of the sentences (not ChatGPT's, whose words leave it out): this workspace's monthly price, the year and its payment link. */
const offerOf = (tenantId: string, monthUsd: number): string => mcpOfferPhrase("en", monthUsd, mcpYearPayLink(tenantId));

/** The soft warning after a successful Free write that leaves the bucket's warnAt or fewer (5 posts, 10 replies or messages); null when there is nothing to say (`used` is unset on an unlimited plan and for a change). */
export function monthWarning(tenantId: string, kind: WriteKind, used: number | undefined, now = Date.now(), client?: ClientFamily): { free_left: number; kind: MonthKind; sentence: string } | null {
  if (used == null || !isMonthKind(kind)) return null;
  const b = MONTH_BUCKETS[kind];
  const left = Math.max(0, b.limit - used);
  if (left > b.warnAt) return null;
  return { free_left: left, kind, sentence: planWords(client).refuse.monthLow(kind, left, b.limit, monthResetsOn(now), planLink(tenantId, client), offerOf(tenantId, mcpMonthUsdLastKnown(tenantId))) };
}

/** Places given back for a call that did not happen. */
export async function giveBackSlots(tenantId: string, taken: readonly Taken[]): Promise<void> {
  for (const t of taken) {
    const amount = t.amount ?? 1;
    await db.usage.updateMany({ where: { tenantId, month: t.month ?? baghdadDay(), metric: t.metric, count: amount > 1 ? { gte: amount } : { gt: 0 } }, data: { count: { decrement: amount } } }).catch(() => undefined);
  }
}

/**
 * Takes this call's place in every fence it belongs to. The first fence that is full refuses the call (with the plain sentence and
 * the count left, which is 0 for the fence that refused) and gives back what was taken before it. `count` is how many sends one call holds
 * (a batch of comment replies): every fence takes that many places, all or nothing, and a paced batch is not a burst, so the hour fence
 * (which only keeps a quick loop of single calls in check) is left out when count is more than one.
 */
export async function takeSlots(tenantId: string, kind: WriteKind, now = Date.now(), count = 1, client?: ClientFamily): Promise<TakeResult> {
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
          ...(count > 1 ? [] : [{ metric: outboundHourMetric(now), cap: MCP_OUTBOUND_PER_HOUR, sentence: w.burst }]),
          { metric: OUTBOUND_METRIC, cap: MCP_OUTBOUND_PER_DAY, sentence: kind === "reply" ? w.replyLeft(0) : w.messageLeft(0) },
          { metric: ACTIONS_METRIC, cap: ACTIONS_PER_DAY, sentence: w.actionLeft(0) },
        ];
  const taken: Taken[] = [];
  let monthUsed: number | undefined;
  // The month's allowance is taken first, so a call that is over it does not use up any of today's places. A post, a reply and a message each count in their own bucket.
  const plan = isMonthKind(kind) ? await planRow(tenantId) : null;
  if (isMonthKind(kind) && !mcpUnlimited(plan, now)) {
    const bucket = MONTH_BUCKETS[kind];
    const month = mcpMonth(now);
    const used = (await db.usage.upsert({ where: { tenantId_month_metric: { tenantId, month, metric: bucket.metric } }, create: { tenantId, month, metric: bucket.metric, count }, update: { count: { increment: count } }, select: { count: true } })).count;
    if (used > bucket.limit) {
      await giveBackSlots(tenantId, [{ metric: bucket.metric, month, ...(count > 1 ? { amount: count } : {}) }]);
      const url = planLink(tenantId, client);
      const resetsOn = monthResetsOn(now);
      const monthUsd = await mcpUsdFor(tenantId);
      return {
        ok: false,
        sentence: planWords(client).refuse.monthFull(kind, bucket.limit, resetsOn, url, offerOf(tenantId, monthUsd)),
        monthFull: { kind, limit: bucket.limit, used: bucket.limit, resetsOn, ...(client === "openai" ? { plansPage: url } : { payUrl: url, price: mcpPriceLabel(monthUsd), yearPrice: MCP_YEAR_PRICE_LABEL, yearPayUrl: mcpYearPayLink(tenantId) }) },
      };
    }
    monthUsed = used;
    taken.push({ metric: bucket.metric, month, ...(count > 1 ? { amount: count } : {}) });
  }
  for (const s of steps) {
    const got = await takeDaily(tenantId, s.metric, count, s.cap);
    if (got < count) {
      // All or nothing: what this fence did grant goes back with the rest.
      if (got > 0) taken.push({ metric: s.metric, ...(got > 1 ? { amount: got } : {}) });
      await giveBackSlots(tenantId, taken);
      return { ok: false, sentence: s.sentence };
    }
    taken.push({ metric: s.metric, ...(count > 1 ? { amount: count } : {}) });
  }
  const ending = planEnding(plan, now);
  return { ok: true, taken, ...(monthUsed != null ? { used: monthUsed } : {}), ...(ending ? { ending } : {}) };
}

export type ReadTake =
  | { ok: true; taken: Taken[] }
  | { ok: false; sentence: string };

/**
 * Takes this call's place in the day's platform-read count: 300 a day on the Free plan (a fair-use limit, with the pay link when it is
 * full). A paid plan has no daily read count: nothing is taken and the read goes ahead. A read that is refused costs nothing. If the
 * count cannot be kept (the database does not answer) the read goes ahead: a read never changes anything.
 */
export async function takeRead(tenantId: string, now = Date.now(), client?: ClientFamily): Promise<ReadTake> {
  try {
    if (mcpUnlimited(await planRow(tenantId), now)) return { ok: true, taken: [] };
    const cap = FREE_MCP_READS_PER_DAY;
    if ((await takeDaily(tenantId, MCP_READ_DAY_METRIC, 1, cap)) < 1) {
      return { ok: false, sentence: planWords(client).refuse.readsFull(cap, planLink(tenantId, client), offerOf(tenantId, await mcpUsdFor(tenantId))) };
    }
    return { ok: true, taken: [{ metric: MCP_READ_DAY_METRIC }] };
  } catch {
    return { ok: true, taken: [] };
  }
}

export interface Left {
  posts: number;
  changes: number;
  outbound: number;
}

/**
 * What is left of today's fences. There are none to report any more (a subscriber has no daily count limit, owner decision 2026-12-07),
 * so this says nothing and a tool result carries no "left today" figure the AI app could repeat to the user as a cap. Kept so callers
 * and the result shape do not change.
 */
export async function leftToday(_tenantId: string): Promise<Left | null> {
  return null;
}

export type PlanName = "Free" | "MCP Unlimited" | "PRO" | "MAX";

export interface PlanBucket {
  limit: number;
  used: number;
  left: number;
}

/** What get_plan and list_accounts tell the AI app about the workspace's plan and this month's allowance (dates are Baghdad calendar days). */
export interface PlanInfo {
  plan: PlanName;
  unlimited: boolean;
  /** The day the paid plan ends (null on Free). */
  paidUntil: string | null;
  /** Free only, and only when a paid plan ran out: which one and the day it ended. */
  lapsed: { plan: PlanName; on: string } | null;
  month: string;
  /** Free only (null on an unlimited plan, which counts no month): the posts bucket, kept under these names for clients that read them. */
  limit: number | null;
  used: number | null;
  left: number | null;
  /** Free only: the three monthly buckets (posts, comment replies, messages) and the day's platform reads. */
  buckets: Record<MonthKind, PlanBucket> | null;
  reads: { used: number; limit: number; left: number } | null;
  restartsOn: string | null;
  payUrl: string | null;
  price: string | null;
  /** This workspace's monthly price in dollars, the yearly price and the yearly payment link (null on an unlimited plan). */
  monthUsd: number | null;
  yearPrice: string | null;
  yearPayUrl: string | null;
  /** Set only while the plan that gives unlimited MCP ends within 3 days: how to renew it. */
  ending?: PlanEnding & { payUrl: string; price: string };
}

const day = (d: Date): string => baghdadDay(d.getTime());

/**
 * The workspace's plan for MCP, from the same rule the write fences use (mcpUnlimited): a live PRO / MAX AI plan or a live MCP Unlimited
 * plan has no monthly cap; anything else, a lapsed plan included, is Free with its monthly buckets and its day's reads.
 * Null when it cannot be read.
 */
export async function readPlan(tenantId: string, now = Date.now()): Promise<PlanInfo | null> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: PLAN_SELECT });
    const month = mcpMonth(now);
    if (mcpUnlimited(t, now)) {
      const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
      const ai = !!t?.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && live(t.gituasPaidUntil);
      const plan: PlanName = ai ? (t!.gituasPlan as "PRO" | "MAX") : "MCP Unlimited";
      const until = ai ? t!.gituasPaidUntil! : t!.mcpPaidUntil!;
      const ending = planEnding(t, now);
      return { ...(ending ? { ending: await renewalOf(tenantId, ending) } : {}), plan, unlimited: true, paidUntil: day(until), lapsed: null, month, limit: null, used: null, left: null, buckets: null, reads: null, restartsOn: null, payUrl: null, price: null, monthUsd: null, yearPrice: null, yearPayUrl: null };
    }
    // Free. A plan that ran out is named, so the AI can say "it ended on ...".
    const ended: { plan: PlanName; at: Date }[] = [];
    if (t?.mcpPlan === "UNLIMITED" && t.mcpPaidUntil) ended.push({ plan: "MCP Unlimited", at: t.mcpPaidUntil });
    if (t?.gituasPlan && AI_PLANS_WITH_MCP.has(t.gituasPlan) && t.gituasPaidUntil) ended.push({ plan: t.gituasPlan as "PRO" | "MAX", at: t.gituasPaidUntil });
    ended.sort((a, b) => b.at.getTime() - a.at.getTime());
    const read = async (m: string, metric: string): Promise<number> => Math.max(0, (await db.usage.findUnique({ where: { tenantId_month_metric: { tenantId, month: m, metric } }, select: { count: true } }))?.count ?? 0);
    const [postsUsed, repliesUsed, messagesUsed, readsToday] = await Promise.all([
      read(month, MONTH_BUCKETS.post.metric),
      read(month, MONTH_BUCKETS.reply.metric),
      read(month, MONTH_BUCKETS.message.metric),
      read(baghdadDay(now), MCP_READ_DAY_METRIC),
    ]);
    const usedOf: Record<MonthKind, number> = { post: postsUsed, reply: repliesUsed, message: messagesUsed };
    const bucketOf = (k: MonthKind): PlanBucket => {
      const used = Math.min(MONTH_BUCKETS[k].limit, usedOf[k]);
      return { limit: MONTH_BUCKETS[k].limit, used, left: MONTH_BUCKETS[k].limit - used };
    };
    const buckets = { post: bucketOf("post"), reply: bucketOf("reply"), message: bucketOf("message") };
    const readsUsed = Math.min(FREE_MCP_READS_PER_DAY, readsToday);
    const monthUsd = await mcpUsdFor(tenantId);
    return {
      plan: "Free",
      unlimited: false,
      paidUntil: null,
      lapsed: ended[0] ? { plan: ended[0].plan, on: day(ended[0].at) } : null,
      month,
      limit: buckets.post.limit,
      used: buckets.post.used,
      left: buckets.post.left,
      buckets,
      reads: { used: readsUsed, limit: FREE_MCP_READS_PER_DAY, left: FREE_MCP_READS_PER_DAY - readsUsed },
      restartsOn: monthResetsOn(now),
      payUrl: planLink(tenantId),
      price: mcpPriceLabel(monthUsd),
      monthUsd,
      yearPrice: MCP_YEAR_PRICE_LABEL,
      yearPayUrl: mcpYearPayLink(tenantId),
    };
  } catch {
    return null;
  }
}

const FALLBACK: Record<MonthKind, PlanBucket> = { post: { limit: FREE_MCP_POSTS_PER_MONTH, used: 0, left: FREE_MCP_POSTS_PER_MONTH }, reply: { limit: FREE_MCP_REPLIES_PER_MONTH, used: 0, left: FREE_MCP_REPLIES_PER_MONTH }, message: { limit: FREE_MCP_MESSAGES_PER_MONTH, used: 0, left: FREE_MCP_MESSAGES_PER_MONTH } };

/** The link the plan's sentences carry: its payment link, or the plans page for ChatGPT. */
const linkOf = (p: PlanInfo, client?: ClientFamily): string => (client === "openai" ? PLANS_PAGE : (p.payUrl ?? ""));

/** The sentence get_plan ends with: an instruction to the AI app to tell the user in the user's language and show the pay link unchanged (ChatGPT: the plans page). */
export function planSentence(p: PlanInfo, client?: ClientFamily): string {
  const w = planWords(client).plan;
  if (p.unlimited) return [w.unlimited(p.plan, p.paidUntil ?? ""), ...(p.ending ? [endingSentence(p.ending, client)] : [])].join(" ");
  const b = p.buckets ?? FALLBACK;
  const free = w.free(b.post.left, b.post.limit, b.reply.left, b.reply.limit, b.message.left, b.message.limit, p.reads?.used ?? 0, p.reads?.limit ?? FREE_MCP_READS_PER_DAY, p.restartsOn ?? "", linkOf(p, client), mcpOfferPhrase("en", p.monthUsd ?? MCP_USD.UNLIMITED, p.yearPayUrl ?? ""));
  return p.lapsed ? `${w.lapsed(p.lapsed.plan, p.lapsed.on)} ${free}` : free;
}

/** The one line list_accounts adds so the AI app knows the plan early; the pay link only appears when a monthly bucket is low or used up. */
export function planLine(p: PlanInfo, client?: ClientFamily): string {
  const w = planWords(client).plan;
  if (p.unlimited) return [w.lineUnlimited(p.plan), ...(p.ending ? [endingSentence(p.ending, client)] : [])].join(" ");
  const b = p.buckets ?? FALLBACK;
  const low = (Object.keys(MONTH_BUCKETS) as MonthKind[]).some((k) => b[k].left <= MONTH_BUCKETS[k].warnAt);
  const args = [b.post.left, b.post.limit, b.reply.left, b.reply.limit, b.message.left, b.message.limit] as const;
  return low ? w.lineFreeLow(...args, linkOf(p, client), mcpOfferPhrase("en", p.monthUsd ?? MCP_USD.UNLIMITED, p.yearPayUrl ?? "")) : w.lineFree(...args);
}
