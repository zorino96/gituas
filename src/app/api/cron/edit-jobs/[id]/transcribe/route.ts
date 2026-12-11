import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { cronAuthorized } from "@/lib/cron-auth";
import { STT_MAX_BYTES } from "@/lib/voice/stt";
import { readSpeechPiece, translateLines, TRANSLATE_LINES_MAX, TRANSLATE_LINE_CHARS } from "@/lib/videoedit/transcribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LANGS = ["ckb", "ar", "en"] as const;

/**
 * The runner has no speech or text keys. It sends one audio piece of the video being edited (`{kind:"chunk", mime, data: base64}`) and gets the
 * words back, or all the subtitle lines to translate (`{kind:"translate", to, lines}`). Only a job that is running is served, and the reading is
 * counted from that workspace's AI allowance (a month with nothing left answers 402 and the edit goes on without subtitles).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const job = await db.videoEdit.findUnique({ where: { id }, select: { id: true, tenantId: true, userId: true, status: true } });
  if (!job || job.status !== "RUNNING") return NextResponse.json({ error: "not running" }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { kind?: unknown; mime?: unknown; data?: unknown; to?: unknown; lines?: unknown } | null;

  if (body?.kind === "chunk") {
    const data = typeof body.data === "string" ? body.data : "";
    if (!data || data.length > Math.ceil((STT_MAX_BYTES * 4) / 3) + 8) return NextResponse.json({ error: "bad piece" }, { status: 400 });
    const mime = typeof body.mime === "string" ? body.mime : "audio/mp4";
    const r = await readSpeechPiece({ tenantId: job.tenantId, userId: job.userId }, Buffer.from(data, "base64"), mime);
    if (r.counted) await db.videoEdit.update({ where: { id }, data: { aiChunks: { increment: 1 } } }).catch(() => undefined);
    if (r.ok) return NextResponse.json({ text: r.text });
    if (r.code === "allowance" || r.code === "limit") return NextResponse.json({ code: "allowance" }, { status: 402 });
    // Silence, noise or a reader that failed: no words for this piece, not an error of the edit.
    return NextResponse.json({ text: "" });
  }

  if (body?.kind === "translate") {
    const to = LANGS.find((l) => l === body.to);
    const lines = Array.isArray(body.lines) ? body.lines.filter((l): l is string => typeof l === "string").map((l) => l.slice(0, TRANSLATE_LINE_CHARS)) : [];
    if (!to || !lines.length || lines.length > TRANSLATE_LINES_MAX || lines.length !== (body.lines as unknown[]).length) return NextResponse.json({ error: "bad lines" }, { status: 400 });
    const out = await translateLines(job.tenantId, lines, to);
    return out ? NextResponse.json({ lines: out }) : NextResponse.json({ error: "not translated" }, { status: 502 });
  }
  return NextResponse.json({ error: "bad request" }, { status: 400 });
}
