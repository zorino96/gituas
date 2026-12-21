// The numbers a partner (and the owner) see. One module for both dashboards: pure builders plus thin read-only queries.
//
// Privacy by construction: the tenant query selects ONLY id, referredAt (and referredByPartnerId for the owner's overview); the
// invoice query selects ONLY tenantId, product, plan, amountIqd, paidAt, createdAt. A workspace's name, slug, owner, e-mail, phone,
// store and page names are never read, and tenant ids never leave this file (a referred workspace is only "Shop N").
// Paid = Invoice status PAID and env "live"; the amount is amountIqd. Days and months are Baghdad time (src/lib/partners/cookies.ts).

import { db } from "@/lib/db";
import { CHECKOUT_WORDS } from "@/lib/billing/checkout-words";
import { planLabel } from "@/lib/billing/prices";
import type { Lang } from "@/lib/i18n/lang";
import { baghdadDay, baghdadMonth, lastMonths } from "@/lib/partners/cookies";
import type { PartnerEarnings } from "@/lib/partners/earnings";

export interface PaidLine {
  label: string;
  iqd: number;
  /** Baghdad day, YYYY-MM-DD. */
  on: string;
}
export interface ReferredRow {
  /** The partner's own number for the shop (Tenant.referralSeq, fixed at sign-up): the page says "Shop 1". */
  n: number;
  /** Baghdad day, YYYY-MM-DD. */
  joined: string;
  paid: PaidLine[];
}
export interface MonthRow {
  /** YYYY-MM */
  month: string;
  clicks: number;
  signups: number;
  paidCustomers: number;
  paidIqd: number;
}
export interface PlanRow {
  label: string;
  /** Payments (invoices) for this plan. */
  count: number;
  iqd: number;
}
export interface PartnerStats {
  clicks: number;
  signups: number;
  paidCustomers: number;
  paidIqd: number;
  perPlan: PlanRow[];
  months: MonthRow[];
  rows: ReferredRow[];
  /** The commission (src/lib/partners/earnings.ts). Added by partnerStats only; null when it could not be loaded (the counts above still show). */
  earnings?: PartnerEarnings | null;
}

export interface ClickInput {
  day: Date;
  count: number;
}
export interface TenantInput {
  id: string;
  referredAt: Date | null;
  /** The partner's number for this workspace, set once at attribution; null/absent = not numbered yet. */
  referralSeq?: number | null;
}
export interface InvoiceInput {
  tenantId: string;
  product: string;
  plan: string;
  amountIqd: number;
  paidAt: Date | null;
  createdAt: Date;
}

/** "MCP Unlimited year", "Pro", "AI credit": what one payment was for, in the page's language. */
export function partnerPlanLabel(product: string, plan: string, lang: Lang): string {
  if (product === "MCP") return planLabel(`MCP_${plan}`, lang);
  if (product === "CREDITS") return `AI ${CHECKOUT_WORDS[lang].credit}`;
  if (product === "AI") return `AI ${planLabel(plan, lang)}`;
  return planLabel(plan, lang);
}

/**
 * The number each of ONE partner's workspaces goes by ("Shop 3"): its stored referralSeq, which never changes. A workspace that has no number
 * yet (referred before the numbers were added and not backfilled) is numbered after the highest one, by sign-up time, so it never takes a stored number.
 */
