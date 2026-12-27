// The TikTok boost brief: the link parser and the check that keeps every choice inside the catalogue (what TikTok's own Ads
// Manager offers). Pure: no network, no database. The AI call that fills it is in tiktok-boost.ts.

import { fromMinor, toMinor } from "./minor";
import { AGE_BANDS, DEFAULTS, GENDERS, INTERESTS, LOCATIONS, OBJECTIVES, labelsOf } from "./tiktok-catalogue";

export type ParsedPost =
  | { ok: true; url: string; handle: string | null; videoId: string | null }
  | { ok: false; error: "empty" | "invalid" };

const LONG = /^https?:\/\/(?:www\.|m\.)?tiktok\.com\/@([\w.-]+)\/(?:video|photo)\/(\d+)/i;
const SHORT = /^https?:\/\/(?:vm|vt)\.tiktok\.com\/[\w-]+\/?$/i;
const SHARE = /^https?:\/\/(?:www\.)?tiktok\.com\/t\/[\w-]+\/?$/i;

/** Accepts the link shapes TikTok's share sheet produces. Only the post is kept: tracking parameters are dropped. */
export function parseTikTokPostUrl(raw: string): ParsedPost {
  const input = String(raw ?? "").trim();
  if (!input) return { ok: false, error: "empty" };
  const long = input.match(LONG);
  if (long) return { ok: true, url: `https://www.tiktok.com/@${long[1]}/video/${long[2]}`, handle: long[1], videoId: long[2] };
  const bare = input.split(/[?#]/)[0];
  if (SHORT.test(bare) || SHARE.test(bare)) return { ok: true, url: bare, handle: null, videoId: null };
  return { ok: false, error: "invalid" };
}

/** The daily budget in US dollars a brief may suggest: TikTok enforces its own minimum, this is only a sane starting range. */
export const BUDGET_USD = { min: 25, max: 50 } as const;
/** TikTok's minimum per day for an ad group, in US dollars. */
export const MIN_DAILY_USD = 20;
/** Dinars per US dollar when TIKTOK_ADS_IQD_PER_USD is not set. A plan's dinar fields are always filled at this rate. */
export const DEFAULT_IQD_PER_USD = 1310;
export const DAYS = { min: 1, max: 30 } as const;

export type TikTokBrief = {
  objective: string;
  locations: string[];
  ageBands: string[];
  gender: string;
  interests: string[];
  currency: "IQD";
  /** The daily budget the AI proposed, in whole US dollars: what the person reads. Left out with `noBudget`, and by plans saved before it. */
  dailyUsd?: number;
  /**
   * Minor units of IQD (a dinar has no subunit, so these equal the dinar amounts): dailyUsd at DEFAULT_IQD_PER_USD. Saved plans
   * and the /mcp tool use these fields. Left out with `noBudget`.
   */
  dailyMinor?: number;
  totalMinor?: number;
  /** Outside Iraq: the plan names no place (the catalogue's are Iraqi) and no budget. */
  noBudget?: boolean;
  days: number;
  adText: string;
  hashtags: string[];
  reasons: string[];
};

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const strings = (v: unknown, max: number, len: number): string[] =>
  (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim().slice(0, len)).filter(Boolean).slice(0, max);

/** The catalogue entries the model named (case-insensitive), each once, in catalogue spelling. What is not in it goes to `dropped`. */
function keep(values: string[], allowed: string[], kind: string, dropped: string[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    const hit = allowed.find((a) => a.toLowerCase() === v.trim().toLowerCase());
    if (hit) {
      if (!out.includes(hit)) out.push(hit);
    } else dropped.push(`${kind}: ${v.slice(0, 40)}`);
  }
  return out;
}

export type Validated = { ok: true; brief: TikTokBrief; dropped: string[] } | { ok: false };

/** Nothing outside the catalogue reaches a brief. The model's own budget and length are kept inside sane bounds. */
export function validateBrief(raw: unknown, outside = false): Validated {
  if (!raw || typeof raw !== "object") return { ok: false };
  const r = raw as Record<string, unknown>;
  const adText = typeof r.adText === "string" ? r.adText.replace(/\s+/g, " ").trim().slice(0, 100) : "";
  if (!adText) return { ok: false };
  const dropped: string[] = [];
  const locations = outside ? [] : keep(strings(r.locations, 8, 40), labelsOf(LOCATIONS), "location", dropped);
  const ageBands = keep(strings(r.ageBands, 6, 12), labelsOf(AGE_BANDS), "age", dropped);
  const interests = keep(strings(r.interests, 8, 60), labelsOf(INTERESTS), "interest", dropped);
  const gender = labelsOf(GENDERS).find((g) => g.toLowerCase() === String(r.gender ?? "").trim().toLowerCase()) ?? "All";
  const objective = labelsOf(OBJECTIVES).find((o) => o.toLowerCase() === String(r.objective ?? "").trim().toLowerCase()) ?? OBJECTIVES[0].label;
  const days = clampInt(r.days, DAYS.min, DAYS.max, DEFAULTS.days);
  const dailyUsd = clampInt(r.dailyUsd, BUDGET_USD.min, BUDGET_USD.max, BUDGET_USD.min);
  const dailyMinor = toMinor(dailyUsd * DEFAULT_IQD_PER_USD, "IQD");
  return {
    ok: true,
    dropped,
    brief: {
      objective,
      // Nothing usable named: the whole country, which is a catalogue entry too.
      locations: locations.length || outside ? locations : [LOCATIONS[0].label],
      ageBands: ageBands.length ? ageBands : labelsOf(AGE_BANDS),
      gender,
      interests,
      currency: "IQD",
      ...(outside ? { noBudget: true } : { dailyUsd, dailyMinor, totalMinor: dailyMinor * days }),
      days,
      adText,
      hashtags: strings(r.hashtags, 8, 40).map((h) => (h.startsWith("#") ? h : `#${h.replace(/\s+/g, "")}`)),
      reasons: strings(r.reasons, 4, 200),
    },
  };
}

/** Whole dinars for display (the brief stores minor units); 0 when the plan has no budget. */
export const dailyIqd = (b: Pick<TikTokBrief, "dailyMinor">): number => fromMinor(b.dailyMinor ?? 0, "IQD");
export const totalIqd = (b: Pick<TikTokBrief, "totalMinor">): number => fromMinor(b.totalMinor ?? 0, "IQD");

/**
 * A plan's budget in US dollars a day: `dailyUsd`, or for a plan saved before it (dinar only) the dinar amount at
 * DEFAULT_IQD_PER_USD in whole dollars, never under TikTok's minimum. 0 when the plan has no budget.
 */
export function planDailyUsd(b: Pick<TikTokBrief, "dailyUsd" | "dailyMinor">): number {
  if (b.dailyUsd) return b.dailyUsd;
  const iqd = dailyIqd(b);
  return iqd ? Math.max(MIN_DAILY_USD, Math.round(iqd / DEFAULT_IQD_PER_USD)) : 0;
}

const DINAR = /دینار|دينار|د\.ع|\bIQD\b|\bdinars?\b/i;

/** The plan's reasons to show. A plan saved before `dailyUsd` may name its budget in dinar beside a budget now shown in dollars: those sentences are left out. */
export function planReasons(b: Pick<TikTokBrief, "dailyUsd" | "reasons">): string[] {
  return b.dailyUsd ? b.reasons : b.reasons.filter((x) => !DINAR.test(x));
}
