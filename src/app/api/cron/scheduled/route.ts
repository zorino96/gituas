import { cronAuthorized } from "@/lib/cron-auth";
import { NextResponse } from "next/server";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { checkAhead } from "@/lib/merchant/precheck";
import { cutOffTurn, postWords, runScheduledPost, turnData, type Turn } from "@/lib/merchant/scheduled-run";
import { tickAdVideos } from "@/lib/advideo/auto";
import { runHalfPaid } from "@/lib/billing/half-paid";
import { finishPendingInstagram } from "@/lib/publishers/instagram-finish";
import { pollStudio } from "@/lib/studio/jobs";
import { moveChatJob, settleChatJobs, tellPostEnded } from "@/lib/chat/jobs";
import { runCommentBatches } from "@/lib/comments/batch";
import { noteFault } from "@/lib/ops/fault-words";
import { telegramEnabled } from "@/lib/telegram/flag";
import { runTelegramTick } from "@/lib/telegram/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH = 5;

/** A post that has been RUNNING this long was abandoned (the function was killed mid-publish). */
const STUCK_AFTER_MS = 15 * 60 * 1000;

/** Writes down what a turn of a post came to: finished, or waiting for its next turn. */
async function write(p: { id: string; tenantId: string; createdById: string; input: unknown }, turn: Turn, claimedAt: Date): Promise<void> {
  const data = turnData(p.input, turn);
  // A very slow run may have been called cut off meanwhile. How it ended is still written down, but it never puts the post back in the queue
  // then: the owner was told to look and may have posted it by hand, or another call has the post now.
  const where: Prisma.ScheduledPostWhereUniqueInput = turn.wait ? { id: p.id, status: "RUNNING", updatedAt: claimedAt } : { id: p.id, status: { notIn: ["PENDING", "CANCELLED"] } };
  const save = () => db.scheduledPost.update({ where, data });
  // Tried twice: an answer that is lost here would turn a post that is out into one that "may be out".
  await save().catch(() => new Promise((r) => setTimeout(r, 1_000)).then(save));
  // A post with answers per platform was told by the publish core: only one that never got that far is new here.
  if (!turn.wait && turn.status === "FAILED" && !turn.outcomes) noteFault("scheduled", "not run", p.tenantId);
  if (turn.wait) await moveChatJob({ tenantId: p.tenantId, kind: "scheduled", jobId: p.id, dueAt: turn.at });
  // A post scheduled in a chat is announced there by settleChatJobs; one from the Publish screen has only this push.
  else if (turn.lastError) await tellPostEnded({ ...p, ...turn });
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
  const videosP = tickAdVideos({ deadline: Date.now() + 52_000 }).catch(() => (noteFault("cron", "ad videos"), {} as Record<string, number>));
  // Instagram videos that were still processing when they were published: finish the ready ones.
  const instagramP = finishPendingInstagram().catch(() => (noteFault("cron", "instagram finishing"), { published: 0, failed: 0, waiting: 0 }));
  // Studio pictures whose Higgsfield webhook did not arrive, and renders that were cut.
  const studioP = pollStudio().catch(() => (noteFault("cron", "studio pictures"), { checked: 0 }));
  // Comment replies the chat or /mcp queued (many comments, one card): sent paced, for as long as this call has; never throws.
  const commentsP = runCommentBatches({ deadline: Date.now() + 50_000 }).catch(() => (noteFault("cron", "comment batches"), { checked: 0, finished: 0, parts: 0 }));

  // Telegram's health check and recurring work: has its own time box, is off without the flag, and its result is not part of the answer.
  const telegramP = telegramEnabled() ? runTelegramTick(new Date()).catch(() => undefined) : Promise.resolve();

  // Payments started and not finished half an hour ago: one e-mail with the same link; has its own time box, is not part of the answer.
  const halfPaidP = runHalfPaid()
    .then((r) => {
      if (r.sent || r.failed) console.log(`[half-paid] sent=${r.sent} failed=${r.failed}`);
    })
    .catch(() => noteFault("cron", "half paid mail"));

  // Posts due within the hour: an account or a file that would stop them is told to the owner while there is time to fix it.
  const aheadP = checkAhead();

  // A run that never finished may already have posted, so what it was sending is failed, never sent again: the owner checks the
  // platform and reschedules by hand, and nothing posts twice. What other platforms had answered before stands.
  const select = { id: true, tenantId: true, createdById: true, input: true, surface: true } as const;
  const stale = { status: "RUNNING", updatedAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) } } as const;
  // Trouble here waits for the next call; it never holds up the posts that are due.
  try {
    for (const p of await db.scheduledPost.findMany({ where: stale, take: BATCH, select })) {
      const turn = cutOffTurn(p.input, Date.now(), (await postWords(p.tenantId)).actions.publish.cutOff);
      const c = await db.scheduledPost.updateMany({ where: { id: p.id, ...stale }, data: turnData(p.input, turn) as Prisma.ScheduledPostUpdateManyMutationInput });
      if (c.count === 1) noteFault("scheduled", "cut off", p.tenantId);
      if (c.count === 1 && !turn.wait) await tellPostEnded({ ...p, ...turn });
    }
  } catch (e) {
    console.error("[scheduled] closing cut-off posts failed:", e instanceof Error ? e.message : "unknown error");
  }

  const due = await db.scheduledPost.findMany({
    where: { status: "PENDING", runAt: { lte: new Date() } },
    orderBy: { runAt: "asc" },
    take: BATCH,
    select: { ...select, runAt: true },
  });

  // Claim each one; a concurrent tick that got there first leaves count 0 and we skip it. The time is part of the claim: a post that another
  // tick has sent meanwhile may be PENDING again (waiting for its next try), and what was read here would send it everywhere once more.
  const claimed: typeof due = [];
  const claimedAt = new Date();
  for (const p of due) {
    // A claim that fails is skipped: the posts claimed before it must still go out.
    const c = await db.scheduledPost.updateMany({ where: { id: p.id, status: "PENDING", runAt: p.runAt }, data: { status: "RUNNING", updatedAt: claimedAt } }).catch(() => ({ count: 0 }));
    if (c.count === 1) claimed.push(p);
  }

  // In parallel: one slow Instagram video must not starve the rest of the minute.
  const ran = await Promise.allSettled(claimed.map(async (p) => write(p, await runScheduledPost(p), claimedAt)));
  ran.forEach((r, i) => {
    if (r.status === "rejected") noteFault("scheduled", "turn threw", claimed[i].tenantId);
  });

  // Jobs the chat started (a video, a scheduled post) that have ended since the last call: one message into their thread and one push each.
  // Last, so the posts above have their final status; it never throws.
  // The batches go first so a batch that just ended is announced in the same call.
  const comments = await commentsP;
  const chatJobs = await settleChatJobs().catch(() => (noteFault("cron", "chat jobs"), { checked: 0, wrote: 0, closed: 0 }));
  const [videos, instagram, studio, ahead] = await Promise.all([videosP, instagramP, studioP, aheadP, telegramP, halfPaidP]);

  return NextResponse.json({ due: due.length, ran: claimed.length, instagram, studio, videos, comments, chatJobs, ahead });
}
