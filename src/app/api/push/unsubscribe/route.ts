import { NextResponse } from "next/server";

import { actorFromSession } from "@/lib/chat/session";
import { removeSubscription, UnsubscribeBody } from "@/lib/push/subscriptions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Forgets this browser for the signed-in person. */
export async function POST(req: Request): Promise<NextResponse<{ ok: boolean }>> {
  const who = await actorFromSession();
  if (!who.ok) return NextResponse.json({ ok: false }, { status: 401 });
  if (!req.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ ok: false }, { status: 400 });
  const parsed = UnsubscribeBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });
  await removeSubscription({ userId: who.actor.userId }, parsed.data.endpoint);
  return NextResponse.json({ ok: true });
}
