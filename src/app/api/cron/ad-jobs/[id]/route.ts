import { cronAuthorized } from "@/lib/cron-auth";
import { after, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { isVideoTier, refundVideo } from "@/lib/advideo/limits";
import { AD_MAX_TRIES } from "@/lib/advideo/prepare";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { publishAdVideo } from "@/lib/advideo/publish";
import { isWaitNote } from "@/lib/advideo/wait-note";
import { noteFault } from "@/lib/ops/fault-words";
import { MEDIA_HOST } from "@/lib/storage-host";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The render worker reports one video: `{ url }` once it is uploaded to the path it was given, or
 * `{ error }`. A rendered video is posted right away when it was made to post itself.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { url?: unknown; error?: unknown } | null;
  const job = await db.adVideo.findUnique({ where: { id } });
  if (!job || job.status !== "RENDERING") return NextResponse.json({ error: "not rendering" }, { status: 409 });

  const pathname = `merchant/${job.tenantId}/advideo/${job.id}/ad.mp4`;
  const url = typeof body?.url === "string" ? body.url : "";
  // Only the file this job's token could write: our Blob store, this exact path.
  let ok = false;
  try {
    const u = new URL(url);
    ok = u.protocol === "https:" && u.hostname === MEDIA_HOST && u.pathname === `/${pathname}`;
  } catch {
    ok = false;
  }
  // A story that was to post itself but is held for its owner says why in `error`: the render must not wipe that note.
  const waits = isWaitNote(job.error) ? job.error : null;
  if (!ok) {
    const last = job.tries >= AD_MAX_TRIES;
    const error = !last && waits ? waits : (typeof body?.error === "string" ? body.error : "bad upload").slice(0, 300);
    // Only while the job is still being rendered: the sweeper may have returned or failed it (and given the
    // video back) already, and a second report must not move it again or refund it twice.
    const moved = await db.adVideo.updateMany({ where: { id, status: "RENDERING" }, data: { error, status: last ? "FAILED" : "READY", claimedAt: null } });
    if (moved.count === 1 && last) noteFault("video", "render", job.tenantId);
    if (moved.count === 1 && last && isVideoTier(job.tier)) await refundVideo(job.tenantId, job.tier, job.createdAt, { keepDay: true });
    return NextResponse.json({ ok: false });
  }
  const done = await db.adVideo.updateMany({ where: { id, status: "RENDERING" }, data: { status: "RENDERED", videoUrl: url, videoPath: pathname, error: waits } });
  if (done.count !== 1) return NextResponse.json({ error: "not rendering" }, { status: 409 });
  // The switch is checked again inside publishAdVideo: closed, the video waits as RENDERED.
  if (job.autoPost && adVideoEnabled()) after(() => publishAdVideo(id).then(() => undefined));
  return NextResponse.json({ ok: true });
}
