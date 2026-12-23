// Renewal reminders (ML-5), the part that reads the database and sends. Two readers of the same rules (reminders.ts):
//   - runReminders(): the daily run (inside the billing cron, before lapsed plans are dropped) that e-mails the owner once per period;
//   - renewalItemsOf(): the plans of one workspace, for the banner inside the app (no row needed, so it shows even with no e-mail).
//
// Who is reminded: the owner of a shop workspace, for a plan that was PAID FOR in a live checkout (a launch-offer week, a test code
// and a Free plan are never reminded: there is nothing to renew), by e-mail, once per plan and period. Nothing is charged and nothing
// is sent by phone: the e-mail's button only opens the confirm page, where the owner confirms the payment with Wayl.
// Every read here fails soft: a missing table (the SQL not run yet) means no e-mail, never a broken page.

import { allowanceOf } from "@/lib/ai/meter";
import { db } from "@/lib/db";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { dict, isLang, type Lang } from "@/lib/i18n";
import { emailEnabled, reminderEmail, sendEmail } from "@/lib/mailer";
import { AI_PLAN_LIMITS, isAiPlan } from "@/lib/shop/plans";
import { kuDate } from "@/app/app/format";

import { baghdadDayNo, emailKindOf, isLowCredit, phaseOf, renewName, renewPath, topUpPath, usageMonthEnd, whenWords, type ReminderKind, type RenewItem, type RenewProduct } from "./reminders";

const DAY = 86_400_000;
/** The e-mail run looks this far ahead (the D3 window reaches 3 Baghdad days, plus the day's rounding). */
const LOOK_AHEAD_DAYS = 4;
/** The banner looks this far back for a plan that has just ended. */
const LOOK_BACK_DAYS = 8;
const SHOP_PAID_PLANS = ["MERCHANT", "PRO", "MAX"] as const;
/** At most this many e-mails per run and this long (the cron has 60 s): the rest is caught by the next day's run. */
const MAX_SENDS = 120;
const BUDGET_MS = 40_000;
const BATCH = 5;

interface TenantRow {
  id: string;
  gituasPlan: string | null;
  gituasPaidUntil: Date | null;
  mcpPlan: string | null;
  mcpPaidUntil: Date | null;
}
interface StoreRow {
  id: string;
  name: string;
  plan: string;
  planPaidUntil: Date | null;
}
/** The plan of the latest live payment, by `${product}|${storeId}`: the proof that a plan was bought (not granted) and its name once it has ended. */
export type PaidPlans = ReadonlyMap<string, string>;

const paidKey = (product: string, refId: string) => `${product}|${refId}`;

/**
 * The paid plans of one workspace that are running, about to end or have just ended, from the rows read. A plan counts only when a
 * live payment for it exists (`paid`), so a launch-offer week, a test code or a free grant is never reminded. An MCP plan whose job
 * an AI plan already does (PRO / MAX) is left out: the AI plan's reminder covers it.
 */
export function itemsFromRows(t: TenantRow, stores: readonly StoreRow[], paid: PaidPlans, now: Date): RenewItem[] {
  const out: RenewItem[] = [];
  const near = (d: Date | null): d is Date => !!d && phaseOf(d, now) !== null;
  for (const s of stores) {
    if (!near(s.planPaidUntil) || s.plan === "UNLIMITED") continue;
    const bought = paid.get(paidKey("SHOP", s.id));
    if (!bought) continue;
    out.push({ product: "SHOP", refId: s.id, plan: s.plan !== "FREE" ? s.plan : bought, storeName: s.name, paidUntil: s.planPaidUntil });
  }
  const aiBought = paid.get(paidKey("AI", ""));
  if (aiBought && near(t.gituasPaidUntil)) {
    const plan = isAiPlan(t.gituasPlan) && t.gituasPlan !== "FREE" ? t.gituasPlan : aiBought;
    out.push({ product: "AI", refId: "", plan, storeName: "", paidUntil: t.gituasPaidUntil });
  }
  const mcpBought = paid.get(paidKey("MCP", ""));
  const aiCoversMcp = isAiPlan(t.gituasPlan) && AI_PLAN_LIMITS[t.gituasPlan].mcpUnlimited && !!t.gituasPaidUntil && t.gituasPaidUntil.getTime() > now.getTime();
  if (mcpBought && !aiCoversMcp && near(t.mcpPaidUntil)) {
    out.push({ product: "MCP", refId: "", plan: t.mcpPlan ?? mcpBought, storeName: "", paidUntil: t.mcpPaidUntil });
  }
  return out;
}

