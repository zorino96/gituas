// The terms of one TikTok campaign as the owner confirms them (TikTokCampaignTerms), their hash, the schedule, and the exact request
// bodies sent to the Marketing API. Pure: no network, no database. Every create body carries operation_status "DISABLE": nothing
// Gituas creates can spend money until the owner switches it on in TikTok Ads Manager.

import { createHash } from "node:crypto";

import { fromMinor } from "./minor";
import { DEFAULT_ZONE, validZone, zoneOffsetMs } from "./tiktok-zone";

export { DEFAULT_ZONE, validZone, zoneOffsetMs };

/** The goals Gituas creates. TRAFFIC needs a landing page (shops sell by message), so it is not offered. */
export const CREATE_OBJECTIVES = ["REACH", "VIDEO_VIEWS", "ENGAGEMENT"] as const;
export type CreateObjective = (typeof CREATE_OBJECTIVES)[number];

export type SparkIdentityType = "TT_USER" | "BC_AUTH_TT" | "AUTH_CODE";

export interface TikTokCampaignTerms {
  advertiserId: string;
  advertiserName: string;
  /** The ad account's own currency: "USD" or "IQD". */
  currency: string;
  /** The ad account's time zone, as TikTok reports it (shown). */
  timezone: string;
  /** The time zone the dates are counted in (the ad account's, else Baghdad). Missing: Baghdad. */
  zone?: string;
  briefKey: string;
  objective: CreateObjective;
  /** The catalogue label of the goal ("Video views"). */
  objectiveLabel: string;
  /** Minor units of `currency`: cents for USD, whole dinars for IQD. */
  dailyMinor: number;
  days: number;
  /** dailyMinor x days: the ad group's lifetime budget, the most it can ever spend. */
  totalMinor: number;
  /** "YYYY-MM-DD HH:MM:SS" in UTC, as the API takes it. */
  startUtc: string;
  endUtc: string;
  /** The same dates as the owner reads them (in `zone`), YYYY-MM-DD. */
  startDay: string;
  endDay: string;
  places: { label: string; id: string }[];
  /** Places of the plan TikTok does not offer for this account: shown, not sent. */
  droppedPlaces: string[];
  ages: string[];
  ageGroups: string[];
  gender: string;
  genderApi: string;
  interests: { label: string; id: string }[];
  droppedInterests: string[];
  identity: { type: SparkIdentityType; id: string; bcId?: string; name: string };
  /** The TikTok post (Spark Ads `tiktok_item_id`). */
  itemId: string;
  /** "linked": the TikTok account linked to the ad account owns the post; "code": a Spark ad code the owner made. */
  via: "linked" | "code";
  /** What TikTok says about the post (shown on the confirm screen; not part of the hash: cover links change on every read). */
  post: { caption: string; cover: string | null };
  /** Used in the campaign's name. */
  shopName: string;
  /** The plan's own daily budget in dinar (0: none), shown in dollars as "Plan suggested about ...". */
  planDailyIqd: number;
  /** The daily budget in US cents, as the owner reads and types it. Older snapshots lack it (all USD, where it equals dailyMinor). */
  dailyUsdCents?: number;
  /** IQD ad accounts only: the dinars per dollar dailyMinor was worked out with. */
  iqdPerUsd?: number;
}

/** Exactly what the owner agreed to: money, dates, audience, account and post. Covers and captions are left out on purpose. */
export function termsHash(t: TikTokCampaignTerms): string {
  const core = {
    a: t.advertiserId,
    c: t.currency,
    o: t.objective,
    d: t.dailyMinor,
    n: t.days,
    T: t.totalMinor,
    s: t.startUtc,
    e: t.endUtc,
    p: t.places.map((x) => x.id).sort(),
    g: [...t.ageGroups].sort(),
    x: t.genderApi,
    i: t.interests.map((x) => x.id).sort(),
    id: [t.identity.type, t.identity.id, t.identity.bcId ?? ""],
    it: t.itemId,
  };
  return createHash("sha256").update(JSON.stringify(core)).digest("hex");
}

const DAY_MS = 86_400_000;
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

const dayIn = (ms: number, zone: string) => new Date(ms + zoneOffsetMs(zone, ms)).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The UTC instant of midnight starting `day` (YYYY-MM-DD) in `zone`. */
function midnightUtc(day: string, zone: string): number {
  const asUtc = Date.parse(`${day}T00:00:00Z`);
  const first = asUtc - zoneOffsetMs(zone, asUtc);
  return asUtc - zoneOffsetMs(zone, first);
}

/**
 * Start: the next midnight at least one hour from now; end: `days` midnights later. Both midnights are in the AD ACCOUNT's time zone
 * (`zone`), because TikTok counts a lifetime budget's days there: a window from Baghdad midnight on an account in another zone touches
 * days + 1 of its calendar days, and the minimum (20 x days touched) would then be above the 20 x days budget. Sent in UTC
 * ("YYYY-MM-DD HH:MM:SS", the API takes UTC+0, VERIFY). A switched-on campaign still ends on the end date, so the total is a hard
 * ceiling. An unknown zone falls back to Baghdad.
 */
