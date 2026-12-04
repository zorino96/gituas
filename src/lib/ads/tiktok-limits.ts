// The money limits of a TikTok campaign Gituas creates (stage 2). Pure: no network, no database.
//
// TikTok's own minimums (help centre "budget", VERIFY on the sandbox): an ad group needs more than 20 USD a day, and a lifetime
// budget of at least days x 20 USD. VERIFY on the sandbox that exactly 20.00 a day (lifetime 20 x days) is accepted: the help centre
// says "exceed"; if TikTok refuses the boundary, raise MIN_DAILY.USD to 21. Gituas adds a maximum per day (TIKTOK_ADS_MAX_DAILY, default 50) so a typo (500 for 50) is
// refused, and it can never be raised above HARD_MAX_DAILY in code. Only USD ad accounts are supported for now (Iraq accounts bill in
// USD); another currency means adding its row to MIN_DAILY.

import { toMinor } from "./minor";
import { DAYS } from "./tiktok-brief";

type Env = Record<string, string | undefined>;

/** Ad group minimum per day, in the currency's major unit. A currency missing here is not supported. */
export const MIN_DAILY: Record<string, number> = { USD: 20 };
export const DEFAULT_MAX_DAILY = 50;
export const HARD_MAX_DAILY = 1000;
export const DEFAULT_IQD_PER_USD = 1310;
/** Create attempts a workspace may make per (Baghdad) day: a loop can never fill an ad account. */
export const ATTEMPTS_PER_DAY = 5;

export const currencySupported = (currency: string): boolean => currency.toUpperCase() in MIN_DAILY;

const positive = (raw: string | undefined): number | null => {
  const n = Number(String(raw ?? "").trim());
  return raw && raw.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

/** The most a campaign may spend per day, in the account currency (USD). Missing or invalid: 50. Never above 1000. */
export function maxDaily(env: Env = process.env): number {
  return Math.min(HARD_MAX_DAILY, positive(env.TIKTOK_ADS_MAX_DAILY) ?? DEFAULT_MAX_DAILY);
}

export function iqdPerUsd(env: Env = process.env): number {
  return positive(env.TIKTOK_ADS_IQD_PER_USD) ?? DEFAULT_IQD_PER_USD;
}

export type BudgetError = "currency" | "invalid" | "below_min" | "above_max" | "days";
export type BudgetCheck =
  | { ok: true; dailyMinor: number; totalMinor: number; days: number }
  | { ok: false; error: BudgetError; min: number; max: number };

/** A daily budget (major units of the account currency) and a number of days, checked against TikTok's minimum and Gituas' maximum. */
export function checkBudget(i: { currency: string; daily: number; days: number }, env: Env = process.env): BudgetCheck {
  const cur = i.currency.toUpperCase();
  const max = maxDaily(env);
  const min = MIN_DAILY[cur] ?? 0;
  if (!currencySupported(cur)) return { ok: false, error: "currency", min, max };
  if (!Number.isInteger(i.days) || i.days < DAYS.min || i.days > DAYS.max) return { ok: false, error: "days", min, max };
  if (typeof i.daily !== "number" || !Number.isFinite(i.daily) || i.daily <= 0) return { ok: false, error: "invalid", min, max };
  const dailyMinor = toMinor(i.daily, cur);
  if (dailyMinor < toMinor(min, cur)) return { ok: false, error: "below_min", min, max };
  if (dailyMinor > toMinor(max, cur)) return { ok: false, error: "above_max", min, max };
  return { ok: true, dailyMinor, totalMinor: dailyMinor * i.days, days: i.days };
}

/** The form's starting daily budget in USD: the plan's dinar amount converted, rounded to whole dollars, kept inside [min, max]. */
export function startDailyUsd(planDailyIqd: number, env: Env = process.env): number {
  const usd = Math.round(planDailyIqd / iqdPerUsd(env));
  return Math.min(maxDaily(env), Math.max(MIN_DAILY.USD, Number.isFinite(usd) ? usd : MIN_DAILY.USD));
}
