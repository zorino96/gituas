import { NextResponse } from "next/server";

import { listPendingRuns, type PendingRunItem } from "@/lib/chat/confirm";
import { actorFromSession } from "@/lib/chat/session";
import { errorText } from "@/lib/chat/text";
import type { ChatErrorCode } from "@/lib/chat/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ListResponse = { ok: true; runs: PendingRunItem[] } | { ok: false; code: ChatErrorCode; message: string };

/** The approvals inbox: every card of this person, in this workspace, that still waits for Confirm. Deciding goes through POST /api/chat/runs/[id]. */
export async function GET(req: Request): Promise<NextResponse<ListResponse>> {
  const who = await actorFromSession();
  if (!who.ok) return NextResponse.json({ ok: false, code: who.code, message: errorText(who.code, who.lang) });
  const { actor } = who;
  const ws = new URL(req.url).searchParams.get("workspaceId");
  if (ws && ws !== actor.tenantId) return NextResponse.json({ ok: false, code: "workspace", message: errorText("workspace", actor.lang) });
  const runs = await listPendingRuns({ tenantId: actor.tenantId, userId: actor.userId });
  return NextResponse.json({ ok: true, runs }, { headers: { "Cache-Control": "no-store" } });
}