async function paidPlansOf(tenantIds: string[]): Promise<Map<string, Map<string, string>>> {
  const by = new Map<string, Map<string, string>>();
  if (!tenantIds.length) return by;
  const rows = await db.invoice.findMany({
    where: { tenantId: { in: tenantIds }, status: "PAID", env: "live", product: { in: ["SHOP", "AI", "MCP"] } },
    select: { tenantId: true, product: true, plan: true, storeId: true },
    orderBy: { paidAt: "desc" },
    take: 2000,
  });
  for (const r of rows) {
    const m = by.get(r.tenantId) ?? new Map<string, string>();
    const k = paidKey(r.product, r.product === "SHOP" ? (r.storeId ?? "") : "");
    if (!m.has(k)) m.set(k, r.plan); // newest first: the first one seen is the latest plan
    by.set(r.tenantId, m);
  }
  return by;
}

/** The plans of one workspace for the banner. Never throws: any failure reads as no plans. */
export async function renewalItemsOf(tenantId: string, now = new Date()): Promise<RenewItem[]> {
  try {
    const since = new Date(now.getTime() - LOOK_BACK_DAYS * DAY);
    const t = await db.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        kind: true,
        unlimited: true,
        gituasPlan: true,
        gituasPaidUntil: true,
        mcpPlan: true,
        mcpPaidUntil: true,
        stores: { where: { planPaidUntil: { gte: since } }, select: { id: true, name: true, plan: true, planPaidUntil: true } },
      },
    });
    if (!t || t.kind !== "MERCHANT" || t.unlimited) return [];
    // Most screens open with nothing near an end: skip the payments lookup then.
    const dates = [t.gituasPaidUntil, t.mcpPaidUntil, ...t.stores.map((s) => s.planPaidUntil)];
    if (!dates.some((d) => d && phaseOf(d, now))) return [];
    const paid = (await paidPlansOf([tenantId])).get(tenantId) ?? new Map<string, string>();
    return itemsFromRows(t, t.stores, paid, now);
  } catch {
    return [];
  }
}

export interface ReminderRun {
  /** The e-mail is switched off (no RESEND_API_KEY): nothing was written or sent; `due` is how many reminders were due. */
  disabled?: boolean;
  due: number;
  sent: number;
  failed: number;
  /** Already sent in an earlier run (the unique row existed). */
  duplicates: number;
  /** Due but the owner has no e-mail address. */
  noEmail: number;
  /** A database error stopped the run (for example the tables are not there yet). */
  error?: string;
}

interface Due {
  tenantId: string;
  email: string | null;
  lang: Lang;
  kind: ReminderKind;
  product: RenewProduct;
  refId: string;
  periodEnd: Date;
  message: { subject: string; text: string; html: string };
}

const isUnique = (e: unknown) => (e as { code?: string } | null)?.code === "P2002";

/** The reminders due now, with their e-mails built. Pure given the rows. */
export function buildDue(
  owner: { tenantId: string; email: string | null; lang: Lang },
  items: readonly RenewItem[],
  now: Date,
  low: { totalUsd: number; usedUsd: number; creditUsd: number; startsAgain?: Date } | null,
): Due[] {
  const { tenantId, email, lang } = owner;
  const out: Due[] = [];
  const tr = dict(lang);
  for (const i of items) {
    const kind = emailKindOf(i.paidUntil, now);
    if (!kind) continue;
    const days = baghdadDayNo(i.paidUntil.getTime()) - baghdadDayNo(now.getTime());
    out.push({
      tenantId,
      email,
      lang,
      kind,
      product: i.product,
      refId: i.refId,
      periodEnd: i.paidUntil,
      message: reminderEmail({
        kind,
        lang,
        name: renewName(i, lang),
        when: whenWords(days, lang),
        endsOn: kuDate(i.paidUntil.toISOString(), tr),
        payUrl: `${SHOP_ORIGIN}${renewPath(i, tenantId)}`,
      }),
    });
  }
  if (low && isLowCredit(low.totalUsd, low.usedUsd, low.creditUsd)) {
    out.push({
      tenantId,
      email,
      lang,
      kind: "LOW_CREDIT",
      product: "AI",
      refId: "",
      // Once per allowance: a payment made in the same month opens a new one, which may run low again.
      periodEnd: low.startsAgain ?? usageMonthEnd(now),
      message: reminderEmail({ kind: "LOW_CREDIT", lang, name: "", when: "", endsOn: "", payUrl: `${SHOP_ORIGIN}${topUpPath(tenantId)}` }),
    });
  }
  return out;
}

