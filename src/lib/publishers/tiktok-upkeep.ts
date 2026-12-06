// ---------------------------------------------------------------------------
//  TikTok token upkeep — runs in the daily cron
// ---------------------------------------------------------------------------
//
//  TikTok access tokens last 24 hours and are otherwise refreshed only when a
//  post is made. Every day we refresh each token that expires within 6 hours
//  or has already expired. The refresh token lives 365 days and the row does
//  not store its expiry, so a token expired for longer than that is skipped
//  (it needs a reconnect). A bounded batch keeps one run short; the rows that
//  expire soonest go first.

import { db } from "@/lib/db";
import { refreshTikTokToken } from "./tiktok-token";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WINDOW_HOURS = 6;
const REFRESH_TOKEN_DAYS = 365;
const BATCH = 50;

export async function tiktokUpkeep(now: Date = new Date()): Promise<{ checked: number; refreshed: number; failed: number }> {
  const creds = await db.oAuthCredential.findMany({
    where: {
      provider: "TIKTOK",
      refreshTokenEncrypted: { not: null },
      expiresAt: { gt: new Date(now.getTime() - REFRESH_TOKEN_DAYS * DAY), lt: new Date(now.getTime() + WINDOW_HOURS * HOUR) },
    },
    select: { id: true, tenantId: true, refreshTokenEncrypted: true, scopes: true, expiresAt: true },
    orderBy: { expiresAt: "asc" },
    take: BATCH,
  });
  let refreshed = 0;
  let failed = 0;
  for (const c of creds) {
    let ok = false;
    try {
      ok = !!(await refreshTikTokToken({ id: c.id, refreshTokenEncrypted: c.refreshTokenEncrypted, scopes: c.scopes }));
    } catch {
      ok = false;
    }
    if (ok) {
      refreshed++;
      continue;
    }
    failed++;
  }
  return { checked: creds.length, refreshed, failed };
}
