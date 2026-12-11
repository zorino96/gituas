// "Newest and best" (نوێترین و گونجاوترین): the owner's door to the 14-day OpenRouter model scan. Cron-secret Bearer only (the same
// secret only the owner holds; there is no platform-owner role in the app). The job itself also runs by itself: the daily billing cron
// calls maybeRunNewestBest(), which does nothing until 14 days have passed since the last run.
//
//   GET  /api/cron/newest-best                run when due (the 14-day gate), else say when it is due
//   GET  ?dry=1                               the report only: nothing is stored or changed
//   GET  ?force=1                             run now, ignoring the gate
//   GET  ?status=1                            last run, open proposals, the live overlay
//   POST {"approve":"<proposal id>"}          the owner approves a proposal (it joins the catalog and takes its role)
//   POST {"reject":"<proposal id>"}           the owner declines it
//   POST {"rollback":true}                    clears the overlay in one call: static catalog and default roles again

import { NextResponse } from "next/server";

import { cronAuthorized } from "@/lib/cron-auth";
import { db } from "@/lib/db";
import { getOverlay } from "@/lib/ai/overlay-state";
import { approveProposal, maybeRunNewestBest, rejectProposal, rollbackOverlay, runNewestBest } from "@/lib/ai/newest-best/run";
import { lastRunAt, loadOverlayRow, proposalRows } from "@/lib/ai/newest-best/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The whole run must end inside the function's own limit. */
const GUARD_MS = 50_000;

const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return unauthorized();
  const q = new URL(req.url).searchParams;
  if (q.get("status") === "1") {
    const [last, overlay, proposals, run] = await Promise.all([
      lastRunAt().catch(() => null),
      loadOverlayRow().catch(() => null),
      proposalRows().catch(() => null),
      db.modelOverlay.findFirst({ where: { kind: "run" }, orderBy: { createdAt: "desc" } }).catch(() => null),
    ]);
    return NextResponse.json({ lastRun: last?.toISOString() ?? null, overlay, memory: getOverlay(), open: proposals ? [...proposals.values()].filter((p) => p.status === "open").map((p) => p.proposal) : null, report: run?.data ?? null });
  }
  const dry = q.get("dry") === "1";
  const force = q.get("force") === "1";
  const run = (dry || force ? runNewestBest({ dry, force }) : maybeRunNewestBest()).catch((e) => ({ status: "failed" as const, error: e instanceof Error ? e.message.slice(0, 160) : "failed" }));
  const out = await Promise.race([run, new Promise<{ status: "timeout" }>((r) => setTimeout(() => r({ status: "timeout" }), GUARD_MS))]);
  return NextResponse.json(out ?? { status: "failed" });
}

export async function POST(req: Request) {
  if (!cronAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => null)) as { approve?: unknown; reject?: unknown; rollback?: unknown } | null;
  if (body?.rollback === true) return NextResponse.json({ ok: await rollbackOverlay() });
  if (typeof body?.approve === "string") return NextResponse.json(await approveProposal(body.approve));
  if (typeof body?.reject === "string") return NextResponse.json(await rejectProposal(body.reject));
  return NextResponse.json({ error: "bad request: send {approve:id}, {reject:id} or {rollback:true}" }, { status: 400 });
}
