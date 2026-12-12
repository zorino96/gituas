import { NextResponse } from "next/server";

import { actorFromSession } from "@/lib/chat/session";
import { voiceToText, type VoiceFail } from "@/lib/chat/transcribe";
import { STT_MAX_BYTES } from "@/lib/voice/stt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STATUS: Record<VoiceFail, number> = { type: 415, size: 413, length: 413, limit: 429, allowance: 429, plan: 403, empty: 200, failed: 502 };

/** The raw audio as the body (Content-Type is its type, X-Audio-Seconds its length). Answers { ok, text } or { ok:false, code }; the audio is not kept. */
export async function POST(req: Request): Promise<Response> {
  const who = await actorFromSession();
  if (!who.ok) return NextResponse.json({ ok: false, code: who.code }, { status: who.code === "signin" ? 401 : 403 });
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > STT_MAX_BYTES) return NextResponse.json({ ok: false, code: "size" }, { status: 413 });
  const audio = Buffer.from(await req.arrayBuffer());
  const secs = Number(req.headers.get("x-audio-seconds"));
  const r = await voiceToText(who.actor, audio, req.headers.get("content-type") ?? "", Number.isFinite(secs) && secs > 0 ? secs : null);
  return NextResponse.json(r, { status: r.ok ? 200 : STATUS[r.code], headers: { "Cache-Control": "no-store" } });
}
