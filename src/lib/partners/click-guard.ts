import { createHash } from "node:crypto";

import { isCrawler } from "@/lib/i18n/bots";

// Keeps the daily click count honest for visitors whose browser sends no cookie back. Nothing here is stored in the database.

/** A real browser sends a Mozilla/ user agent with a rendering engine in it; scripts, tools and link checkers mostly do not. */
const BROWSER_UA = /^Mozilla\/\d[^]*(AppleWebKit|Gecko\/|Trident\/|Presto\/)/;

export function browserLike(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  return ua.length >= 20 && ua.length <= 512 && BROWSER_UA.test(ua) && !isCrawler(ua);
}

// This process remembers a hash of ip + user agent + day + code, so one client counts once a day even without cookies. It lives in
// memory only, holds no readable value, and is capped (the oldest entries leave first).
export const SEEN_MAX = 50_000;
const seen = new Set<string>();

const keyOf = (ip: string, userAgent: string, day: string, code: string): string => createHash("sha256").update(`${ip}|${userAgent}|${day}|${code}`).digest("hex");

/** True the first time this client is seen for this code today, false after. */
export function firstClickToday(ip: string, userAgent: string, day: string, code: string): boolean {
  const key = keyOf(ip, userAgent, day, code);
  if (seen.has(key)) return false;
  seen.add(key);
  while (seen.size > SEEN_MAX) {
    const oldest = seen.values().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
  return true;
}

/** A count that failed to save: let the same client try again. */
export function forgetClick(ip: string, userAgent: string, day: string, code: string): void {
  seen.delete(keyOf(ip, userAgent, day, code));
}

export const seenClicks = (): number => seen.size;

/** Tests only. */
export function resetSeenClicks(): void {
  seen.clear();
}
