// ---------------------------------------------------------------------------
//  TikTok token upkeep — runs in the daily cron
// ---------------------------------------------------------------------------
//
//  TikTok access tokens last 24 hours and are otherwise refreshed only when a
//  post is made. Every day we refresh each token that expires within 6 hours
//  or has already expired. The refresh token lives 365 days and the row does
//  not store its expiry, so a token expired for longer than that is skipped
//  (it needs a reconnect). Batches of 50 (at most 10, within a time budget) keep one run
//  short; the rows that expire soonest go first, and a credential that failed is not tried
//  again in the same run, so it cannot starve the healthy ones behind it.

import { db } from "@/lib/db";
import { refreshTikTokToken } from "./tiktok-token";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WINDOW_HOURS = 6;
const REFRESH_TOKEN_DAYS = 365;
const BATCH = 50;

/** Batches per run, and the time the loop may spend: a few permanently failing credentials never keep the healthy ones from being reached. */
const MAX_BATCHES = 10;
const BUDGET_MS = 40_000;

export async function tiktokUpkeep(now: Date = new Date()): Promise<{ checked: number; refreshed: number; failed: number }> {
  const started = Date.now();
  // A credential that failed keeps its old expiry and would head the next batch again: each id is tried once per run.
  const tried: string[] = [];
  let checked = 0;
  let refreshed = 0;
  let failed = 0;
  for (let batch = 0; batch < MAX_BATCHES && Date.now() - started < BUDGET_MS; batch++) {
    const creds = await db.oAuthCredential.findMany({
      where: {
        provider: "TIKTOK",
        refreshTokenEncrypted: { not: null },
        expiresAt: { gt: new Date(now.getTime() - REFRESH_TOKEN_DAYS * DAY), lt: new Date(now.getTime() + WINDOW_HOURS * HOUR) },
        ...(tried.length ? { id: { notIn: tried } } : {}),
      },
      select: { id: true, tenantId: true, refreshTokenEncrypted: true, scopes: true, expiresAt: true },
      orderBy: { expiresAt: "asc" },
      take: BATCH,
    });
    for (const c of creds) {
      tried.push(c.id);
      let ok = false;
      try {
        ok = !!(await refreshTikTokToken({ id: c.id, refreshTokenEncrypted: c.refreshTokenEncrypted, scopes: c.scopes }));
      } catch {
        ok = false;
      }
      if (ok) refreshed++;
      else failed++;
    }
    checked += creds.length;
    if (creds.length < BATCH) break;
  }
  return { checked, refreshed, failed };
}
