// What a partner earns on one sale. Pure (no database, no clock): the loader in earnings.ts feeds it, the daily run freezes its answer.
//
// The owner's rule: a partner gets 50 % of the PROFIT of every sale, never 50 % of the revenue. One sale is one PAID live Invoice of a
// referred workspace. Per sale:
//
//   revenue = the invoice's amountIqd
//   fee     = revenue x ASSUMPTIONS.paymentFee                         (src/lib/billing/economics.ts)
//   costs   = what that workspace really cost us during the invoice's paid period (below), in dinar at ASSUMPTIONS.iqdPerUsd
//   profit  = max(0, revenue - fee - costs)
//   share   = round(profit x 0.5)
//
// The paid period is paidAt .. paidAt + 30 days (SHOP, AI, MCP month, top-ups) or + 365 days (MCP year): the same lengths billing uses
// (PERIOD_DAYS, mcpDaysOf). A payment made early really stacks after the running period; the plan's own period from paidAt is the rule here.
//
// Where each cost comes from (every part says how it was known: "basis"):
//   ai        recorded   Usage rows of the workspace, per calendar month (UTC): ai_micro (every model call; on a paid AI plan the renders,
//                        pictures and voice notes are paid out of it too) plus ai_micro_noshop.
//   pictures  counted    the month's ai_image count x RENDER_USD.image (the pessimistic unit price), except while a paid AI plan covers
//   videos    counted    the month's advideo_lite + advideo_pro count x RENDER_USD.video; the same exception
//   voice     assumed    buyer voice notes read: no monthly count is kept, so the plan's worst-case figure from economics.ts
//   infra     assumed    the plan's hosting/database/support share (infraUsdPaid, infraUsdOpus), per 30 days
//   (storage and upload volume are not recorded per workspace; the infrastructure share covers them.)
// "included" is a part that is zero because the AI figure already contains it.
//
// A month's recorded cost is spread evenly over the time that was observed (a closed month: all of it; the running month: up to now).
// When invoices of one workspace overlap in time, the recorded costs of that stretch are split EQUALLY between them, so a cost is never
// counted twice; the assumed parts belong to one invoice each (every plan has its own infrastructure share).
//
// Status: "earned" once the period has ended (final: the daily run stores it, src/lib/partners/earnings-run.ts); "pending" while it runs,
// with the costs so far plus the rest of the period at the plan's expected (worst-case) rate from economics.ts (`restIqd` is that rest).

import { ASSUMPTIONS, RENDER_USD, aiPlanWorstCase, worstCaseCostUsd } from "@/lib/billing/economics";
import { PERIOD_DAYS, mcpDaysOf } from "@/lib/billing/prices";
import { isAiPlan, isStorePlan } from "@/lib/shop/plans";

/** The partner's share of the profit. */
export const PARTNER_SHARE = 0.5;

/** The Usage.metric names the costs are read from (the code that counts them names them the same: meter.ts, no-shop-budget.ts, slots.ts, advideo/limits.ts). */
export const COST_METRICS = ["ai_micro", "ai_micro_noshop", "ai_image", "advideo_lite", "advideo_pro"] as const;

export type CostKey = "ai" | "pictures" | "videos" | "voice" | "infra";
export const COST_KEYS: readonly CostKey[] = ["ai", "pictures", "videos", "voice", "infra"];
export type CostBasis = "recorded" | "counted" | "assumed" | "included";

export interface CostPart {
  key: CostKey;
  iqd: number;
  basis: CostBasis;
}

export interface SaleInvoice {
  id: string;
  product: string;
  /** What the payment was for (the invoice's own plan code). */
  plan: string;
  amountIqd: number;
  paidAt: Date;
}

/** One calendar month (UTC) of one workspace's counters. */
export interface MonthUsage {
  aiMicro: number;
  noshopMicro: number;
  images: number;
  videosLite: number;
  videosPro: number;
}
/** "YYYY-MM" to that month's counters. */
export type UsageByMonth = ReadonlyMap<string, MonthUsage>;

