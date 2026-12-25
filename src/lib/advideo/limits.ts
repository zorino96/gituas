import { db } from "@/lib/db";
import { monthKey } from "@/lib/billing/month";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { refundVideoRender, rendersLeft } from "@/lib/ai/render-spend";
import { SHOP_LIMITS, STORE_PLANS, planUsesOpus, type StorePlan } from "@/lib/shop/plans";

/** LITE: the script is written by Claude Haiku. PRO: Claude Opus art-directs it (only a plan that includes Opus makes PRO videos). */
export type VideoTier = "LITE" | "PRO";
export const VIDEO_TIERS: readonly VideoTier[] = ["LITE", "PRO"];

/**
 * Videos one store's plan brings per month. Each one costs a model call and about five voice lines
 * (the voice is the larger part of the cost). What a workspace may make is the sum over its paid
 * stores (tenantLimits). There is no per-day count (owner decision 2026-12-07): the month is the plan.
 * (A paid AI plan has no count at all: its AI credit pays for each video, see workspaceVideos.)
 * Opus is the Opus plan's alone.
 */
export const VIDEO_LIMITS = Object.fromEntries(
  STORE_PLANS.map((p) => [p, planUsesOpus(p) ? { LITE: 0, PRO: SHOP_LIMITS[p].videosPerMonth } : { LITE: SHOP_LIMITS[p].videosPerMonth, PRO: 0 }]),
) as Record<StorePlan, Record<VideoTier, number>>;

export function isVideoTier(v: unknown): v is VideoTier {
  return v === "LITE" || v === "PRO";
}

// Usage rows are keyed by a plain id string: here the workspace id.
const metric = (tier: VideoTier) => `advideo_${tier.toLowerCase()}`;
/** Videos started today (a plain count for the screens; it limits nothing). */
const DAY_METRIC = "advideo_day";
/** Videos that failed today AFTER their voice was paid (the fence below). */
const FAIL_METRIC = "advideo_paidfail_day";

/**
 * The one thing that is still counted per day: a video that fails after its voice was paid for gives its place in the month back,
 * so without a fence a render that fails every time could be started again and again, each time paying a voice that comes to nothing.
 * After this many such failures in a Baghdad day the workspace makes no new video until tomorrow. It never refuses a video that
 * is simply one more of the day: the cost of a day's good videos is bounded by the month's number, which is the plan.
 */
export const PAID_FAILS_PER_DAY = 1;

/** The Baghdad calendar day, YYYY-MM-DD (the `month` column holds any period key). */
export function dayKey(now = Date.now()): string {
  return new Date(now + 3 * 3_600_000).toISOString().slice(0, 10);
}

export async function videosUsed(scope: string, tier: VideoTier): Promise<number> {
  const row = await db.usage.findUnique({ where: { tenantId_month_metric: { tenantId: scope, month: monthKey(), metric: metric(tier) } }, select: { count: true } });
  return row?.count ?? 0;
}

/** Videos this workspace started today (Baghdad), of every tier. */
export async function videosToday(scope: string, now = Date.now()): Promise<number> {
  const row = await db.usage.findUnique({ where: { tenantId_month_metric: { tenantId: scope, month: dayKey(now), metric: DAY_METRIC } }, select: { count: true } });
  return row?.count ?? 0;
}

const bump = (scope: string, month: string, m: string, by: number) =>
  db.usage.upsert({
    where: { tenantId_month_metric: { tenantId: scope, month, metric: m } },
    create: { tenantId: scope, month, metric: m, count: by },
    update: { count: { increment: by } },
    select: { count: true },
  });

/** Videos that failed today after their voice was paid for (Baghdad). */
export async function paidFailuresToday(scope: string, now = Date.now()): Promise<number> {
  const row = await db.usage.findUnique({ where: { tenantId_month_metric: { tenantId: scope, month: dayKey(now), metric: FAIL_METRIC } }, select: { count: true } });
  return row?.count ?? 0;
}

/**
 * Takes one video's place in the month (and in the day's plain count), in one step each: the counters are raised first
 * and checked afterwards, so parallel requests cannot all read "room left" and all go through. A place
 * that was over the month is given back at once. "daily" is only the paid-failure fence (PAID_FAILS_PER_DAY).
 */
