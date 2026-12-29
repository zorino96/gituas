// The queue of the chat's video edits (edit_video). The web server never runs ffmpeg: a job is a row here, the GitHub runner (adfilm/edit.mjs,
// started by .github/workflows/reel.yml) claims it, edits the owner's files and uploads the result to our storage with a one-file address.
// Free inside the plan (only our own compute); the subtitles' speech reading is counted by transcribe.ts.

import { db } from "@/lib/db";
import { refundAllowance } from "@/lib/ai/render-spend";
import { takeMonthly } from "@/lib/ai/slots";
import { ASSUMPTIONS } from "@/lib/billing/economics";
import type { Lang } from "@/lib/i18n/lang";
import { isOwnPathname } from "@/lib/merchant/caption";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { noteFault } from "@/lib/ops/fault-words";
import { presignPut, publicUrl } from "@/lib/storage";
import { MEDIA_HOST } from "@/lib/storage-host";
import { EDIT_LIMITS, editFailCode, type EditSpec } from "./spec";

/** A job is tried at most this often (a deterministic failure is not tried again). */
export const EDIT_MAX_TRIES = 2;
/** A run that has held a job this long is gone: the job goes back to the queue (or fails on its last try). */
export const EDIT_STALE_MS = 35 * 60_000;
/** The one-file upload address lives this long. */
const UPLOAD_TOKEN_MS = 40 * 60_000;
/** Edits one runner takes per call (one per workspace). */
const PER_CALL = 2;
/** What the speech reading of one piece takes out of the allowance (./transcribe.ts): one fixed price, so a count gives back what was taken. */
export const SPEECH_PIECE_USD = ASSUMPTIONS.asrUsdPerPiece;
/** The reading of a failed edit was billed to us all the same: it is given back at most this often a month in one workspace. */
export const SPEECH_GIVE_BACKS_PER_MONTH = 10;

export const editPathname = (tenantId: string, id: string): string => `merchant/${tenantId}/chat-edit/${id}.mp4`;

/** The logo of the shop's Brand tab as an address the runner may fetch (our own domain), or null. */
export async function brandLogoUrl(tenantId: string): Promise<string | null> {
  const kit = await db.brandKit.findUnique({ where: { tenantId }, select: { logoPath: true } }).catch(() => null);
  return isOwnPathname(kit?.logoPath, tenantId) ? `${SHOP_ORIGIN}/m/${kit!.logoPath}` : null;
}

/** Edits of this workspace that are still waiting or being made. */
export const openEdits = (tenantId: string): Promise<number> => db.videoEdit.count({ where: { tenantId, status: { in: ["QUEUED", "RUNNING"] } } });

export type StartResult = { ok: true; id: string } | { ok: false; busy: true };

export async function startVideoEdit(i: { tenantId: string; userId: string; threadId?: string; lang: Lang; spec: EditSpec }): Promise<StartResult> {
  if ((await openEdits(i.tenantId)) >= EDIT_LIMITS.openPerWorkspace) return { ok: false, busy: true };
  const row = await db.videoEdit.create({ data: { tenantId: i.tenantId, userId: i.userId, threadId: i.threadId ?? null, lang: i.lang, spec: i.spec as object }, select: { id: true } });
  return { ok: true, id: row.id };
}

/** How many edits wait for the runner (queued and untried, or held so long that the run must be gone). The clock reads it. */
export async function waitingEdits(now = Date.now()): Promise<number> {
  const stale = new Date(now - EDIT_STALE_MS);
  const [queued, lost] = await Promise.all([
    db.videoEdit.count({ where: { status: "QUEUED", tries: { lt: EDIT_MAX_TRIES } } }),
    db.videoEdit.count({ where: { status: "RUNNING", claimedAt: { lt: stale } } }),
  ]);
  return queued + lost;
}

/** Jobs a run took long over are given back to the queue (or failed on their last try, with the speech reading given back). */
export async function sweepEdits(now = Date.now()): Promise<void> {
  const stale = await db.videoEdit.findMany({ where: { status: "RUNNING", claimedAt: { lt: new Date(now - EDIT_STALE_MS) } }, take: 20 });
  for (const s of stale) {
    const last = s.tries >= EDIT_MAX_TRIES;
    const chunks = s.aiChunks;
    const moved = await db.videoEdit.updateMany({ where: { id: s.id, status: "RUNNING" }, data: { status: last ? "FAILED" : "QUEUED", claimedAt: null, error: "timeout", note: last ? "failed" : null, aiChunks: 0 } });
    // A second try reads the speech again: what the first one counted is given back.
    if (moved.count === 1 && last) noteFault("video", "edit timeout", s.tenantId);
    if (moved.count === 1) await giveBackSpeech(s.tenantId, chunks, s.createdAt);
  }
}