export function schedule(now: number, days: number, zone: string = DEFAULT_ZONE): { startUtc: string; endUtc: string; startDay: string; endDay: string } {
  const z = validZone(zone) ?? DEFAULT_ZONE;
  const soon = now + 3_600_000;
  const today = dayIn(soon, z);
  const startDay = midnightUtc(today, z) >= soon ? today : addDays(today, 1);
  return {
    startUtc: utc(midnightUtc(startDay, z)),
    endUtc: utc(midnightUtc(addDays(startDay, days), z)),
    startDay,
    // The last day the ads run, in the account's zone: the end is midnight, so the day before it.
    endDay: addDays(startDay, days - 1),
  };
}

/** A budget as the API takes it: a decimal in the currency's major unit. */
export const apiAmount = (minor: number, currency: string): number => Number(fromMinor(minor, currency).toFixed(2));

const short = (s: string, n: number) => Array.from(s.replace(/\s+/g, " ").trim()).slice(0, n).join("");

export function campaignName(t: TikTokCampaignTerms): string {
  return short(`Gituas · ${t.shopName || "TikTok"} · ${t.startDay}`, 100);
}

export function campaignBody(t: TikTokCampaignTerms, requestId: string): Record<string, unknown> {
  return {
    advertiser_id: t.advertiserId,
    campaign_name: campaignName(t),
    objective_type: t.objective,
    // The money ceiling is the ad group's lifetime budget; the campaign itself has none.
    budget_mode: "BUDGET_MODE_INFINITE",
    operation_status: "DISABLE",
    request_id: requestId,
  };
}

/** Optimisation and billing per goal (VERIFY each pair on the sandbox before the gate opens). */
export const GOAL_RULES: Record<CreateObjective, { optimization_goal: string; billing_event: string; extra?: Record<string, unknown> }> = {
  REACH: { optimization_goal: "REACH", billing_event: "CPM", extra: { frequency: 3, frequency_schedule: 7 } },
  VIDEO_VIEWS: { optimization_goal: "ENGAGED_VIEW", billing_event: "CPV" },
  ENGAGEMENT: { optimization_goal: "FOLLOWERS", billing_event: "OCPM" },
};

export function adgroupBody(t: TikTokCampaignTerms, campaignId: string, requestId: string): Record<string, unknown> {
  const rule = GOAL_RULES[t.objective];
  return {
    advertiser_id: t.advertiserId,
    campaign_id: campaignId,
    adgroup_name: short(`Gituas · ${t.startDay}`, 100),
    placement_type: "PLACEMENT_TYPE_NORMAL",
    placements: ["PLACEMENT_TIKTOK"],
    location_ids: t.places.map((p) => p.id),
    age_groups: t.ageGroups,
    gender: t.genderApi,
    ...(t.interests.length ? { interest_category_ids: t.interests.map((i) => i.id) } : {}),
    // Lifetime budget: the total on the confirm screen is the most it can ever spend.
    budget_mode: "BUDGET_MODE_TOTAL",
    budget: apiAmount(t.totalMinor, t.currency),
    schedule_type: "SCHEDULE_START_END",
    schedule_start_time: t.startUtc,
    schedule_end_time: t.endUtc,
    optimization_goal: rule.optimization_goal,
    billing_event: rule.billing_event,
    bid_type: "BID_TYPE_NO_BID",
    pacing: "PACING_MODE_SMOOTH",
    ...(rule.extra ?? {}),
    // Community interaction (followers) is delivered for the post's own account.
    ...(t.objective === "ENGAGEMENT"
      ? { identity_type: t.identity.type, identity_id: t.identity.id, ...(t.identity.bcId ? { identity_authorized_bc_id: t.identity.bcId } : {}) }
      : {}),
    operation_status: "DISABLE",
    request_id: requestId,
  };
}

/**
 * The ad: a Spark Ad of the owner's own post. Spark Ads use the post's caption, so no ad text is sent, and no call to action (a
 * shop here sells by message, and a call to action without a landing page can be refused; VERIFY on the sandbox).
 */
export function adBody(t: TikTokCampaignTerms, adgroupId: string): Record<string, unknown> {
  return {
    advertiser_id: t.advertiserId,
    adgroup_id: adgroupId,
    creatives: [
      {
        ad_name: short(`Gituas · ${t.startDay}`, 100),
        ad_format: "SINGLE_VIDEO",
        identity_type: t.identity.type,
        identity_id: t.identity.id,
        ...(t.identity.type === "BC_AUTH_TT" && t.identity.bcId ? { identity_authorized_bc_id: t.identity.bcId } : {}),
        tiktok_item_id: t.itemId,
        operation_status: "DISABLE",
      },
    ],
  };
}
