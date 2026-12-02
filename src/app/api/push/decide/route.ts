import { NextResponse } from "next/server";
import { z } from "zod";

import { decideWithToken } from "@/lib/push/decide";
import { realDecideDeps } from "@/lib/push/decide-real";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// An approved card may make a picture: the same limit as the card's own endpoint.
export const maxDuration = 60;

const Body = z.object({ runId: z.string().min(1).max(40), action: z.enum(["confirm", "cancel"]), token: z.string().min(10).max(120) });
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Approve or decline one waiting card from a notification button. No session cookie is needed (the service worker may run with the
 * app closed): the HMAC token is bound to this run, its person, its workspace and the action. JSON only, like every chat write.
 * Replies carry a status word and nothing of the card.
 */
export async function POST(req: Request): Promise<NextResponse> {
  if (!req.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ ok: false, code: "badrequest" }, { status: 400, headers: NO_STORE });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, code: "badrequest" }, { status: 400, headers: NO_STORE });
  let outcome;
  try {
    outcome = await decideWithToken(parsed.data, realDecideDeps);
  } catch (e) {
    console.error("[push] decide failed:", e instanceof Error ? e.name : "unknown");
    return NextResponse.json({ ok: false, code: "unavailable" }, { status: 500, headers: NO_STORE });
  }
  if (!outcome.ok) return NextResponse.json(outcome, { status: outcome.code === "forbidden" ? 403 : 400, headers: NO_STORE });
  return NextResponse.json(outcome, { headers: NO_STORE });
}
