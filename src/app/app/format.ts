// Display helpers for the merchant app. Numbers are shown in Arabic-Indic digits,
// the way Kurdish and Iraqi merchants write them. Anything that produces words takes the
// dictionary as an optional last argument (client code passes `useT()`, server code
// `dict(await getLang())`) and defaults to Sorani.

import { ckb, type Dict } from "@/lib/i18n/ckb";
import { num } from "@/lib/i18n/num";
import { ar } from "@/lib/i18n/ar";
import { en } from "@/lib/i18n/en";
import { POSTS_WORDS } from "@/lib/i18n/posts-fix-words";
import { SCREENS_FIX_WORDS } from "@/lib/i18n/screens-fix-words";
import { DEFAULT_ZONE } from "@/lib/time-zone";
import { tiktokTranslate } from "@/lib/publishers/tiktok-errors";

export { num };

export function ago(iso?: string, t: Dict = ckb, now: number = Date.now()): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return t.time.now;
  const m = Math.round(s / 60);
  if (m < 60) return t.time.minutes(m);
  const h = Math.round(m / 60);
  if (h < 24) return t.time.hours(h);
  const d = Math.round(h / 24);
  if (d < 30) return t.time.days(d);
  const date = new Date(ms);
  return t.time.dayMonth(date.getDate(), t.time.months[date.getMonth()]);
}

/** A calendar date, e.g. "٣٠ی ئەیلوول ٢٠٢٦" or "٣٠ أيلول ٢٠٢٦". In the given zone (useZone, zoneOf), never the machine's own, so server and browser agree. Billing dates leave it out: they are Baghdad days. */
export function kuDate(iso: string | null | undefined, t: Dict = ckb, zone: string = DEFAULT_ZONE): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, day: "numeric", month: "numeric", year: "numeric" }).formatToParts(d);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return t.time.date(get("day"), t.time.months[get("month") - 1], get("year"));
}

/** A date and time, e.g. "٣٠ی ئەیلوول ٢٠٢٦، ١٥:٣٠", in the given zone (Baghdad time when left out). */
export function kuDateTime(iso: string | null | undefined, t: Dict = ckb, zone: string = DEFAULT_ZONE): string {
  const date = kuDate(iso, t, zone);
  if (!date || !iso) return "";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const time = t.fmt.digits(`${get("hour")}:${get("minute")}`);
  return `${date}${t.fmt.listSep}${time}`;
}

/** Sorani platform names. In a screen, prefer `t.platform` so the name follows the language. */
export const PLATFORM_NAME = ckb.platform;

/** Sorani TikTok audience labels. In a screen, prefer `t.privacy`. */
export const PRIVACY_LABEL: Record<string, string> = ckb.privacy;

/** Turn a raw platform error into one line a merchant can act on. */
export function friendlyError(raw: string | undefined, t: Dict = ckb): string {
  if (!raw) return t.errors.generic;
  const tt = tiktokTranslate(raw, t.errors.tiktok as never);
  if (tt) return tt;
  // Meta's code 190 is a dead token; the digits 190 inside an id, a size or a price are not.
  if (/not connected|expired|reconnect|"code":\s*190\b|\(#190\)/i.test(raw)) return t.errors.expired;
  const lang = t === en ? "en" : t === ar ? "ar" : "ckb";
  // The day's posts are used up: not a short rate limit, and nothing to do with the reply window.
  if (/publish quota reached/i.test(raw)) return POSTS_WORDS[lang].limit(t.platform.IG);
  if (/rate|limit|613|\(#4\)/i.test(raw)) return t.errors.rateLimit;
  // Only the reply window's own codes and words: "10" or "24h" inside any other sentence is not it.
  if (/2018278|2534022|131047|outside (?:of )?(?:the )?allowed window|24.?hour (?:reply |messaging )?window|more than 24 hours/i.test(raw)) return t.errors.window24h;
  // Meta's code 10 without the window's words above is a permission the app was not given.
  if (/\(#10\)|"code":\s*10\b/.test(raw)) return SCREENS_FIX_WORDS[lang].noPermission;
  if (/does not exist|cannot be loaded|\(#100\)|Unsupported/i.test(raw)) return t.errors.gone;
  return raw.length > 180 ? raw.slice(0, 180) + "…" : raw;
}
