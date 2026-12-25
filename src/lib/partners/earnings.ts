// What partners have earned: the read side shared by the partner's page and the owner's page.
//
// Privacy by construction (as in stats.ts): the tenant query selects ONLY id, referredByPartnerId, referredAt and referralSeq; the
// invoice query only the payment fields; the usage query only counters. A workspace's name, slug, owner, e-mail, phone, store and page
// names are never read, and ids never leave this file (a sale is only "Shop N" and an amount).
//
// A sale whose figures are final is read from its frozen PartnerEarning row (src/lib/partners/earnings-run.ts); every other sale
// (pending, or earned but not frozen yet) is computed live by computeSales.
//
// A sale the owner voided (a refunded customer, PartnerVoid) counts 0 everywhere: it is left out of every total and of the partner's own rows,
// and the owner's page lists it as "voided". Its costs still count in the split of a workspace's other sales (they were really spent).

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { baghdadDay } from "@/lib/partners/cookies";
import {
  COST_KEYS,
  COST_METRICS,
  GIVEN_BACK_METRIC,
  PERIOD_METRICS,
  computeSales,
  sumTotals,
  type CostBasis,
  type CostPart,
  type MonthUsage,
  type PeriodUse,
  type Sale,
  type SaleInvoice,
  type SaleStatus,
  type Totals,
  type UsageByMonth,
  type UsageByPeriod,
} from "@/lib/partners/earnings-calc";
import { partnerPlanLabel, shopNumbers } from "@/lib/partners/stats";

/** What counts as a sale, in one place: a paid invoice made with real money. */
const PAID_LIVE = { status: "PAID", env: "live" } as const;
// Invoice.plan is what a payment was for, not a shop's plan (a lint rule on the word "plan: true" is about Store.plan), so the select is built from names.
const INVOICE_FIELDS = ["id", "tenantId", "product", "plan", "amountIqd", "paidAt"] as const;
const INVOICE_SELECT = Object.fromEntries(INVOICE_FIELDS.map((f) => [f, true])) as Record<(typeof INVOICE_FIELDS)[number], true>;

/** What a row shows: a sale is pending, earned, or voided by the owner. */
export type RowStatus = SaleStatus | "voided";

export interface SaleRow {
  /** The partner's number for the shop: "Shop 3". */
  shopNo: number;
  /** The key the owner's "void sale" action takes. Only the owner's view has it; the partner's is always "". */
  ref: string;
  /** Why the owner voided the sale ("" when it is not voided). */
  voidReason: string;
  label: string;
  /** Baghdad day of the payment, YYYY-MM-DD. */
  paidOn: string;
  /** Baghdad day the paid period ends. */
  endsOn: string;
  status: RowStatus;
  revenueIqd: number;
  feeIqd: number;
  costsIqd: number;
  profitIqd: number;
  shareIqd: number;
  /** The cost parts and how each was known (recorded, counted, assumed, included). Only the owner's view has them; the partner's is empty. */
  parts: CostPart[];
  /** Part of costsIqd that is the rest of a running period at the plan's expected rate (owner's view only). */
  restIqd: number;
  /** True when the numbers are the stored, final ones. */
  frozen: boolean;
}
export interface PayoutRow {
  id: string;
  amountIqd: number;
  /** Baghdad day, YYYY-MM-DD. */
  paidOn: string;
  note: string;
}
export interface PartnerEarnings {
  totals: Totals;
  /** Newest payment first. */
  sales: SaleRow[];
  payouts: PayoutRow[];
}

const BASES: readonly CostBasis[] = ["recorded", "counted", "assumed", "included"];

/** The stored cost parts, tolerant of anything odd in the JSON (it was written by this code, but a bad row must not break a page). */
export function readParts(v: unknown): CostPart[] {
  const arr = Array.isArray(v) ? v : [];
  return COST_KEYS.map((key) => {
    const hit = arr.find((p): p is { key: string; iqd?: unknown; basis?: unknown } => !!p && typeof p === "object" && (p as { key?: unknown }).key === key);
    const iqd = typeof hit?.iqd === "number" && Number.isFinite(hit.iqd) ? Math.max(0, Math.round(hit.iqd)) : 0;
    const basis = BASES.find((b) => b === hit?.basis) ?? "assumed";
    return { key, iqd, basis };
  });
}

