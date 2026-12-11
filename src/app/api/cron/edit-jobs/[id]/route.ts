import { NextResponse } from "next/server";

import { cronAuthorized } from "@/lib/cron-auth";
import { reportEdit } from "@/lib/videoedit/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The runner reports one edit: `{url, note?}` once the video is uploaded to the path it was given, or `{code}` (toolong, nofile, badfile,
 * failed) when it could not be made. The chat is told by the clock (src/lib/chat/jobs.ts), in the owner's language.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { url?: unknown; code?: unknown; note?: unknown } | null;
  const r = await reportEdit(id, body);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "not running" }, { status: r.status });
}