export const ZERO_USAGE: MonthUsage = { aiMicro: 0, noshopMicro: 0, images: 0, videosLite: 0, videosPro: 0 };

export type SaleStatus = "pending" | "earned";

export interface Sale {
  invoiceId: string;
  product: string;
  plan: string;
  paidAt: Date;
  periodEnd: Date;
  status: SaleStatus;
  revenueIqd: number;
  feeIqd: number;
  parts: CostPart[];
  costsIqd: number;
  profitIqd: number;
  shareIqd: number;
  /** The part of costsIqd that is the rest of a running period at the plan's expected rate (0 once earned). */
  restIqd: number;
}

const DAY = 86_400_000;
const MONTH = PERIOD_DAYS * DAY;
const num = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? n : 0);

/** Days one paid invoice covers. */
export const periodDaysOf = (product: string, plan: string): number => (product === "MCP" ? mcpDaysOf(plan) : PERIOD_DAYS);

const noParts = (): Record<CostKey, number> => ({ ai: 0, pictures: 0, videos: 0, voice: 0, infra: 0 });

/** What one plan costs us in 30 days at the limits (the pessimistic figures of economics.ts), by part. */
export function expectedUsd(product: string, plan: string): Record<CostKey, number> {
  if (product === "SHOP" && isStorePlan(plan) && plan !== "FREE" && plan !== "UNLIMITED") {
    const c = worstCaseCostUsd(plan);
    return { ai: c.ai, pictures: c.images, videos: c.videos, voice: c.notes, infra: c.infra };
  }
  if (product === "AI" && isAiPlan(plan) && plan !== "FREE") {
    const c = aiPlanWorstCase(plan);
    return { ...noParts(), ai: c.ai, infra: c.infra };
  }
  if (product === "MCP") return { ...noParts(), infra: ASSUMPTIONS.infraUsdPaid };
  return noParts();
}

const monthStart = (key: string): number => {
  const [y, m] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, 1);
};
const nextMonthStart = (ms: number): number => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};
const keyOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

interface Live {
  inv: SaleInvoice;
  start: number;
  end: number;
  usd: Record<CostKey, number>;
  restUsd: number;
  seen: Record<CostKey, Set<CostBasis>>;
}

const basisOf = (seen: Set<CostBasis>): CostBasis => (seen.has("assumed") ? "assumed" : seen.has("counted") ? "counted" : seen.has("recorded") ? "recorded" : seen.has("included") ? "included" : "recorded");

/**
 * Every sale of ONE workspace, all its paid live invoices together (so overlapping periods split the recorded costs). `usage` is that
 * workspace's monthly counters. Invoices without a paid date are not sales. Pure.
 */
