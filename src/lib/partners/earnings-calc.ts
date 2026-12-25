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
// An AI plan that replaced another one runs longer (the days left are converted): then it lasts until the end its payment wrote down
// (period.ts PERIOD_END), or until the next AI payment, which closes it.
//
// Where each cost comes from (every part says how it was known: "basis"):
//   ai        recorded   an AI plan: the counter of the period this very payment opened (src/lib/ai/period.ts), so its cost is exact on
//                        whatever day it was used; renders, pictures and voice notes are paid out of it too. The other plans: the Usage
//                        rows of the workspace per calendar month (UTC), ai_micro plus ai_micro_noshop, without what the periods counted.
//                        A change of plan takes the unused allowance along (PERIOD_CARRY). It was bought with the payment before, so what
//                        is used of it later is that sale's cost: the allowances are used up in the order they were paid for.
//   pictures  counted    the month's ai_image count x RENDER_USD.image (the pessimistic unit price), except while a paid AI plan covers
//   videos    counted    the month's advideo_lite + advideo_pro count x RENDER_USD.video; the same exception
//   voice     assumed    buyer voice notes read: no monthly count is kept, so the plan's worst-case figure from economics.ts
//   infra     assumed    the plan's hosting/database/support share (infraUsdPaid, infraUsdOpus), per 30 days
//   (storage and upload volume are not recorded per workspace; the infrastructure share covers them.)
// "included" is a part that is zero because the AI figure already contains it.
//
// A month's recorded cost is spread evenly over the time of that month, up to now, that a plan invoice without a counter of its own
// covers: the month's counters hold no time of day, and a customer who pays late in a month and uses the plan at once must still carry
// that use. So the whole of it lands on those sales, once. A month in which none of them covers any time is charged to no sale.
// Two kinds of invoice, so the partner is never over-paid:
//   - a PLAN invoice (SHOP, AI, MCP) is charged the recorded costs of the stretches it covers. When plan invoices of one workspace overlap
//     in time, the recorded costs of that stretch are split between them in proportion to their daily price (amount / period days), so a
//     cost is never counted twice and a cheap plan does not take half of an expensive plan's cost. The assumed parts belong to one invoice
//     each (every plan has its own infrastructure share).
//   - a top-up (CREDITS) or a STUDIO pack carries its OWN cost and takes NO share of the recorded costs. A top-up: the pack's dollars
//     (TOPUP_USD; for a pack code no longer known, the amount at the checkout rate) / (1 + TOPUP_MARGIN), each dollar at
//     ASSUMPTIONS.iqdPerUsd, shown under "ai". A STUDIO pack is a balance in dinar: amount / (1 + TOPUP_MARGIN), under "pictures".
//
// Status: "earned" once nothing can change the figures any more (the daily run then stores them, src/lib/partners/earnings-run.ts): when
// the period has ended, and for a sale that reads the calendar counters only when the month it ended in is over too, because what is used
// later in that month still moves its part. A sale whose unused allowance went along to the next plan waits until that is used up or the
// next plan's time is over. Until then "pending": the costs so far plus the rest of the period at the plan's expected (worst-case) rate
// from economics.ts, or all that went along (`restIqd` is that rest).

import { ASSUMPTIONS, RENDER_USD, aiPlanWorstCase, worstCaseCostUsd } from "@/lib/billing/economics";
import { PERIOD_DAYS, TOPUP_MARGIN, TOPUP_USD, mcpDaysOf, usdIqdRate } from "@/lib/billing/prices";
import { isAiPlan, isStorePlan } from "@/lib/shop/plans";

/** The partner's share of the profit. */
export const PARTNER_SHARE = 0.5;

/**
 * The rows of one payment's own period (period.ts PERIOD_TOTAL, PERIOD_CARRY, PERIOD_END; their Usage.month is "p" and the moment the period
 * began). `givenBack` is what a refill took off `used` (billing/refill.ts GIVEN_BACK), as GIVEN_BACK_METRIC is for the month's ai_micro.
 */
