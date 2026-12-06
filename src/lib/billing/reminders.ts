// Renewal reminders (ML-5), the pure part: which window a paid plan is in, which reminder is due, what to show in the banner, where
// the one-tap link goes. No database and no sending here; reminders-run.ts reads the rows and sends, the banner reads the same rules.
//
// Days are Baghdad calendar days (UTC+3), the same as every other daily rule, so "tomorrow" means tomorrow where the shop is.
// A reminder only OPENS the confirm page (the owner confirms the payment there); nothing is ever charged or sent by phone.

import { dict, type Lang } from "@/lib/i18n";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";

import { mcpPayPath } from "./pay-link";
import { planLabel } from "./prices";

export type RenewProduct = "AI" | "SHOP" | "MCP";
/** D3: the plan ends in 2-3 days. D1: today or tomorrow. LOW_CREDIT: the AI credit of an AI plan is almost used. */
export type ReminderKind = "D3" | "D1" | "LOW_CREDIT";

/** A paid plan that may need a reminder. */
export interface RenewItem {
  product: RenewProduct;
  /** The store id for SHOP, else "". */
  refId: string;
  /** The plan code (BASIC/PRO/MAX for AI, MERCHANT/PRO/MAX for SHOP, UNLIMITED for MCP). */
  plan: string;
  /** SHOP only: the shop's name (user text). */
  storeName: string;
  paidUntil: Date;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** How long after the end the in-app banner still tells the owner it ended. */
export const ENDED_BANNER_DAYS = 7;
/** Below this share of a plan month's AI credit left (allowance plus top-up) the low-credit reminder is due. */
export const LOW_CREDIT_SHARE = 0.15;

/** The Baghdad calendar day number of an instant. */
export function baghdadDayNo(ms: number): number {
  return Math.floor((ms + 3 * HOUR) / DAY);
}

/** The Baghdad calendar day, YYYY-MM-DD. */
export function baghdadDate(ms: number): string {
  return new Date(ms + 3 * HOUR).toISOString().slice(0, 10);
}

export type Phase = { phase: "D3" | "D1" | "ENDED"; days: number } | null;

/**
 * Where a plan's end falls from today's point of view. In the future: D1 when it ends today or tomorrow (days 0-1), D3 when it
 * ends in 2-3 days; the daily run can miss a day and still catch the reminder the next day. Already ended: ENDED for a week (the
 * banner says it ended), then nothing. Further away: nothing.
 */
export function phaseOf(paidUntil: Date, now: Date): Phase {
  const end = paidUntil.getTime();
  const t = now.getTime();
  if (end <= t) return t - end <= ENDED_BANNER_DAYS * DAY ? { phase: "ENDED", days: baghdadDayNo(t) - baghdadDayNo(end) } : null;
  const days = baghdadDayNo(end) - baghdadDayNo(t);
  if (days <= 1) return { phase: "D1", days };
  if (days <= 3) return { phase: "D3", days };
  return null;
}

/** The e-mail reminder due for a plan that has not ended yet, or null. */
export function emailKindOf(paidUntil: Date, now: Date): "D3" | "D1" | null {
  const p = phaseOf(paidUntil, now);
  return p && p.phase !== "ENDED" ? p.phase : null;
}

/** AI credit left is low: allowance still unspent plus the top-up balance, against the plan's month. A plan without credit never is. */
export function isLowCredit(totalUsd: number, usedUsd: number, creditUsd: number): boolean {
  if (!(totalUsd > 0)) return false;
  const left = Math.max(0, totalUsd - usedUsd) + Math.max(0, creditUsd);
  return left < totalUsd * LOW_CREDIT_SHARE;
}

/** The end of the usage month (UTC, the same month key the AI meter uses): the "period" a low-credit reminder is once per. */
export function usageMonthEnd(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** The confirm page's path for a reminder (a plan renewal or, for the low credit, the first top-up pack). The page checks everything again. */
export function renewPath(item: { product: RenewProduct; plan: string; refId: string }, tenantId: string): string {
  if (item.product === "MCP") return mcpPayPath(tenantId);
  const q = new URLSearchParams({ product: item.product, plan: item.plan });
  if (item.product === "SHOP") q.set("store", item.refId);
  q.set("ws", tenantId);
  return `/app/billing/confirm?${q.toString()}`;
}

export function topUpPath(tenantId: string): string {
  return `/app/billing/confirm?product=CREDITS&plan=CREDITS_5&ws=${encodeURIComponent(tenantId)}`;
}

/** What the banner shows for one plan. */
export interface Notice {
  /** Identifies this plan and this paid period (the dismiss cookie holds it). */
  key: string;
  phase: "D3" | "D1" | "ENDED";
  days: number;
  product: RenewProduct;
  plan: string;
  storeName: string;
  paidUntil: Date;
  /** Where the button goes: the confirm page while the plan runs, the billing screen once it has ended (the plan to buy is the owner's choice). */
  href: string;
}

export const noticeKey = (i: Pick<RenewItem, "product" | "refId" | "paidUntil">): string => `${i.product}.${i.refId}.${baghdadDate(i.paidUntil.getTime())}`;

/**
 * The banners to show, the most pressing first, at most `max`. A plan that ended is always shown (it cannot be dismissed);
 * one that is about to end is hidden only when the owner dismissed THIS period (a renewal moves the date, so the next period asks again).
 */
export function noticesFor(items: readonly RenewItem[], tenantId: string, now: Date, dismissed: ReadonlySet<string> = new Set(), max = 2): Notice[] {
  const out: Notice[] = [];
  for (const i of items) {
    const p = phaseOf(i.paidUntil, now);
    if (!p) continue;
    const key = noticeKey(i);
    if (p.phase !== "ENDED" && dismissed.has(key)) continue;
    out.push({
      key,
      phase: p.phase,
      days: p.days,
      product: i.product,
      plan: i.plan,
      storeName: i.storeName,
      paidUntil: i.paidUntil,
      href: p.phase === "ENDED" ? "/app/billing" : renewPath(i, tenantId),
    });
  }
  const rank = (n: Notice) => (n.phase === "ENDED" ? 0 : n.phase === "D1" ? 1 : 2);
  out.sort((a, b) => rank(a) - rank(b) || a.paidUntil.getTime() - b.paidUntil.getTime());
  return out.slice(0, max);
}

/** The dismiss cookie: a short list of keys, written by the banner. */
export const RENEW_DISMISS_COOKIE = "gm_renew_x";
const MAX_DISMISSED = 8;

export function parseDismissed(raw: string | undefined | null): Set<string> {
  if (!raw) return new Set();
  return new Set(raw.split(",").map((s) => s.trim()).filter((s) => /^(AI|SHOP|MCP)\.[A-Za-z0-9_-]*\.\d{4}-\d{2}-\d{2}$/.test(s)).slice(-MAX_DISMISSED));
}

export function addDismissed(raw: string | undefined | null, key: string): string {
  const list = [...parseDismissed(raw)].filter((k) => k !== key);
  list.push(key);
  return list.slice(-MAX_DISMISSED).join(",");
}

/** The plan's name in a sentence, in the reader's language ("AI plan (Pro)", "Pro plan for “Shop”", "MCP Unlimited plan"). */
export function renewName(item: Pick<RenewItem, "product" | "plan" | "storeName">, lang: Lang): string {
  const w = RENEW_WORDS[lang];
  if (item.product === "AI") return w.nameAi(planLabel(item.plan, lang));
  if (item.product === "SHOP") return w.nameShop(planLabel(item.plan, lang), item.storeName);
  return w.nameMcp;
}

/** "today", "tomorrow" or "in 3 days" for a plan that ends `days` days from now. */
export function whenWords(days: number, lang: Lang): string {
  const w = RENEW_WORDS[lang];
  return days <= 0 ? w.today : days === 1 ? w.tomorrow : w.inDays(dict(lang).fmt.num(days));
}