export function computeSales(invoices: readonly SaleInvoice[], usage: UsageByMonth, now: Date): Sale[] {
  const nowMs = now.getTime();
  const rate = ASSUMPTIONS.iqdPerUsd;
  const lives: Live[] = invoices
    .filter((i) => i.paidAt instanceof Date && Number.isFinite(i.paidAt.getTime()))
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((inv) => ({
      inv,
      start: inv.paidAt.getTime(),
      end: inv.paidAt.getTime() + periodDaysOf(inv.product, inv.plan) * DAY,
      usd: noParts(),
      restUsd: 0,
      seen: { ai: new Set(), pictures: new Set(), videos: new Set(), voice: new Set(), infra: new Set() },
    }));

  if (lives.length > 0) {
    const first = Math.min(...lives.map((l) => l.start));
    const last = Math.max(...lives.map((l) => l.end));
    const cuts = new Set<number>([first, last]);
    for (const l of lives) {
      cuts.add(l.start);
      cuts.add(l.end);
    }
    if (nowMs > first && nowMs < last) cuts.add(nowMs);
    for (let m = monthStart(keyOf(first)); m < last; m = nextMonthStart(m)) if (m > first) cuts.add(m);
    const edges = [...cuts].sort((a, b) => a - b);

    for (let k = 0; k + 1 < edges.length; k++) {
      const a = edges[k];
      const b = edges[k + 1];
      const span = b - a;
      const active = lives.filter((l) => l.start <= a && l.end >= b);
      if (span <= 0 || active.length === 0) continue;

      if (a >= nowMs) {
        // The rest of a running period: each invoice at its own plan's expected rate.
        for (const l of active) {
          const e = expectedUsd(l.inv.product, l.inv.plan);
          for (const key of COST_KEYS) {
            const v = (e[key] * span) / MONTH;
            l.usd[key] += v;
            l.restUsd += v;
            if (e[key] > 0) l.seen[key].add("assumed");
          }
        }
        continue;
      }

      const month = keyOf(a);
      const u = usage.get(month) ?? ZERO_USAGE;
      const from = monthStart(month);
      const observed = Math.min(nextMonthStart(from), nowMs) - from;
      const frac = observed > 0 ? span / observed : 0;
      const n = active.length;
      const covered = active.some((l) => l.inv.product === "AI"); // a paid AI plan pays renders out of ai_micro already
      const aiUsd = Math.max(0, num(u.aiMicro) + num(u.noshopMicro)) / 1e6;
      const picturesUsd = Math.max(0, num(u.images)) * RENDER_USD.image;
      const videosUsd = Math.max(0, num(u.videosLite) + num(u.videosPro)) * RENDER_USD.video;
      for (const l of active) {
        l.usd.ai += (aiUsd * frac) / n;
        l.seen.ai.add("recorded");
        if (covered) {
          l.seen.pictures.add("included");
          l.seen.videos.add("included");
        } else {
          l.usd.pictures += (picturesUsd * frac) / n;
          l.usd.videos += (videosUsd * frac) / n;
          l.seen.pictures.add("counted");
          l.seen.videos.add("counted");
        }
        const e = expectedUsd(l.inv.product, l.inv.plan);
        if (covered) l.seen.voice.add("included");
        else if (e.voice > 0) {
          l.usd.voice += (e.voice * span) / MONTH;
          l.seen.voice.add("assumed");
        }
        if (e.infra > 0) {
          l.usd.infra += (e.infra * span) / MONTH;
          l.seen.infra.add("assumed");
        }
      }
    }
  }

  return lives.map((l): Sale => {
    const parts: CostPart[] = COST_KEYS.map((key) => ({ key, iqd: Math.max(0, Math.round(l.usd[key] * rate)), basis: basisOf(l.seen[key]) }));
    const costsIqd = parts.reduce((s, p) => s + p.iqd, 0);
    const revenueIqd = Math.max(0, Math.round(num(l.inv.amountIqd)));
    const feeIqd = Math.round(revenueIqd * ASSUMPTIONS.paymentFee);
    const profitIqd = Math.max(0, revenueIqd - feeIqd - costsIqd);
    return {
      invoiceId: l.inv.id,
      product: l.inv.product,
      plan: l.inv.plan,
      paidAt: l.inv.paidAt,
      periodEnd: new Date(l.end),
      status: nowMs >= l.end ? "earned" : "pending",
      revenueIqd,
      feeIqd,
      parts,
      costsIqd,
      profitIqd,
      shareIqd: Math.round(profitIqd * PARTNER_SHARE),
      restIqd: nowMs >= l.end ? 0 : Math.min(costsIqd, Math.max(0, Math.round(l.restUsd * rate))),
    };
  });
}

export interface Totals {
  pendingIqd: number;
  earnedIqd: number;
  paidIqd: number;
  /** earned - paid out (never counts what is still pending). */
  balanceIqd: number;
}

/** The four numbers on both dashboards. Pure. */
export function sumTotals(sales: readonly Pick<Sale, "status" | "shareIqd">[], payouts: readonly { amountIqd: number }[]): Totals {
  let pendingIqd = 0;
  let earnedIqd = 0;
  for (const s of sales) {
    if (s.status === "earned") earnedIqd += s.shareIqd;
    else pendingIqd += s.shareIqd;
  }
  const paidIqd = payouts.reduce((s, p) => s + Math.max(0, num(p.amountIqd)), 0);
  return { pendingIqd, earnedIqd, paidIqd, balanceIqd: earnedIqd - paidIqd };
}