export const PERIOD_METRICS = { used: "ai_period_micro", givenBack: "ai_period_given_back", carried: "ai_period_carry", end: "ai_period_end" } as const;
export const GIVEN_BACK_METRIC = "ai_micro_given_back";
/** The Usage.metric names the costs are read from (the code that counts them names them the same: meter.ts, no-shop-budget.ts, slots.ts, advideo/limits.ts). */
export const COST_METRICS = ["ai_micro", GIVEN_BACK_METRIC, "ai_micro_noshop", "ai_image", "advideo_lite", "advideo_pro", ...Object.values(PERIOD_METRICS)] as const;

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

/** What the rows of one AI payment say. */
export interface PeriodUse {
  /** What was used in its period, in micro-dollars. Null: it opened none (an older shop plan is held too), so the calendar months count it. */
  usedMicro: number | null;
  /** The unused allowance of the plan before that came along, in micro-dollars. */
  carriedMicro: number;
  /** When the time it paid for ends (ms). Null: not written down, so 30 days. */
  endMs: number | null;
}
/** The rows of the AI payments by the moment each period began (ms). */
export type UsageByPeriod = ReadonlyMap<number, PeriodUse>;
/** A period begins at its payment, or a moment later when two payments were confirmed in the same instant (billing/invoices.ts). */
const SAME_START_MS = 5_000;
/** A call that began in a period's last moments is booked a little after its end: a period's counter is read as final only this much later. */
const SETTLE_MS = 3_600_000;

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

/** Products that pay for their own cost and take no share of the recorded costs, and the cost part each one shows under. */
const OWN_COST_PART: Readonly<Record<string, CostKey>> = { CREDITS: "ai", STUDIO: "pictures" };
const hasOwnCost = (product: string): boolean => Object.hasOwn(OWN_COST_PART, product);

/**
 * What a top-up or a STUDIO pack cost us (what it buys, without the top-up margin), in dinar, before the payment fee. A top-up's dinar
 * were charged at the checkout rate but its dollars cost us the market rate, so the dollars come from the pack, not from the dinar.
 */
export function ownCostIqd({ product, plan, amountIqd }: Pick<SaleInvoice, "product" | "plan" | "amountIqd">): number {
  const paid = Math.max(0, num(amountIqd));
  if (product === "STUDIO") return paid / (1 + TOPUP_MARGIN);
  const usd = Object.hasOwn(TOPUP_USD, plan) ? TOPUP_USD[plan] : paid / usdIqdRate();
  return (usd / (1 + TOPUP_MARGIN)) * ASSUMPTIONS.iqdPerUsd;
}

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
  /** True for a top-up or a STUDIO pack: its own cost, no share of the recorded costs. */
  own: boolean;
  /** What this payment's own period counted, in micro-dollars. Null: it has no counter of its own and takes its part of the months'. */
  usedMicro: number | null;
  carriedMicro: number;
  /** When that counter stops (ms): its time is over, or the next AI payment opened a period of its own. */
  closesAt: number;
  /** Its AI cost can still grow. */
  open: boolean;
  /** Daily price: the weight of a plan invoice when the recorded costs of an overlap are split. */
  weight: number;
  usd: Record<CostKey, number>;
  restUsd: number;
  seen: Record<CostKey, Set<CostBasis>>;
}

const basisOf = (seen: Set<CostBasis>): CostBasis => (seen.has("assumed") ? "assumed" : seen.has("counted") ? "counted" : seen.has("recorded") ? "recorded" : seen.has("included") ? "included" : "recorded");

/**
 * The AI cost of payments whose unused allowance went along from one to the next (nearly always a single payment, with nothing to share).
 * All that was used is laid on the allowances in the order they were paid for. An earlier payment's allowance is what its own period used
 * of it plus what it handed on; the last one carries the rest. What an earlier payment handed on can still be used while the last period
 * runs: until then it is expected to be used in full, so a pending share only ever grows.
 */