/** Writes the row first (the unique key makes a repeat a no-op), then sends, then records how it went. */
async function deliver(d: Due): Promise<"sent" | "failed" | "duplicate"> {
  let id: string;
  try {
    id = (await db.renewalReminder.create({ data: { tenantId: d.tenantId, kind: d.kind, product: d.product, refId: d.refId, periodEnd: d.periodEnd }, select: { id: true } })).id;
  } catch (e) {
    if (isUnique(e)) return "duplicate";
    throw e;
  }
  const r = await sendEmail({ to: d.email!, ...d.message });
  await db.renewalReminder
    .update({ where: { id }, data: r.ok ? { channel: "email", sentAt: new Date() } : { channel: "failed" } })
    .catch(() => {});
  return r.ok ? "sent" : "failed";
}

/**
 * The daily run: finds the paid plans that end in the next days (and the AI plans whose credit is nearly used) and e-mails each
 * owner once per period. Without an e-mail key nothing is written, so the reminders start by themselves once it is set.
 */
export async function runReminders(now = new Date()): Promise<ReminderRun> {
  const run: ReminderRun = { due: 0, sent: 0, failed: 0, duplicates: 0, noEmail: 0 };
  const end = new Date(now.getTime() + LOOK_AHEAD_DAYS * DAY);
  const tenants = await db.tenant.findMany({
    where: {
      kind: "MERCHANT",
      unlimited: false,
      OR: [
        { gituasPaidUntil: { gt: now }, gituasPlan: { not: null } },
        { mcpPaidUntil: { gt: now, lt: end }, mcpPlan: { not: null } },
        { stores: { some: { planPaidUntil: { gt: now, lt: end }, plan: { in: [...SHOP_PAID_PLANS] } } } },
      ],
    },
    select: {
      id: true,
      gituasPlan: true,
      gituasPaidUntil: true,
      mcpPlan: true,
      mcpPaidUntil: true,
      owner: { select: { email: true } },
      stores: { where: { planPaidUntil: { gt: now, lt: end }, plan: { in: [...SHOP_PAID_PLANS] } }, select: { id: true, name: true, plan: true, planPaidUntil: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 500,
  });
  const ids = tenants.map((t) => t.id);
  const [paidBy, langs] = await Promise.all([
    paidPlansOf(ids),
    db.tenantUiLang.findMany({ where: { tenantId: { in: ids } }, select: { tenantId: true, lang: true } }).catch(() => []),
  ]);
  const langOf = new Map(langs.map((l) => [l.tenantId, l.lang]));

  const due: Due[] = [];
  for (const t of tenants) {
    const paid = paidBy.get(t.id) ?? new Map<string, string>();
    if (!paid.size) continue;
    const l = langOf.get(t.id);
    const owner = { tenantId: t.id, email: t.owner.email, lang: isLang(l) ? l : ("ckb" as Lang) };
    const items = itemsFromRows(t, t.stores, paid, now);
    // Low credit: a live, paid AI plan only (the Free plan has no credit to run out of).
    let low: { totalUsd: number; usedUsd: number; creditUsd: number; startsAgain?: Date } | null = null;
    if (paid.has(paidKey("AI", "")) && isAiPlan(t.gituasPlan) && t.gituasPlan !== "FREE" && t.gituasPaidUntil && t.gituasPaidUntil > now) {
      const a = await allowanceOf({ scope: t.id }).catch(() => null);
      if (a) low = { totalUsd: a.totalUsd, usedUsd: a.usedUsd, creditUsd: a.creditUsd, startsAgain: a.startsAgain };
    }
    due.push(...buildDue(owner, items, now, low));
  }
  run.due = due.length;
  if (!emailEnabled) {
    run.disabled = true;
    if (due.length) console.log(`[reminders] ${due.length} reminder(s) due but e-mail is off (set RESEND_API_KEY)`);
    return run;
  }

  const started = Date.now();
  run.noEmail = due.filter((d) => !d.email).length;
  const todo = due.filter((d) => !!d.email).slice(0, MAX_SENDS);
  try {
    for (let i = 0; i < todo.length && Date.now() - started < BUDGET_MS; i += BATCH) {
      const results = await Promise.all(todo.slice(i, i + BATCH).map(deliver));
      for (const r of results) {
        if (r === "sent") run.sent++;
        else if (r === "failed") run.failed++;
        else run.duplicates++;
      }
    }
  } catch (e) {
    run.error = e instanceof Error ? e.message.slice(0, 160) : "failed";
  }
  console.log(`[reminders] due ${run.due}, sent ${run.sent}, failed ${run.failed}, already sent ${run.duplicates}, no e-mail ${run.noEmail}`);
  return run;
}
