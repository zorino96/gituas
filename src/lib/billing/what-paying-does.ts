// What a payment does to the plan that is running, decided in one place: confirmInvoice() applies it, and the billing page
// and the checkout read it before any money moves.

import { periodInForce, type AiPeriod, type PeriodRow } from "@/lib/ai/period";
import { db } from "@/lib/db";
import { PLAN_SELECT, workspacePlanFrom } from "@/lib/shop/plans";
import { extendPaidUntil, mcpDaysOf, nextPaidUntil, PERIOD_DAYS, type InvoiceProduct } from "./prices";

const DAY = 86_400_000;

type PlanProduct = "AI" | "MCP" | "SHOP";

export interface PayPreview {
  /** "new": nothing runs. "renew": the same plan runs: a fresh period starts today and the days left are lost. "change": another BOUGHT plan runs: its days left are converted. "stack" (MCP only): the days are added after what is paid. "covered": the same plan already runs longer than one new period, so paying now would only shorten it. */
  kind: "new" | "renew" | "change" | "stack" | "covered";
  /** The plan running now (its code), or null. */
  current: string | null;
  /** When the running plan ends, or null. */
  currentUntil: Date | null;
  /** Whole days left of the running plan, rounded down (0 when none). */
  daysLeft: number;
  /** When the plan would end if it were paid today. */
  until: Date;
  /** AI only: an older shop plan is held too, so the allowance stays with the calendar month (keepsCalendar). */
  calendar?: boolean;
  /** AI only: a change of plan takes the unused allowance along, for the whole time until `until` (allDaysInPeriod). */
  carries?: boolean;
}

/**
 * A workspace that also holds an older shop plan in force stays on the calendar month, as before the periods: its allowance is
 * two plans' together, and a period would start the shop's share again with every AI payment.
 */
export async function keepsCalendar(client: Pick<typeof db, "store">, tenantId: string, now: Date): Promise<boolean> {
  const stores = await client.store.findMany({ where: { tenantId }, select: PLAN_SELECT, take: 100 });
  return workspacePlanFrom(stores, null, now.getTime()).shops.some((p) => p !== "FREE");
}

/** The period running as a payment arrives. One confirmed at the same moment may have opened it a few milliseconds after `now` was taken. */
export function runningPeriod(row: PeriodRow, now: Date): AiPeriod | null {
  return periodInForce(row, new Date(Math.max(now.getTime(), row.gituasPeriodStart?.getTime() ?? 0)));
}

/** Whether all the days the plan has left are inside a period a payment opened: none was given by hand past it. */
export function allDaysInPeriod(row: PeriodRow, now: Date): boolean {
  const period = runningPeriod(row, now);
  return !!period && !!row.gituasPaidUntil && row.gituasPaidUntil.getTime() <= period.end.getTime();
}

/**
 * Where the period a payment opens ends. It reaches the plan's new end only when the days that go on into it are a period's own.
 * Days given by hand go on by the calendar month afterwards, so that one allowance is never spread over them.
 */
export function newPeriodEnd(row: PeriodRow, until: Date, now: Date): Date {
  if (allDaysInPeriod(row, now)) return until;
  const month = now.getTime() + PERIOD_DAYS * DAY;
  return new Date(Math.min(until.getTime(), Math.max(month, runningPeriod(row, now)?.end.getTime() ?? 0)));
}

/** A workspace's or a shop's plan columns, whatever they hold. */
export interface PlanColumns {
  plan: string | null;
  paidUntil: Date | null;
}

export interface PayEffect {
  kind: PayPreview["kind"];
  /** The plan is still running as the payment arrives. */
  running: boolean;
  /** Another plan that was bought runs: its days are converted into the new one. */
  carried: boolean;
  until: Date;
}

const isRunning = (c: PlanColumns, now: Date): boolean => !!c.plan && c.plan !== "FREE" && !!c.paidUntil && c.paidUntil.getTime() > now.getTime();

/**
 * Paying for `plan` today, on top of `current`. `bought` says whether the running plan was paid for; it matters only when it is
 * another plan. A given one (the launch week, a hand-set plan) is not converted: it reads as "new", with `running` true.
 */