function settle(chain: Live[], nowMs: number): void {
  const last = chain.length - 1;
  const running = nowMs < chain[last].closesAt + SETTLE_MS;
  let left = chain.reduce((sum, l) => sum + l.usedMicro!, 0);
  chain.forEach((l, m) => {
    // What came along into the first payment of the chain has no sale of its own here (it was not paid with real money): it stays with this one.
    const bought = m === last ? Infinity : Math.max(0, l.usedMicro! - (m > 0 ? l.carriedMicro : 0) + chain[m + 1].carriedMicro);
    const used = Math.min(bought, left);
    left -= used;
    l.usd.ai = used / 1e6;
    l.open = running && used < bought;
    if (m < last && l.open) {
      const rest = (bought - used) / 1e6;
      l.usd.ai += rest;
      l.restUsd += rest;
      l.seen.ai.add("assumed");
    }
  });
}

/**
 * Every sale of ONE workspace, all its paid live invoices together (so overlapping periods split the recorded costs). `usage` is that
 * workspace's monthly counters, `periods` the counters of its AI payments. Invoices without a paid date are not sales. Pure.
 */
export function computeSales(invoices: readonly SaleInvoice[], usage: UsageByMonth, now: Date, periods: UsageByPeriod = new Map()): Sale[] {
  const nowMs = now.getTime();
  const rate = ASSUMPTIONS.iqdPerUsd;
  const lives: Live[] = invoices
    .filter((i) => i.paidAt instanceof Date && Number.isFinite(i.paidAt.getTime()))
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((inv) => ({
      inv,
      start: inv.paidAt.getTime(),
      end: inv.paidAt.getTime() + periodDaysOf(inv.product, inv.plan) * DAY,
      own: hasOwnCost(inv.product),
      usedMicro: null,
      carriedMicro: 0,
      closesAt: 0,
      open: false,
      weight: Math.max(0, num(inv.amountIqd)) / periodDaysOf(inv.product, inv.plan),
      usd: noParts(),
      restUsd: 0,
      seen: { ai: new Set(), pictures: new Set(), videos: new Set(), voice: new Set(), infra: new Set() },
    }));

  for (const l of lives) {
    if (!l.own) continue;
    const key = OWN_COST_PART[l.inv.product];
    l.usd[key] = ownCostIqd(l.inv) / rate;
    l.seen[key].add("counted");
  }

  // An AI payment that opened a period has its own counter: that is its AI cost, on whatever day of which month it was used.
  const aiLives = lives.filter((l) => l.inv.product === "AI");
  const starts = [...periods.keys()].sort((a, b) => a - b);
  for (const [n, l] of aiLives.entries()) {
    const k = starts.findIndex((s) => s >= l.start && s - l.start < SAME_START_MS);
    if (k < 0) continue;
    const p = periods.get(starts.splice(k, 1)[0])!;
    // The next AI payment opens a period of its own and closes this one, whatever time it had left.
    l.closesAt = Math.min(p.endMs ?? l.end, aiLives[n + 1]?.start ?? Infinity);
    l.end = Math.max(l.end, l.closesAt);
    l.carriedMicro = Math.max(0, num(p.carriedMicro));
    l.usedMicro = p.usedMicro === null && l.carriedMicro === 0 ? null : Math.max(0, num(p.usedMicro));
    if (l.usedMicro !== null) l.seen.ai.add("recorded");
  }
  // Payments whose unused allowance went along from one to the next are settled together.
  for (let i = 0; i < aiLives.length; ) {
    let j = i;
    while (j + 1 < aiLives.length && aiLives[j].usedMicro !== null && aiLives[j + 1].usedMicro !== null && aiLives[j + 1].carriedMicro > 0) j++;
    if (aiLives[i].usedMicro !== null) settle(aiLives.slice(i, j + 1), nowMs);
    i = j + 1;
  }
  // What the months recorded besides: each period's use is taken out of the months it ran in, the earliest first, as far as they recorded it.
  const monthUsd = new Map<string, number>();
  for (const [key, u] of usage) monthUsd.set(key, Math.max(0, num(u.aiMicro) + num(u.noshopMicro)) / 1e6);
  for (const l of lives) {
    let left = (l.usedMicro ?? 0) / 1e6;
    for (let m = monthStart(keyOf(l.start)); left > 0 && m < l.end; m = nextMonthStart(m)) {
      const have = monthUsd.get(keyOf(m)) ?? 0;
      const taken = Math.min(have, left);
      monthUsd.set(keyOf(m), have - taken);
      left -= taken;
    }
  }

  const plans = lives.filter((l) => !l.own);
  if (plans.length > 0) {
    const first = Math.min(...plans.map((l) => l.start));
    const last = Math.max(...plans.map((l) => l.end));
    const cuts = new Set<number>([first, last]);
    for (const l of plans) {
      cuts.add(l.start);
      cuts.add(l.end);
    }
    if (nowMs > first && nowMs < last) cuts.add(nowMs);
    for (let m = monthStart(keyOf(first)); m < last; m = nextMonthStart(m)) if (m > first) cuts.add(m);
    const edges = [...cuts].sort((a, b) => a - b);
    const activeIn = (a: number, b: number): Live[] => plans.filter((l) => l.start <= a && l.end >= b);
    // The time of each month, up to now, that a plan invoice without a counter of its own covers: that month's cost is spread over exactly this.
    const coveredMs = new Map<string, number>();
    for (let k = 0; k + 1 < edges.length; k++) {
      const a = edges[k];
      const b = edges[k + 1];
      if (a < nowMs && activeIn(a, b).some((l) => l.usedMicro === null)) coveredMs.set(keyOf(a), (coveredMs.get(keyOf(a)) ?? 0) + (b - a));
    }

    for (let k = 0; k + 1 < edges.length; k++) {
      const a = edges[k];
      const b = edges[k + 1];
      const span = b - a;
      const active = activeIn(a, b);
      if (span <= 0 || active.length === 0) continue;

      if (a >= nowMs) {
        // The rest of a running period: each invoice at its own plan's expected rate.
        for (const l of active) {
          const e = expectedUsd(l.inv.product, l.inv.plan);
          for (const key of COST_KEYS) {
            let v = (e[key] * span) / MONTH;
            // A payment buys one allowance: what is left of it is the most its AI can still cost, and nothing once its counter stopped.
            if (key === "ai" && l.usedMicro !== null) v = l.open ? Math.min(v, Math.max(0, e.ai - l.usd.ai)) : 0;
            l.usd[key] += v;
            l.restUsd += v;
            if (e[key] > 0) l.seen[key].add("assumed");
          }
        }
        continue;
      }

      const month = keyOf(a);
      const u = usage.get(month) ?? ZERO_USAGE;
      const sharing = active.filter((l) => l.usedMicro === null);
      const frac = sharing.length > 0 ? span / coveredMs.get(month)! : 0; // this stretch is part of it, so it is at least span
      const totalWeight = sharing.reduce((sum, l) => sum + l.weight, 0);
      const shareOf = (l: Live): number => (totalWeight > 0 ? l.weight / totalWeight : 1 / sharing.length);
      const covered = active.some((l) => l.inv.product === "AI"); // a paid AI plan pays renders out of ai_micro already
      const aiUsd = monthUsd.get(month) ?? 0;
      const picturesUsd = Math.max(0, num(u.images)) * RENDER_USD.image;
      const videosUsd = Math.max(0, num(u.videosLite) + num(u.videosPro)) * RENDER_USD.video;
      for (const l of active) {
        if (l.usedMicro === null) {
          l.usd.ai += aiUsd * frac * shareOf(l);
          l.seen.ai.add("recorded");
        }
        if (covered) {
          l.seen.pictures.add("included");
          l.seen.videos.add("included");
        } else {
          l.usd.pictures += picturesUsd * frac * shareOf(l);
          l.usd.videos += videosUsd * frac * shareOf(l);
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
    // When nothing can change it any more: see "Status" above. (A period that ends as a month begins has nothing to wait for.)
    const finalAt = l.own ? l.end : l.usedMicro !== null ? l.end + SETTLE_MS : nextMonthStart(l.end - 1);
    const earned = nowMs >= finalAt && !l.open;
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
      status: earned ? "earned" : "pending",
      revenueIqd,
      feeIqd,
      parts,
      costsIqd,
      profitIqd,
      shareIqd: Math.round(profitIqd * PARTNER_SHARE),
      restIqd: earned ? 0 : Math.min(costsIqd, Math.max(0, Math.round(l.restUsd * rate))),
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
