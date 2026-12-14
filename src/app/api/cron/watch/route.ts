import { NextResponse } from "next/server";

import { cronAuthorized } from "@/lib/cron-auth";
import { dailyReport, tickWatch, urgentAlerts } from "@/lib/ops/watch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The watch by hand (`Authorization: Bearer $CRON_SECRET`). The clock does not call it: /api/cron/shop-outbox ticks the watch every
 * minute. `?dry=1` answers with the report and the emergencies as they are now; nothing is sent and nothing is written.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (new URL(req.url).searchParams.get("dry") === "1") {
    const now = Date.now();
    return NextResponse.json({ ...(await dailyReport(now)), urgent: await urgentAlerts(now) });
  }
  return NextResponse.json({ watch: await tickWatch() });
}