export function paymentEffect(product: PlanProduct, plan: string, current: PlanColumns, bought: boolean, now: Date): PayEffect {
  const running = isRunning(current, now);
  const other = running && current.plan !== plan;
  const carried = other && bought;
  // MCP Unlimited has no quota that starts again, so a month or a year is always added after what is paid (owner 2026-12-16).
  if (product === "MCP") return { kind: running ? "stack" : "new", running, carried, until: extendPaidUntil(current.paidUntil, now, mcpDaysOf(plan)) };
  const from = { plan: current.plan ?? "", paidUntil: current.paidUntil };
  if (carried) return { kind: "change", running, carried, until: nextPaidUntil(product, from, plan, now) };
  // Given days of another plan are not added on.
  const fresh = nextPaidUntil(product, running ? { ...from, paidUntil: null } : from, plan, now);
  if (!running || other) return { kind: "new", running, carried, until: fresh };
  // The same plan starts a fresh period today (owner 2026-12-07), but a payment never cuts days that reach further than that.
  const covered = current.paidUntil!.getTime() > fresh.getTime();
  return { kind: covered ? "covered" : "renew", running, carried, until: covered ? current.paidUntil! : fresh };
}

/** Whether the plan now running was bought (a PAID invoice for it), not given: only bought days are carried. */
async function paidFor(client: Pick<typeof db, "invoice">, q: { tenantId: string; product: InvoiceProduct; plan: string; storeId: string | null; exceptId?: string }): Promise<boolean> {
  const row = await client.invoice.findFirst({
    where: { tenantId: q.tenantId, product: q.product, plan: q.plan, status: "PAID", ...(q.exceptId ? { id: { not: q.exceptId } } : {}), ...(q.storeId ? { storeId: q.storeId } : {}) },
    select: { id: true },
  });
  return !!row;
}

/** paymentEffect with the one thing it needs from the invoices. `exceptId` is the invoice being paid. */
export async function effectOn(
  client: Pick<typeof db, "invoice">,
  q: { tenantId: string; product: PlanProduct; plan: string; storeId: string | null; current: PlanColumns; exceptId?: string },
  now: Date,
): Promise<PayEffect> {
  const other = isRunning(q.current, now) && q.current.plan !== q.plan;
  const bought = other && (await paidFor(client, { tenantId: q.tenantId, product: q.product, plan: q.current.plan!, storeId: q.storeId, exceptId: q.exceptId }));
  return paymentEffect(q.product, q.plan, q.current, bought, now);
}

/** The plan columns a purchase would change, or null when there is nothing to buy for (no such shop, or one on a test code). */
async function columnsOf(q: { tenantId: string; product: PlanProduct; storeId: string | null }): Promise<(PlanColumns & { row?: PeriodRow }) | null> {
  if (q.product === "SHOP") {
    if (!q.storeId) return null;
    const s = await db.store.findFirst({ where: { id: q.storeId, tenantId: q.tenantId }, select: { plan: true, planPaidUntil: true } });
    return s && s.plan !== "UNLIMITED" ? { plan: s.plan, paidUntil: s.planPaidUntil } : null;
  }
  if (q.product === "AI") {
    const t = await db.tenant.findUnique({ where: { id: q.tenantId }, select: { gituasPlan: true, gituasPaidUntil: true, gituasPeriodStart: true, gituasPeriodEnd: true } });
    return t ? { plan: t.gituasPlan, paidUntil: t.gituasPaidUntil, row: t } : null;
  }
  const t = await db.tenant.findUnique({ where: { id: q.tenantId }, select: { mcpPlan: true, mcpPaidUntil: true } });
  return t ? { plan: t.mcpPlan, paidUntil: t.mcpPaidUntil } : null;
}

/** Read only. Null when it cannot be read: the page then says nothing about it. */
export async function whatPayingDoes(q: { tenantId: string; product: PlanProduct; plan: string; storeId: string | null }, now: Date = new Date()): Promise<PayPreview | null> {
  try {
    const current = await columnsOf(q);
    if (!current) return null;
    const e = await effectOn(db, { ...q, storeId: q.product === "SHOP" ? q.storeId : null, current }, now);
    const allowance = current.row ? { calendar: await keepsCalendar(db, q.tenantId, now), carries: allDaysInPeriod(current.row, now) } : {};
    return {
      ...allowance,
      kind: e.kind,
      current: e.running ? current.plan : null,
      currentUntil: e.running ? current.paidUntil : null,
      daysLeft: e.running ? Math.floor((current.paidUntil!.getTime() - now.getTime()) / DAY) : 0,
      until: e.until,
    };
  } catch {
    return null;
  }
}