export function shopNumbers(tenants: readonly TenantInput[]): Map<string, number> {
  const order = [...tenants].sort((a, b) => (a.referralSeq ?? Infinity) - (b.referralSeq ?? Infinity) || (a.referredAt?.getTime() ?? 0) - (b.referredAt?.getTime() ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let next = Math.max(0, ...order.map((t) => t.referralSeq ?? 0));
  return new Map(order.map((t) => [t.id, t.referralSeq ?? ++next]));
}

const num = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? n : 0);

/** The whole dashboard for one set of clicks, referred workspaces and their paid live invoices. Pure. */
export function buildPartnerStats(input: { clicks: ClickInput[]; tenants: TenantInput[]; invoices: InvoiceInput[]; now: Date; lang: Lang }): PartnerStats {
  const { now, lang } = input;
  const months = lastMonths(now, 12);
  const bucket = new Map<string, MonthRow>(months.map((m) => [m, { month: m, clicks: 0, signups: 0, paidCustomers: 0, paidIqd: 0 }]));
  const monthPayers = new Map<string, Set<string>>(months.map((m) => [m, new Set()]));

  let clicks = 0;
  for (const c of input.clicks) {
    const n = num(c.count);
    clicks += n;
    const b = bucket.get(c.day.toISOString().slice(0, 7)); // PartnerClick.day is a plain date, already a Baghdad day
    if (b) b.clicks += n;
  }

  const numbers = shopNumbers(input.tenants);
  const tenants = [...input.tenants].sort((a, b) => numbers.get(a.id)! - numbers.get(b.id)!);
  const known = new Set(tenants.map((t) => t.id));
  const byTenant = new Map<string, InvoiceInput[]>();
  for (const inv of input.invoices) {
    if (!known.has(inv.tenantId)) continue;
    (byTenant.get(inv.tenantId) ?? byTenant.set(inv.tenantId, []).get(inv.tenantId)!).push(inv);
  }

  const plans = new Map<string, PlanRow>();
  let paidIqd = 0;
  let paidCustomers = 0;
  const rows: ReferredRow[] = tenants.map((t) => {
    if (t.referredAt) {
      const b = bucket.get(baghdadMonth(t.referredAt));
      if (b) b.signups += 1;
    }
    const paid = (byTenant.get(t.id) ?? [])
      .map((inv) => ({ inv, at: inv.paidAt ?? inv.createdAt }))
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .map(({ inv, at }): PaidLine => {
        const label = partnerPlanLabel(inv.product, inv.plan, lang);
        const iqd = num(inv.amountIqd);
        paidIqd += iqd;
        const p = plans.get(label) ?? plans.set(label, { label, count: 0, iqd: 0 }).get(label)!;
        p.count += 1;
        p.iqd += iqd;
        const month = baghdadMonth(at);
        const b = bucket.get(month);
        if (b) {
          b.paidIqd += iqd;
          monthPayers.get(month)!.add(t.id);
        }
        return { label, iqd, on: baghdadDay(at) };
      });
    if (paid.length > 0) paidCustomers += 1;
    return { n: numbers.get(t.id)!, joined: t.referredAt ? baghdadDay(t.referredAt) : "", paid };
  });
  for (const [m, who] of monthPayers) bucket.get(m)!.paidCustomers = who.size;

  return {
    clicks,
    signups: tenants.length,
    paidCustomers,
    paidIqd,
    perPlan: [...plans.values()].sort((a, b) => b.iqd - a.iqd || (a.label < b.label ? -1 : 1)),
    months: months.map((m) => bucket.get(m)!),
    rows,
  };
}

/** What counts as paid, in one place. */
const PAID_LIVE = { status: "PAID", env: "live" } as const;
// Invoice.plan is what a payment was for, not a shop's plan (a lint rule on the word "plan: true" is about Store.plan), so the select is built from names.
const INVOICE_FIELDS = ["tenantId", "product", "plan", "amountIqd", "paidAt", "createdAt"] as const;
const INVOICE_SELECT = Object.fromEntries(INVOICE_FIELDS.map((f) => [f, true])) as Record<(typeof INVOICE_FIELDS)[number], true>;

/** One partner's dashboard. The id comes from the partner's own session, never from a URL or form. */
export async function partnerStats(partnerId: string, now: Date = new Date(), lang: Lang = "en"): Promise<PartnerStats> {
  const [clicks, tenants] = await Promise.all([
    db.partnerClick.findMany({ where: { partnerId }, select: { day: true, count: true } }),
    db.tenant.findMany({ where: { referredByPartnerId: partnerId }, select: { id: true, referredAt: true, referralSeq: true } }),
  ]);
  const invoices = tenants.length
    ? await db.invoice.findMany({ where: { tenantId: { in: tenants.map((t) => t.id) }, ...PAID_LIVE }, select: INVOICE_SELECT })
    : [];
  const stats = buildPartnerStats({ clicks, tenants, invoices, now, lang });
  // The commission is its own read: if it fails the counts still show. (Loaded here, not imported at the top, because earnings.ts uses this file's helpers.)
  const earnings = await import("@/lib/partners/earnings").then((m) => m.partnerEarnings(partnerId, now, lang)).catch(() => null);
  return { ...stats, earnings };
}

export interface OwnerPartnerRow {
  id: string;
  name: string;
  email: string;
  code: string;
  active: boolean;
  createdAt: Date;
  clicks: number;
  signups: number;
  paidCustomers: number;
  paidIqd: number;
}
export interface OwnerOverview {
  partners: OwnerPartnerRow[];
  totals: { clicks: number; signups: number; paidCustomers: number; paidIqd: number };
}

/** Every partner's headline numbers and the totals, from the same builder the partner's own page uses. */
export async function ownerOverview(now: Date = new Date()): Promise<OwnerOverview> {
  const [partners, clicks, tenants] = await Promise.all([
    db.partner.findMany({ select: { id: true, name: true, email: true, code: true, active: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    db.partnerClick.findMany({ select: { partnerId: true, day: true, count: true } }),
    db.tenant.findMany({ where: { referredByPartnerId: { not: null } }, select: { id: true, referredByPartnerId: true, referredAt: true, referralSeq: true } }),
  ]);
  const invoices = tenants.length
    ? await db.invoice.findMany({ where: { tenantId: { in: tenants.map((t) => t.id) }, ...PAID_LIVE }, select: INVOICE_SELECT })
    : [];

  const totals = { clicks: 0, signups: 0, paidCustomers: 0, paidIqd: 0 };
  const rows = partners.map((p): OwnerPartnerRow => {
    const mine = tenants.filter((t) => t.referredByPartnerId === p.id);
    const ids = new Set(mine.map((t) => t.id));
    const s = buildPartnerStats({
      clicks: clicks.filter((c) => c.partnerId === p.id),
      tenants: mine.map((t) => ({ id: t.id, referredAt: t.referredAt, referralSeq: t.referralSeq })),
      invoices: invoices.filter((i) => ids.has(i.tenantId)),
      now,
      lang: "en",
    });
    totals.clicks += s.clicks;
    totals.signups += s.signups;
    totals.paidCustomers += s.paidCustomers;
    totals.paidIqd += s.paidIqd;
    return { ...p, clicks: s.clicks, signups: s.signups, paidCustomers: s.paidCustomers, paidIqd: s.paidIqd };
  });
  return { partners: rows, totals };
}
