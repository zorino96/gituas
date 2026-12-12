// Rules for posts scheduled for later. Pure, so the server action, the cron
// route and the composer agree on them.

import { ckb, type Dict } from "@/lib/i18n/ckb";
import { DEFAULT_ZONE, offsetText, wallClock, wallToUtc } from "@/lib/time-zone";

type ScheduleText = Pick<Dict["actions"]["publish"], "noTiktokSchedule" | "tooSoon" | "tooFar" | "badTime" | "skippedTime">;

/** TikTok's audited Direct Post flow needs the person present, so it is never scheduled. */
export const SCHEDULE_NO_TIKTOK = ckb.actions.publish.noTiktokSchedule;

const MINUTE = 60_000;
const DAY = 86_400_000;
export const MIN_LEAD_MS = 10 * MINUTE;
export const MAX_LEAD_MS = 60 * DAY;

/** Why this post cannot be scheduled, in the given wording (Sorani by default), or null when it can. `skipped`: the time fell in an hour the clock skips (isSkippedTime). */
export function scheduleProblem(targets: string[], runAt: Date, now: Date, t: ScheduleText = ckb.actions.publish, skipped = false): string | null {
  if (targets.includes("TT")) return t.noTiktokSchedule;
  if (Number.isNaN(runAt.getTime())) return skipped ? t.skippedTime : t.badTime;
  if (runAt.getTime() < now.getTime() + MIN_LEAD_MS) return t.tooSoon;
  if (runAt.getTime() > now.getTime() + MAX_LEAD_MS) return t.tooFar;
  return null;
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * A `datetime-local` value ("YYYY-MM-DDTHH:mm") read as Asia/Baghdad time
 * (UTC+3, no daylight saving) and returned as the UTC instant.
 * Malformed or impossible input (month 13, 31 February) gives an Invalid Date.
 */
export function baghdadLocalToUtc(local: string): Date {
  const m = LOCAL.exec(local);
  if (!m) return new Date(NaN);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const utc = new Date(Date.UTC(y, mo - 1, d, h - 3, mi));
  // Date.UTC rolls impossible dates over; a real wall-clock time reads back the same.
  const back = new Date(utc.getTime() + 3 * 60 * MINUTE);
  const same =
    back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d && back.getUTCHours() === h && back.getUTCMinutes() === mi;
  return same ? utc : new Date(NaN);
}

/**
 * The same value read on a workspace's own clock. Where summer time ends an hour comes twice: the first one is meant, unless the value
 * carries its offset ("2026-10-25T02:30+01:00", as utcToLocal writes the second). An hour that summer time skips is an Invalid Date.
 */
export function localToUtc(local: string, zone: string = DEFAULT_ZONE): Date {
  if (zone === DEFAULT_ZONE) return baghdadLocalToUtc(local);
  const wall = local.slice(0, 16);
  // A date that does not exist is refused by the same rule as on Baghdad time.
  if (Number.isNaN(baghdadLocalToUtc(wall).getTime())) return new Date(NaN);
  if (local.length > 16) return new Date(/^[+-]\d{2}:\d{2}$/.test(local.slice(16)) ? `${wall}:00${local.slice(16)}` : NaN);
  return new Date(wallToUtc(wall, zone) ?? NaN);
}

/** An instant as the value localToUtc reads back to the same minute. */
export function utcToLocal(at: Date, zone: string): string {
  const wall = wallClock(at.getTime(), zone).slice(0, 16);
  const same = Math.floor((wallToUtc(wall, zone) ?? NaN) / MINUTE) === Math.floor(at.getTime() / MINUTE);
  return same ? wall : `${wall}${offsetText(at.getTime(), zone)}`;
}

/** Whether this value is a real date and time that the zone's clock skips (summer time begins). */
export function isSkippedTime(local: string, zone: string): boolean {
  return zone !== DEFAULT_ZONE && !Number.isNaN(baghdadLocalToUtc(local).getTime()) && Number.isNaN(localToUtc(local, zone).getTime());
}
