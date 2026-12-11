import { NextResponse } from "next/server";

import { cronAuthorized } from "@/lib/cron-auth";
import { claimEdits, waitingEdits } from "@/lib/videoedit/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The chat's video edit queue (edit_video): hands the runner (adfilm/edit.mjs) up to two waiting edits, one per workspace, each with the
 * one-file address its result may be uploaded to. `?peek=1` only says how many wait, claiming nothing. The runner is ours and behind CRON_SECRET.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (new URL(req.url).searchParams.get("peek")) return NextResponse.json({ waiting: await waitingEdits().catch(() => 0) });
  if (!process.env.R2_SECRET_ACCESS_KEY) return NextResponse.json({ error: "storage not configured" }, { status: 500 });
  try {
    return NextResponse.json({ jobs: await claimEdits() });
  } catch (e) {
    // The table may not exist yet (before the owner runs scripts/apply-video-edit.sql): nothing to hand out.
    console.error("[edit-jobs] claim failed:", e instanceof Error ? e.name : "unknown");
    return NextResponse.json({ jobs: [] });
  }
}
