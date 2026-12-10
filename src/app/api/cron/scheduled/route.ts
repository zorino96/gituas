import { cronAuthorized } from "@/lib/cron-auth";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { publishForWorkspace, type PublishInput } from "@/lib/merchant/publish-core";
import { tickAdVideos } from "@/lib/advideo/auto";
import { finishPendingInstagram } from "@/lib/publishers/instagram-finish";
import { pollStudio } from "@/lib/studio/jobs";
import { SCHEDULE_NO_TIKTOK } from "@/lib/merchant/schedule";
import { storyProblem } from "@/lib/merchant/story";
import { ckb } from "@/lib/i18n/ckb";
import { isStaggered } from "@/lib/news/stagger";
import { settleChatJobs } from "@/lib/chat/jobs";
import { runCommentBatches } from "@/lib/comments/batch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH = 5;

/** A post that has been RUNNING this long was abandoned (the function was killed mid-publish). */
const STUCK_AFTER_MS = 15 * 60 * 1000;
const STUCK_ERROR = "کاتی تەواو بوو — پێش دووبارە بڵاوکردنەوە سەیری پلاتفۆرمەکە بکە.";

type Outcome = { status: "DONE" | "FAILED"; result?: Prisma.InputJsonValue; lastError: string | null };

/** FEED unless the row's column or its stored input says STORY (the column wins for a row that has one; old rows have neither). */
function surfaceOfRow(column: unknown, input: PublishInput | undefined): "FEED" | "STORY" {
  return column === "STORY" || input?.surface === "STORY" ? "STORY" : "FEED";
}

async function run(tenantId: string, raw: unknown, surfaceColumn?: string | null): Promise<Outcome> {
  const stored = raw as PublishInput;
  const surface = surfaceOfRow(surfaceColumn, stored);
  // The surface is passed through explicitly, so a Story row is published as a Story whichever of the two holds it.
  const input: PublishInput = surface === "STORY" ? { ...stored, surface } : stored;
  // A Story that cannot go out as one (TikTok / YouTube target, no media) fails here: it must never become a normal post.
  if (surface === "STORY" && Array.isArray(input?.targets)) {
    const problem = storyProblem(input.targets, input.media, input.newsDraftId, ckb.actions.publish);
    if (problem) return { status: "FAILED", lastError: problem };
  }
  if (Array.isArray(input?.targets) && input.targets.includes("TT")) return { status: "FAILED", lastError: SCHEDULE_NO_TIKTOK };
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, kind: true } });
  if (!tenant) return { status: "FAILED", lastError: "tenant not found" };
  // The post was authorised when it was scheduled, so it runs as the owner.
  // A row the autopilot created for the later Pages of a story says so itself; nothing a request sends can.
  const r = await publishForWorkspace({ id: tenant.id, kind: tenant.kind, role: "OWNER" }, input, undefined, { continuation: isStaggered(raw) });
  if (!Array.isArray(r)) return { status: "FAILED", lastError: r.error };
  // An Instagram video still processing is parked and published by finishPendingInstagram: not a failure, kept as a note.
  const failed = r.filter((o) => !o.ok && !o.pending).map((o) => `${o.target}: ${o.error ?? "failed"}`);
  const notes = r.filter((o) => !o.ok && o.pending).map((o) => `${o.target}: ${o.error ?? "processing"}`);
  const lines = [...failed, ...notes];
  return {
    status: r.some((o) => o.ok || o.pending) ? "DONE" : "FAILED",
    result: r as unknown as Prisma.InputJsonValue,
    lastError: lines.length ? lines.join(" | ").slice(0, 1000) : null,
  };
}

/**
 * Publishes scheduled posts that have come due. The GitHub Actions clock calls
 * it every five minutes with `Authorization: Bearer $CRON_SECRET`; without the
 * secret it refuses to run. There is no session here: each post is published
 * for its workspace directly.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // The independent sub-jobs start together so the slowest one sets the time, not the sum; each one's
  // failure is caught on its own and never stops the others or the scheduled posts below.
  // AI video ads: the day's videos, one script and voice, posts of rendered videos (takes most of the minute).
  const videosP = tickAdVideos({ deadline: Date.now() + 52_000 }).catch(() => ({}) as Record<string, number>);
  // Instagram videos that were still processing when they were published: finish the ready ones.
  const instagramP = finishPendingInstagram().catch(() => ({ published: 0, failed: 0, waiting: 0 }));
  // Studio pictures whose Higgsfield webhook did not arrive, and renders that were cut.
  const studioP = pollStudio().catch(() => ({ checked: 0 }));
  // Comment replies the chat or /mcp queued (many comments, one card): sent paced, for as long as this call has; never throws.
  const commentsP = runCommentBatches({ deadline: Date.now() + 50_000 }).catch(() => ({ checked: 0, finished: 0, parts: 0 }));

  // A run that never finished may already have posted, so it is failed, never returned to
  // PENDING: the owner checks the platform and reschedules by hand, and nothing posts twice.
  await db.scheduledPost.updateMany({
    where: { status: "RUNNING", updatedAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) } },
    data: { status: "FAILED", lastError: STUCK_ERROR },
  });

  const due = await db.scheduledPost.findMany({
    where: { status: "PENDING", runAt: { lte: new Date() } },
    orderBy: { runAt: "asc" },
    take: BATCH,
    select: { id: true, tenantId: true, input: true, surface: true },
  });

  // Claim each one; a concurrent tick that got there first leaves count 0 and we skip it.
  const claimed: typeof due = [];
  for (const p of due) {
    const c = await db.scheduledPost.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "RUNNING" } });
    if (c.count === 1) claimed.push(p);
  }

  // In parallel: one slow Instagram video must not starve the rest of the minute.
  await Promise.allSettled(
    claimed.map(async (p) => {
      let o: Outcome;
      try {
        o = await run(p.tenantId, p.input, p.surface);
      } catch (e) {
        o = { status: "FAILED", lastError: (e instanceof Error ? e.message : "unknown error").slice(0, 1000) };
      }
      await db.scheduledPost.update({
        where: { id: p.id },
        data: { status: o.status, lastError: o.lastError, ...(o.result !== undefined ? { result: o.result } : {}) },
      });
    }),
  );

  // Jobs the chat started (a video, a scheduled post) that have ended since the last call: one message into their thread and one push each.
  // Last, so the posts above have their final status; it never throws.
  // The batches go first so a batch that just ended is announced in the same call.
  const comments = await commentsP;
  const chatJobs = await settleChatJobs().catch(() => ({ checked: 0, wrote: 0, closed: 0 }));
  const [videos, instagram, studio] = await Promise.all([videosP, instagramP, studioP]);

  return NextResponse.json({ due: due.length, ran: claimed.length, instagram, studio, videos, comments, chatJobs });
}