export async function claimVideoSlot(scope: string, tier: VideoTier, limits: { month: number }): Promise<{ ok: true } | { ok: false; error: "daily" | "limit" }> {
  const day = dayKey();
  const month = monthKey();
  if ((await paidFailuresToday(scope)) >= PAID_FAILS_PER_DAY) return { ok: false, error: "daily" };
  await bump(scope, day, DAY_METRIC, 1);
  const m = await bump(scope, month, metric(tier), 1);
  if (m.count > limits.month) {
    await bump(scope, month, metric(tier), -1);
    await bump(scope, day, DAY_METRIC, -1);
    return { ok: false, error: "limit" };
  }
  return { ok: true };
}

/**
 * Gives back the place of a video that never came out (by the day and month it was counted in).
 * `keepDay`: the voice was already paid for, so the failure is counted for today (the month's place goes back for the day's first such failure only):
 * a video that fails every time can cost its voice PAID_FAILS_PER_DAY times a day, not once a click. The same goes for the AI credit of a
 * workspace on a paid AI plan, which pays for the render (render-spend.ts): it goes back with the day, and stays spent with `keepDay`.
 * `credit: false` leaves the credit alone (the video was refused before any was taken). `story`: the video was a story, charged as one.
 */
export async function refundVideo(scope: string, tier: VideoTier, createdAt: Date = new Date(), opts: { keepDay?: boolean; credit?: boolean; story?: boolean } = {}): Promise<void> {
  const giveMonthBack = () =>
    db.usage.updateMany({ where: { tenantId: scope, month: monthKey(createdAt), metric: metric(tier), count: { gt: 0 } }, data: { count: { decrement: 1 } } });
  if (opts.keepDay) {
    // Only the first PAID_FAILS_PER_DAY paid failures of a day give their month's place back. Up to AD_IN_FLIGHT_MAX videos per store
    // (more through parallel requests) can be under way before the first failure lands and fences the day; the ones after it keep
    // their place, so a render that fails every time costs at most the month's number (which the plan is priced at) plus one a day.
    const f = await bump(scope, dayKey(), FAIL_METRIC, 1);
    if (f.count <= PAID_FAILS_PER_DAY) await giveMonthBack();
    return;
  }
  await giveMonthBack();
  // A story was charged as one (about twice an ad's voice, prepare.ts): the same amount goes back.
  if (opts.credit !== false) await refundVideoRender(scope, opts.story === true, createdAt);
  await db.usage.updateMany({ where: { tenantId: scope, month: dayKey(createdAt.getTime()), metric: DAY_METRIC, count: { gt: 0 } }, data: { count: { decrement: 1 } } });
}

export interface Allowance {
  limit: number;
  used: number;
  left: number;
}

export function allowance(limit: number, used: number): Allowance {
  return { limit, used, left: Math.max(0, limit - used) };
}

export interface WorkspaceVideos {
  LITE: Allowance;
  PRO: Allowance;
  today: { used: number; max: number };
  /**
   * A paid AI plan: there is no count, the AI credit is the limit. `left` is then about how many videos the credit still pays for (one
   * credit for both kinds, so the two are not added together), and `limit` only says that the kind is in the plan: it is never shown.
   */
  byCredit?: true;
}

/**
 * What a workspace may make this month, with what it has used. `today` is the paid-failure fence, not a count of videos:
 * `used` videos failed today after their voice was paid, and at `max` no new video is started until tomorrow.
 */
export async function workspaceVideos(scope: string): Promise<WorkspaceVideos> {
  const [lim, lite, pro, failed] = await Promise.all([limitsOf(scope), videosUsed(scope, "LITE"), videosUsed(scope, "PRO"), paidFailuresToday(scope)]);
  const out: WorkspaceVideos = { LITE: allowance(lim.videos.LITE, lite), PRO: allowance(lim.videos.PRO, pro), today: { used: failed, max: PAID_FAILS_PER_DAY } };
  if (!lim.byCredit) return out;
  const credit = await rendersLeft(scope, "video");
  // The plan is paid by its credit and that could not be read: a failed read like any other, never a number from the runaway stop above.
  if (credit === null) throw new Error("the AI credit could not be read");
  const capped = (a: Allowance): Allowance => ({ ...a, left: Math.min(a.left, credit) });
  return { ...out, LITE: capped(out.LITE), PRO: capped(out.PRO), byCredit: true };
}