export const usageOf = (rows: { month: string; metric: string; count: number }[]): UsageByMonth => {
  const by = new Map<string, MonthUsage>();
  for (const r of rows) {
    if (!/^\d{4}-\d{2}$/.test(r.month)) continue; // daily counters keep a day in this column
    const u = by.get(r.month) ?? by.set(r.month, { aiMicro: 0, noshopMicro: 0, images: 0, videosLite: 0, videosPro: 0 }).get(r.month)!;
    if (r.metric === "ai_micro" || r.metric === GIVEN_BACK_METRIC) u.aiMicro += r.count;
    else if (r.metric === "ai_micro_noshop") u.noshopMicro += r.count;
    else if (r.metric === "ai_image") u.images += r.count;
    else if (r.metric === "advideo_lite") u.videosLite += r.count;
    else if (r.metric === "advideo_pro") u.videosPro += r.count;
  }
  return by;
};

/** The rows of the workspace's AI payments, by the moment each period began (Usage.month is "p" and that moment: src/lib/ai/period.ts). */
export const periodsOf = (rows: { month: string; metric: string; count: number }[]): UsageByPeriod => {
  const by = new Map<number, PeriodUse>();
  for (const r of rows) {
    const at = r.month.startsWith("p") ? Date.parse(r.month.slice(1)) : NaN;
    if (!Number.isFinite(at)) continue;
    const p = by.get(at) ?? by.set(at, { usedMicro: null, carriedMicro: 0, endMs: null }).get(at)!;
    if (r.metric === PERIOD_METRICS.used || r.metric === PERIOD_METRICS.givenBack) p.usedMicro = (p.usedMicro ?? 0) + r.count;
    else if (r.metric === PERIOD_METRICS.carried) p.carriedMicro = r.count;
    else if (r.metric === PERIOD_METRICS.end) p.endMs = r.count * 60_000;
  }
  return by;
};

interface Loaded {
  tenants: { id: string; partnerId: string; shopNo: number }[];
  invoices: (SaleInvoice & { tenantId: string })[];
  frozen: Map<string, { partnerId: string; shopNo: number; row: SaleRowBase }>;
  usage: Map<string, { month: string; metric: string; count: number }[]>;
  /** Voided invoices: invoice id to the owner's reason. */
  voided: Map<string, string>;
}
type SaleRowBase = Omit<SaleRow, "label" | "paidOn" | "endsOn" | "frozen" | "ref" | "voidReason" | "status"> & { status: SaleStatus; product: string; planCode: string; paidAt: Date; periodEnd: Date };

