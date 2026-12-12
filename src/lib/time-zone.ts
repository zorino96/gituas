// The clock a workspace lives by. Iraq is the default: a workspace opened there, and every one that never named a zone, is on
// Baghdad time. One opened elsewhere takes the zone of its owner's browser at first use (src/app/app/time-zone-beacon.tsx).

//
// It is the clock of everything a person reads or types: schedules, dates on screen, "today" in the chat, the hour of the daily video.
// Billing days (paid until, renewals) and the daily and monthly allowance counters stay on Baghdad time for every workspace
// (src/lib/ai/slots.ts, src/lib/billing/reminders.ts): one calendar for money and limits, which changing the zone can never reset.

import { zoneOffsetMs } from "@/lib/ads/tiktok-zone";

export const DEFAULT_ZONE = "Asia/Baghdad";

/** An IANA zone name this server knows. Plain offsets ("+03:00") are refused: they would ignore summer time. */
export function isTimeZone(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 64 || !/^[A-Za-z]/.test(v)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

/** The zone of a workspace. Never throws, and never returns a name Intl would refuse. */
export function zoneOf(tenant: { region?: string | null; timeZone?: string | null } | null | undefined): string {
  return tenant && tenant.region !== "iraq" && isTimeZone(tenant.timeZone) ? tenant.timeZone : DEFAULT_ZONE;
}

/** Whether the browser's zone should still be asked for: opened outside Iraq or in an unknown place, and no zone yet. One from before regions were recorded stays as it is. */
export function wantsTimeZone(tenant: { region?: string | null; timeZone?: string | null }): boolean {
  return (tenant.region === "outside" || tenant.region === "unknown") && !tenant.timeZone;
}

const DAY = 86_400_000;

/** The zone's wall clock at this instant, "YYYY-MM-DDTHH:mm:ss". */
export function wallClock(ms: number, zone: string): string {
  return new Date(ms + zoneOffsetMs(zone, ms)).toISOString().slice(0, 19);
}

/** The zone's offset at this instant as it is written in a time: "+02:00", "-03:30". */
export function offsetText(ms: number, zone: string): string {
  const min = Math.round(zoneOffsetMs(zone, ms) / 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${min < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(min) / 60))}:${pad(Math.abs(min) % 60)}`;
}

/**
 * The instants at which the zone's clock shows this wall time (given as if it were UTC), earliest first: one on an ordinary day, two
 * in the hour that is repeated when summer time ends, none in the hour that is skipped when it begins.
 */
function instantsOf(wallMs: number, zone: string): number[] {
  const offsets = [zoneOffsetMs(zone, wallMs - DAY), zoneOffsetMs(zone, wallMs + DAY)];
  return [...new Set(offsets)].map((o) => wallMs - o).filter((ms) => ms + zoneOffsetMs(zone, ms) === wallMs).sort((a, b) => a - b);
}

/** A wall time "YYYY-MM-DDTHH:mm" of the zone as an instant. A repeated hour is its first pass; a skipped hour is null, as nobody can mean it. */
export function wallToUtc(wall: string, zone: string): number | null {
  return instantsOf(Date.parse(`${wall}:00Z`), zone)[0] ?? null;
}

/** The instant a day ("YYYY-MM-DD") begins in the zone. Where summer time begins at midnight that is the first minute the day has. */
export function dayStart(day: string, zone: string): number {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  return instantsOf(midnight, zone)[0] ?? midnight - zoneOffsetMs(zone, midnight - DAY);
}

/** The instant the day of `ms` began in the zone. */
export function startOfDay(ms: number, zone: string): number {
  return dayStart(wallClock(ms, zone).slice(0, 10), zone);
}

/** Whole Baghdad hours (0-23, as the buyers' busiest hours are counted) on the zone's clock at `now`, in order. */
export function hoursInZone(hours: number[], zone: string, now: number): number[] {
  if (zone === DEFAULT_ZONE) return hours;
  const shift = (zoneOffsetMs(zone, now) - zoneOffsetMs(DEFAULT_ZONE, now)) / 3_600_000;
  return [...new Set(hours.map((h) => (Math.floor(h + shift) + 24) % 24))].sort((a, b) => a - b);
}

/** The zones offered in Settings, with their offset now; the workspace's own zone is always among them. */
export function zoneOptions(current: string, now = Date.now()): { zone: string; label: string }[] {
  const names = new Set([...Intl.supportedValuesOf("timeZone"), DEFAULT_ZONE, current]);
  return [...names].sort().map((zone) => ({ zone, label: `${zone.replace(/_/g, " ")} (UTC${offsetText(now, zone)})` }));
}

/** The city a zone is named after: "America/New_York" is "New York". */
export function zoneCity(zone: string): string {
  return (zone.split("/").pop() ?? zone).replace(/_/g, " ");
}

/** A text for the model that names Baghdad time, for a workspace on another clock: "Baghdad time" becomes "Europe/Berlin time". */
export function clockWords(text: string, zone: string): string {
  return zone === DEFAULT_ZONE ? text : text.replace(/Baghdad( wall-clock)? time/g, (_all, wall = "") => `${zone}${wall} time`);
}

/** A screen text that names Iraq's clock, for a workspace on another one: "When (Baghdad time)" reads "When (Berlin time)". On Baghdad time it is returned as it is. */
export function inZone(text: string, zone: string, t: { time: { iraq: string[]; cityTime: (city: string) => string } }): string {
  if (zone === DEFAULT_ZONE) return text;
  return t.time.iraq.reduce((s, words) => s.replace(words, () => t.time.cityTime(zoneCity(zone))), text);
}
