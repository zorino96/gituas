// The money limits of a TikTok campaign Gituas creates (stage 2). Pure: no network, no database.
//
// The owner reads and types US DOLLARS, and the limits are in dollars. The ad account may be billed in USD or in Iraqi dinar (IQD):
// for a dinar account the dollar amount goes to TikTok as whole dinars at iqdPerUsd() (TIKTOK_ADS_IQD_PER_USD, default 1310).
// Any other currency is refused. TikTok's own dinar minimum is not published: if it refuses a budget, the "budget" error asks the
// owner to raise the daily budget.
//
// TikTok's own minimums (help centre "budget", VERIFY on the sandbox): an ad group needs more than 20 USD a day, and a lifetime
// budget of at least days x 20 USD. VERIFY on the sandbox that exactly 20.00 a day (lifetime 20 x days) is accepted: the help centre
// says "exceed"; if TikTok refuses the boundary, raise MIN_DAILY_USD to 21. Gituas adds a maximum per day (TIKTOK_ADS_MAX_DAILY, default 50) so a typo (500 for 50) is
// refused, and it can never be raised above HARD_MAX_DAILY in code.

import { toMinor } from "./minor";
import { DAYS, DEFAULT_IQD_PER_USD, MIN_DAILY_USD } from "./tiktok-brief";

export { DEFAULT_IQD_PER_USD };

type Env = Record<string, string | undefined>;

/** The ad account currencies Gituas creates campaigns for. */
export const ACCOUNT_CURRENCIES: readonly string[] = ["USD", "IQD"];
export const DEFAULT_MAX_DAILY = 50;
export const HARD_MAX_DAILY = 1000;
/** Create attempts a workspace may make per (Baghdad) day: a loop can never fill an ad account. */
export const ATTEMPTS_PER_DAY = 5;

export const currencySupported = (currency: string): boolean => ACCOUNT_CURRENCIES.includes(currency.toUpperCase());

const positive = (raw: string | undefined): number | null => {
  const n = Number(String(raw ?? "").trim());
  return raw && raw.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

/** The most a campaign may spend per day, in US dollars. Missing or invalid: 50. Never above 1000. */
export function maxDaily(env: Env = process.env): number {
  return Math.min(HARD_MAX_DAILY, positive(env.TIKTOK_ADS_MAX_DAILY) ?? DEFAULT_MAX_DAILY);
}

/** A dollar is worth 1000 to 3000 dinars here. A rate outside that is a typing mistake (people quote it per 100 dollars: 131000), and it would multiply the money sent. */
const RATE = { min: 1000, max: 3000 } as const;

export function iqdPerUsd(env: Env = process.env): number {
  const rate = positive(env.TIKTOK_ADS_IQD_PER_USD);
  return rate !== null && rate >= RATE.min && rate <= RATE.max ? rate : DEFAULT_IQD_PER_USD;
}

/** Whole dinars for a dollar amount (counted in its cents) at `rate` dinars a dollar: what TikTok gets for a dinar ad account. */
export const usdToIqd = (usd: number, rate: number): number => Math.round((toMinor(usd, "USD") * rate) / 100);

export type BudgetError = "currency" | "invalid" | "below_min" | "above_max" | "days";
export type BudgetCheck =
  /** dailyMinor / totalMinor are in the ACCOUNT's minor units (USD cents, whole dinars); dailyUsdCents is what the owner typed. */
  | { ok: true; dailyMinor: number; totalMinor: number; days: number; dailyUsdCents: number; iqdPerUsd?: number }
  /** min / max are dollars, so `currency` is "USD"; for the currency error it is the account's own. */
  | { ok: false; error: BudgetError; min: number; max: number; currency: string };

/**
 * A daily budget in US DOLLARS and a number of days, checked against TikTok's minimum and Gituas' maximum, and turned into the
 * ad account's currency.
 */
export function checkBudget(i: { currency: string; daily: number; days: number }, env: Env = process.env): BudgetCheck {
  const cur = i.currency.toUpperCase();
  const max = maxDaily(env);
  const min = MIN_DAILY_USD;
  const fail = (error: BudgetError, currency = "USD"): BudgetCheck => ({ ok: false, error, min, max, currency });
  if (!currencySupported(cur)) return fail("currency", cur);
  if (!Number.isInteger(i.days) || i.days < DAYS.min || i.days > DAYS.max) return fail("days");
  if (typeof i.daily !== "number" || !Number.isFinite(i.daily) || i.daily <= 0) return fail("invalid");
  const dailyUsdCents = toMinor(i.daily, "USD");
  if (dailyUsdCents < toMinor(min, "USD")) return fail("below_min");
  if (dailyUsdCents > toMinor(max, "USD")) return fail("above_max");
  const rate = cur === "IQD" ? iqdPerUsd(env) : undefined;
  const dailyMinor = rate ? usdToIqd(i.daily, rate) : dailyUsdCents;
  return { ok: true, dailyMinor, totalMinor: dailyMinor * i.days, days: i.days, dailyUsdCents, ...(rate ? { iqdPerUsd: rate } : {}) };
}

/** The form's starting daily budget: the plan's dollars a day (planDailyUsd) in whole dollars, kept inside [min, max]. */
export function startDailyUsd(planUsd: number, env: Env = process.env): number {
  const usd = Math.round(planUsd);
  return Math.min(maxDaily(env), Math.max(MIN_DAILY_USD, Number.isFinite(usd) ? usd : MIN_DAILY_USD));
}