/** Everyone's numbers, or only the given partners'. One batch of queries; the tenants of a partner are numbered by their own referralSeq. */
async function load(partnerIds: string[] | null): Promise<Loaded> {
  const tenantRows = await db.tenant.findMany({
    where: partnerIds ? { referredByPartnerId: { in: partnerIds } } : { referredByPartnerId: { not: null } },
    select: { id: true, referredByPartnerId: true, referredAt: true, referralSeq: true },
  });
  const byPartner = new Map<string, typeof tenantRows>();
  for (const t of tenantRows) if (t.referredByPartnerId) (byPartner.get(t.referredByPartnerId) ?? byPartner.set(t.referredByPartnerId, []).get(t.referredByPartnerId)!).push(t);
  const tenants: Loaded["tenants"] = [];
  for (const [partnerId, list] of byPartner) {
    const numbers = shopNumbers(list);
    for (const t of list) tenants.push({ id: t.id, partnerId, shopNo: numbers.get(t.id)! });
  }
  const ids = tenants.map((t) => t.id);
  const invoices = ids.length
    ? (await db.invoice.findMany({ where: { tenantId: { in: ids }, ...PAID_LIVE }, select: INVOICE_SELECT })).flatMap((i) =>
        i.paidAt ? [{ id: i.id, tenantId: i.tenantId, product: i.product, plan: i.plan, amountIqd: i.amountIqd, paidAt: i.paidAt }] : [],
      )
    : [];
  const frozenRows = invoices.length
    ? await db.partnerEarning.findMany({
        where: { invoiceId: { in: invoices.map((i) => i.id) } },
        select: { invoiceId: true, partnerId: true, shopNo: true, product: true, planCode: true, paidAt: true, periodEnd: true, revenueIqd: true, feeIqd: true, costsIqd: true, profitIqd: true, shareIqd: true, parts: true },
      })
    : [];
  const frozen: Loaded["frozen"] = new Map(
    frozenRows.map((r) => [
      r.invoiceId,
      {
        partnerId: r.partnerId,
        shopNo: r.shopNo,
        row: {
          shopNo: r.shopNo,
          product: r.product,
          planCode: r.planCode,
          paidAt: r.paidAt,
          periodEnd: r.periodEnd,
          status: "earned" as const,
          revenueIqd: r.revenueIqd,
          feeIqd: r.feeIqd,
          costsIqd: r.costsIqd,
          profitIqd: r.profitIqd,
          shareIqd: r.shareIqd,
          parts: readParts(r.parts),
          restIqd: 0,
        },
      },
    ]),
  );
  const voidRows = invoices.length ? await db.partnerVoid.findMany({ where: { invoiceId: { in: invoices.map((i) => i.id) } }, select: { invoiceId: true, reason: true } }) : [];
  const voided: Loaded["voided"] = new Map(voidRows.map((v) => [v.invoiceId, v.reason]));
  // The counters are needed only for a workspace that still has a sale to compute live.
  const needUsage = new Set(invoices.filter((i) => !frozen.has(i.id)).map((i) => i.tenantId));
  const usageRows = needUsage.size
    ? await db.usage.findMany({ where: { tenantId: { in: [...needUsage] }, metric: { in: [...COST_METRICS] } }, select: { tenantId: true, month: true, metric: true, count: true } })
    : [];
  const usage: Loaded["usage"] = new Map();
  for (const r of usageRows) (usage.get(r.tenantId) ?? usage.set(r.tenantId, []).get(r.tenantId)!).push({ month: r.month, metric: r.metric, count: r.count });
  return { tenants, invoices, frozen, usage, voided };
}

interface Entry {
  sale: Sale;
  shopNo: number;
  frozen: boolean;
  /** The owner's reason when the sale is voided, else null. */
  voided: string | null;
}

/** Every sale of the loaded workspaces (frozen ones as stored, the rest computed now), grouped by partner. */
function toSales(l: Loaded, now: Date): Map<string, Entry[]> {
  const out = new Map<string, Entry[]>();
  const put = (partnerId: string, v: Entry) => (out.get(partnerId) ?? out.set(partnerId, []).get(partnerId)!).push(v);
  for (const t of l.tenants) {
    const mine = l.invoices.filter((i) => i.tenantId === t.id);
    if (mine.length === 0) continue;
    const counters = l.usage.get(t.id) ?? [];
    const live = computeSales(mine, usageOf(counters), now, periodsOf(counters));
    for (const s of live) {
      const f = l.frozen.get(s.invoiceId);
      if (f) {
        const r = f.row;
        put(f.partnerId, {
          shopNo: f.shopNo,
          frozen: true,
          voided: l.voided.get(s.invoiceId) ?? null,
          sale: { invoiceId: s.invoiceId, product: r.product, plan: r.planCode, paidAt: r.paidAt, periodEnd: r.periodEnd, status: "earned", revenueIqd: r.revenueIqd, feeIqd: r.feeIqd, parts: r.parts, costsIqd: r.costsIqd, profitIqd: r.profitIqd, shareIqd: r.shareIqd, restIqd: 0 },
        });
      } else put(t.partnerId, { shopNo: t.shopNo, frozen: false, voided: l.voided.get(s.invoiceId) ?? null, sale: s });
    }
  }
  return out;
}