export interface ClaimedEdit {
  id: string;
  spec: unknown;
  pathname: string;
  uploadUrl: string;
  url: string;
}

/** Hands the runner up to PER_CALL edits, never two of one workspace at once. Only the call that flips a row gets it. */
export async function claimEdits(now = Date.now()): Promise<ClaimedEdit[]> {
  await sweepEdits(now);
  const busy = new Set((await db.videoEdit.findMany({ where: { status: "RUNNING" }, select: { tenantId: true } })).map((r) => r.tenantId));
  const candidates = await db.videoEdit.findMany({ where: { status: "QUEUED", tries: { lt: EDIT_MAX_TRIES } }, orderBy: { createdAt: "asc" }, take: 12 });
  const jobs: ClaimedEdit[] = [];
  for (const c of candidates) {
    if (jobs.length >= PER_CALL) break;
    if (busy.has(c.tenantId)) continue;
    const claim = await db.videoEdit.updateMany({ where: { id: c.id, status: "QUEUED", updatedAt: c.updatedAt }, data: { status: "RUNNING", claimedAt: new Date(now), tries: { increment: 1 } } });
    if (claim.count !== 1) continue;
    busy.add(c.tenantId);
    const pathname = editPathname(c.tenantId, c.id);
    const uploadUrl = await presignPut(pathname, "video/mp4", { expiresSec: UPLOAD_TOKEN_MS / 1000 });
    jobs.push({ id: c.id, spec: c.spec, pathname, uploadUrl, url: publicUrl(pathname) });
  }
  return jobs;
}

/**
 * The speech reading of a failed (or retried) edit is given back to the allowance (the picture and the cuts cost nothing, so there is
 * nothing else to return), SPEECH_GIVE_BACKS_PER_MONTH times a month; after that, or when the count cannot be kept, it stays counted.
 */
export async function giveBackSpeech(tenantId: string, chunks: number, at: Date): Promise<void> {
  if (chunks <= 0) return;
  const kept = await takeMonthly(tenantId, "videoedit_speech_back", SPEECH_GIVE_BACKS_PER_MONTH).catch(() => false);
  if (kept) await refundAllowance(tenantId, chunks * SPEECH_PIECE_USD, at);
}

export type Report = { ok: true } | { ok: false; status: number };

/** The runner's report on one edit: `{url, note?}` when the video is uploaded, `{code}` when it could not be made. */
export async function reportEdit(id: string, body: { url?: unknown; code?: unknown; note?: unknown } | null): Promise<Report> {
  const job = await db.videoEdit.findUnique({ where: { id } });
  if (!job || job.status !== "RUNNING") return { ok: false, status: 409 };
  const pathname = editPathname(job.tenantId, job.id);
  const url = typeof body?.url === "string" ? body.url : "";
  let good = false;
  try {
    const u = new URL(url);
    good = u.protocol === "https:" && u.hostname === MEDIA_HOST && u.pathname === `/${pathname}`;
  } catch {
    good = false;
  }
  if (good) {
    const note = typeof body?.note === "string" && /^[a-z]{3,16}$/.test(body.note) ? body.note : null;
    const done = await db.videoEdit.updateMany({ where: { id, status: "RUNNING" }, data: { status: "DONE", outUrl: url, outPath: pathname, note, error: null } });
    return done.count === 1 ? { ok: true } : { ok: false, status: 409 };
  }
  const code = editFailCode(body?.code);
  // A file that is too long or unreadable fails the same way again: no second try. Anything else is tried once more.
  const last = code !== "failed" || job.tries >= EDIT_MAX_TRIES;
  const chunks = job.aiChunks;
  const moved = await db.videoEdit.updateMany({ where: { id, status: "RUNNING" }, data: { status: last ? "FAILED" : "QUEUED", claimedAt: null, error: code, note: last ? code : null, aiChunks: 0 } });
  // A file that is too long or unreadable is the person's own file, and they are told in the chat.
  if (moved.count === 1 && last && code === "failed") noteFault("video", "edit failed", job.tenantId);
  if (moved.count === 1) await giveBackSpeech(job.tenantId, chunks, job.createdAt);
  return { ok: true };
}
