// Time zones for TikTok campaign dates: an ad account's zone, its offset at an instant. Pure, no Node modules: the Boost page (a client
// component) reads it through tiktok-create-view.ts.

/** The time zone the schedule uses when TikTok does not name a usable one (Iraq ad accounts). */
export const DEFAULT_ZONE = "Asia/Baghdad";

/** The name when it is a time zone this runtime knows (IANA, e.g. "Asia/Dubai", "Etc/GMT-3"), else null. */
export function validZone(zone: string | null | undefined): string | null {
  const z = (zone ?? "").trim();
  if (!z) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return z;
  } catch {
    return null;
  }
}

/** How far `zone` is ahead of UTC at the instant `ms`, in ms (daylight saving included). */
export function zoneOffsetMs(zone: string, ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(ms / 1000) * 1000;
}