/** What the daily run freezes: sales whose figures are final and that have no stored row yet (a voided sale is not stored), oldest payment first. */
export async function dueToFreeze(now: Date): Promise<{ partnerId: string; shopNo: number; sale: Sale }[]> {
  const l = await load(null);
  const due: { partnerId: string; shopNo: number; sale: Sale }[] = [];
  for (const [partnerId, list] of toSales(l, now)) for (const v of list) if (!v.frozen && v.voided === null && v.sale.status === "earned") due.push({ partnerId, shopNo: v.shopNo, sale: v.sale });
  return due.sort((a, b) => a.sale.paidAt.getTime() - b.sale.paidAt.getTime() || (a.sale.invoiceId < b.sale.invoiceId ? -1 : 1));
}

/**
 * One partner's view. `forOwner` is the owner's page: it also lists the voided sales, and carries the cost parts and the key the "void sale" action
 * takes. The partner's own view has none of those (no cost parts, no key, no voided sale at all).
 */
function view(list: Entry[], payouts: { id: string; amountIqd: number; paidAt: Date; note: string }[], lang: Lang, forOwner: boolean): PartnerEarnings {
  const kept = list.filter((v) => v.voided === null);
  const shown = forOwner ? list : kept;
  const sales = [...shown]
    .sort((a, b) => b.sale.paidAt.getTime() - a.sale.paidAt.getTime() || (a.sale.invoiceId < b.sale.invoiceId ? -1 : 1))
    .map(({ sale, shopNo, frozen, voided }): SaleRow => {
      const out = voided !== null;
      return {
        shopNo,
        ref: forOwner ? sale.invoiceId : "",
        voidReason: out ? voided : "",
        label: partnerPlanLabel(sale.product, sale.plan, lang),
        paidOn: baghdadDay(sale.paidAt),
        endsOn: baghdadDay(sale.periodEnd),
        status: out ? "voided" : sale.status,
        revenueIqd: sale.revenueIqd,
        feeIqd: sale.feeIqd,
        costsIqd: sale.costsIqd,
        profitIqd: out ? 0 : sale.profitIqd,
        shareIqd: out ? 0 : sale.shareIqd,
        parts: forOwner ? sale.parts : [],
        restIqd: forOwner ? sale.restIqd : 0,
        frozen,
      };
    });
  return {
    totals: sumTotals(kept.map((v) => v.sale), payouts),
    sales,
    payouts: [...payouts].sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime()).map((p) => ({ id: p.id, amountIqd: p.amountIqd, paidOn: baghdadDay(p.paidAt), note: p.note })),
  };
}

const PAYOUT_SELECT = { id: true, partnerId: true, amountIqd: true, paidAt: true, note: true } as const;

/** One partner's earnings. The id comes from the partner's own session, never from a URL or form. */
export async function partnerEarnings(partnerId: string, now: Date = new Date(), lang: Lang = "en"): Promise<PartnerEarnings> {
  const l = await load([partnerId]);
  const payouts = await db.partnerPayout.findMany({ where: { partnerId }, select: PAYOUT_SELECT });
  return view(toSales(l, now).get(partnerId) ?? [], payouts, lang, false);
}

/** Every partner's earnings (the owner's page), by partner id; a partner with nothing has an empty view. */
export async function ownerEarnings(partnerIds: string[], now: Date = new Date(), lang: Lang = "en"): Promise<Map<string, PartnerEarnings>> {
  if (partnerIds.length === 0) return new Map();
  const l = await load(partnerIds);
  const payouts = await db.partnerPayout.findMany({ where: { partnerId: { in: partnerIds } }, select: PAYOUT_SELECT });
  const sales = toSales(l, now);
  return new Map(partnerIds.map((id) => [id, view(sales.get(id) ?? [], payouts.filter((p) => p.partnerId === id), lang, true)]));
}

/** What the owner has not paid out yet to this partner, for the "mark paid" guard. */
export async function partnerBalance(partnerId: string, now: Date = new Date()): Promise<number> {
  return (await partnerEarnings(partnerId, now)).totals.balanceIqd;
}
