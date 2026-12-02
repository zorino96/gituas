import { NextResponse } from "next/server";
import { z } from "zod";

import { actorFromSession } from "@/lib/chat/session";
import { listThreads, markThreadSeen } from "@/lib/chat/store";
import { errorText } from "@/lib/chat/text";
import type { ChatErrorCode, ThreadSummary } from "@/lib/chat/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ListResponse =
  | { ok: true; threads: ThreadSummary[]; /** Something still runs: the list keeps polling only while this is true. */ active: boolean }
  | { ok: false; code: ChatErrorCode; message: string };

/**
 * The person's threads with their status (running, needs approval, finished and unseen), for the sessions list to poll every few
 * seconds while something runs. The person and the workspace come from the session only, and both are in the query.
 */
export async function GET(req: Request): Promise<NextResponse<ListResponse>> {
  const who = await actorFromSession();
  if (!who.ok) return NextResponse.json({ ok: false, code: who.code, message: errorText(who.code, who.lang) });
  const { actor } = who;
  // A tab left open after the person switched workspace in another tab must not show the other workspace's chats.
  const ws = new URL(req.url).searchParams.get("workspaceId");
  if (ws && ws !== actor.tenantId) return NextResponse.json({ ok: false, code: "workspace", message: errorText("workspace", actor.lang) });
  const threads = await listThreads({ tenantId: actor.tenantId, userId: actor.userId }, { limit: 50 });
  return NextResponse.json({ ok: true, threads, active: threads.some((t) => t.status === "RUNNING") }, { headers: { "Cache-Control": "no-store" } });
}

const SeenBody = z.object({ id: z.string().min(1).max(40), workspaceId: z.string().min(1).max(60) });

/** The person has the thread open on screen: it counts as seen. */
export async function POST(req: Request): Promise<NextResponse<{ ok: boolean }>> {
  const who = await actorFromSession();
  if (!who.ok || !req.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ ok: false });
  const parsed = SeenBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success || parsed.data.workspaceId !== who.actor.tenantId) return NextResponse.json({ ok: false });
  return NextResponse.json({ ok: await markThreadSeen(parsed.data.id, { tenantId: who.actor.tenantId, userId: who.actor.userId }) });
}
