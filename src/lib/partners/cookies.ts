// Cookie names and the calendar the numbers use. Pure. Options copy sourceCookieOptions (src/lib/signup-source.ts).

/** Which partner's link brought this browser: first touch wins, 60 days. */
export const REF_COOKIE = "gituas_ref";
/** The Baghdad day on which this browser was already counted as a click (any partner), so it counts once a day. */
export const REF_DAY_COOKIE = "gituas_ref_d";

export const REF_MAX_AGE_SEC = 60 * 60 * 24 * 60;
const DAY_MARKER_MAX_AGE_SEC = 60 * 60 * 25;

type Opts = { httpOnly: boolean; sameSite: "lax"; secure: boolean; path: string; maxAge: number };

export function refCookieOptions(): Opts {
  return { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: REF_MAX_AGE_SEC };
}

export function refDayCookieOptions(): Opts {
  return { ...refCookieOptions(), maxAge: DAY_MARKER_MAX_AGE_SEC };
}

const BAGHDAD_MS = 3 * 60 * 60 * 1000;

/** The Baghdad calendar day (UTC+3, no daylight saving) as YYYY-MM-DD. */
export function baghdadDay(now: Date): string {
  return new Date(now.getTime() + BAGHDAD_MS).toISOString().slice(0, 10);
}

/** The Baghdad calendar month as YYYY-MM. */
export function baghdadMonth(date: Date): string {
  return baghdadDay(date).slice(0, 7);
}

/** The last `n` Baghdad months ending with the month of `now`, oldest first, as YYYY-MM. */
export function lastMonths(now: Date, n = 12): string[] {
  const [y, m] = baghdadMonth(now).split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const idx = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}
