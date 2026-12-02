import { NextResponse } from "next/server";

import { actorFromSession } from "@/lib/chat/session";
import { publicPushInfo } from "@/lib/push/vapid";
import { saveSubscription, SubscribeBody } from "@/lib/push/subscriptions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether push is on and the public key to subscribe with. Signed-in chat users only; the private key is never here. */
export async function GET(): Promise<NextResponse> {
  const who = await actorFromSession();
  if (!who.ok) return NextResponse.json({ enabled: false, publicKey: "" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json(publicPushInfo(), { headers: { "Cache-Control": "no-store" } });
}

/** Saves this browser's subscription for the signed-in person and workspace. */
export async function POST(req: Request): Promise<NextResponse<{ ok: boolean }>> {
  if (!publicPushInfo().enabled) return NextResponse.json({ ok: false }, { status: 404 });
  const who = await actorFromSession();
  if (!who.ok) return NextResponse.json({ ok: false }, { status: 401 });
  if (!req.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ ok: false }, { status: 400 });
  const parsed = SubscribeBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });
  await saveSubscription({ tenantId: who.actor.tenantId, userId: who.actor.userId }, parsed.data, req.headers.get("user-agent"));
  return NextResponse.json({ ok: true });
}
