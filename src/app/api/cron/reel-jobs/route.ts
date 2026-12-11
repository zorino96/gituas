import { cronAuthorized } from "@/lib/cron-auth";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { AD_MAX_TRIES, waitingFilter } from "@/lib/advideo/prepare";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The "is something waiting to be rendered?" peek the clock (cloudflare/clock) and the render workflow (.github/workflows/reel.yml)
 * read: `?peek=1` says how many AI video ads wait, claiming nothing. The jobs themselves are handed out by /api/cron/ad-jobs.
 * The address and the `reels` field stay so a clock that has not been redeployed keeps working (`reels` is always 0 now).
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!new URL(req.url).searchParams.get("peek")) return NextResponse.json({ jobs: [] });
  // Before the ad table exists the count is 0.
  const ads = !adVideoEnabled()
    ? 0
    : (await db.adVideo.count({ where: { status: "QUEUED", tries: { lt: AD_MAX_TRIES } } }).catch(() => 0)) +
      (await db.adVideo.count({ where: waitingFilter() }).catch(() => 0));
  return NextResponse.json({ waiting: ads, reels: 0, ads });
}
