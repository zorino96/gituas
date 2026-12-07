// Long jobs the chat started (an AI video, a scheduled post): the job is linked to its thread (ChatJob), the thread counts as RUNNING
// meanwhile (store.ts listThreads), and when the job ends the clock writes ONE assistant message into the thread and pushes.
// Nothing here touches the render engines, the video billing or the cron's own auth: it only reads the job's status.

import { db } from "@/lib/db";
import { dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import { notifyTurn, type NotifyKind } from "@/lib/push/notify";
import { bulkMessage, type BatchSummary } from "@/lib/comments/batch-words";
import { appendMessage } from "./store";
import type { ViewBlock } from "./types";

export type JobKind = "advideo" | "scheduled" | "comments";

/** A batch of comment replies still unfinished this long after it was queued is given up on (a 200-comment batch takes about ten minutes). */
export const BATCH_GIVE_UP_MS = 12 * 60 * 60_000;
/** A video still unfinished this long after it was started is given up on: the thread stops counting as running and nothing is written. */
export const JOB_GIVE_UP_MS = 3 * 60 * 60_000;
/** A scheduled post makes its thread "running" only from this long before it is due. */
export const SCHEDULE_NEAR_MS = 10 * 60_000;
/** ... and until this long after it was due (a post stuck RUNNING is failed by the scheduled cron after 15 minutes). */
export const SCHEDULE_LATE_MS = 60 * 60_000;
/** Rows settled per clock call. */
const BATCH = 25;

const asLang = (v: unknown): Lang => (v === "ar" || v === "en" ? v : "ckb");

/**
 * Links a job the chat started to its thread. Only the person's own thread of this workspace accepts a link, a second link for the same job
 * changes nothing, and any failure (the table not created yet, a clash) is swallowed: starting the job must never fail because of this.
 */
export async function linkChatJob(i: { tenantId: string; userId: string; threadId: string; kind: JobKind; jobId: string; lang: Lang; dueAt?: Date }): Promise<boolean> {
  try {
    const own = await db.chatThread.count({ where: { id: i.threadId, tenantId: i.tenantId, userId: i.userId } });
    if (own !== 1) return false;
    await db.chatJob.create({ data: { tenantId: i.tenantId, userId: i.userId, threadId: i.threadId, kind: i.kind, jobId: i.jobId, lang: i.lang, ...(i.dueAt ? { dueAt: i.dueAt } : {}) } });
    return true;
  } catch {
    return false;
  }
}

/** What a job's row says now: still going, ended well, ended badly, or gone (closed without a word). */
export type JobOutcome = "wait" | "ready" | "failed" | "close";

export function outcomeOf(kind: JobKind, row: { status: string } | null): JobOutcome {
  if (!row) return "close";
  if (kind === "advideo") {
    if (row.status === "RENDERED" || row.status === "POSTING" || row.status === "POSTED") return "ready";
    return row.status === "FAILED" ? "failed" : "wait";
  }
  if (row.status === "DONE") return "ready";
  if (row.status === "FAILED") return "failed";
  return row.status === "CANCELLED" ? "close" : "wait";
}

/** The message that goes into the thread: a sentence in the person's language and one link. Never a provider's error text. */
export function jobMessage(kind: Exclude<JobKind, "comments">, outcome: "ready" | "failed", lang: Lang): { text: string; blocks: ViewBlock[] } {
  const j = dict(lang).chat.jobs;
  const text = kind === "advideo" ? (outcome === "ready" ? j.videoReady : j.videoFailed) : outcome === "ready" ? j.postDone : j.postFailed;
  // A ready video opens in the Video section; a post, in Publish. A failed video has nothing to open: the retry is a sentence in the chat.
  const link = kind === "advideo" ? (outcome === "ready" ? { title: j.openVideo, href: "/app/video" } : null) : { title: j.openPosts, href: "/app/publish" };
  return { text, blocks: link ? [{ kind: "list", items: [link] }] : [] };
}

export interface SettleDeps {
  now: () => number;
  notify: (who: { userId: string; tenantId: string; lang: Lang }, thread: { id: string; title: string }, kind: NotifyKind) => Promise<unknown>;
}

const realDeps: SettleDeps = { now: Date.now, notify: (w, t, k) => notifyTurn(w, t, k) };

export interface SettleReport {
  checked: number;
  wrote: number;
  closed: number;
}

/**
 * The clock's pass over the open jobs. A job that ended gets ONE assistant message in its thread and one push; the row is claimed with a
 * single conditional update first, so a second call (or a second worker) finds nothing left to do. A job that is gone, cancelled or given up
 * on is closed without a word. Never throws.
 */
export async function settleChatJobs(deps: SettleDeps = realDeps): Promise<SettleReport> {
  const report: SettleReport = { checked: 0, wrote: 0, closed: 0 };
  try {
    const now = deps.now();
    const open = await db.chatJob.findMany({ where: { doneAt: null }, orderBy: { createdAt: "asc" }, take: BATCH });
    for (const job of open) {
      report.checked++;
      try {
        const kind: JobKind = job.kind === "scheduled" ? "scheduled" : job.kind === "comments" ? "comments" : "advideo";
        // The job is read for the same workspace that started it, never by id alone.
        let summary: BatchSummary | null = null;
        let row: { status: string } | null;
        if (kind === "comments") {
          const batch = await db.commentBatch.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true, summary: true } });
          summary = (batch?.summary as BatchSummary | null) ?? null;
          row = batch;
        } else if (kind === "advideo") row = await db.adVideo.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true } });
        else row = await db.scheduledPost.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true } });
        let outcome = outcomeOf(kind, row);
        if (outcome === "wait" && kind === "advideo" && now - job.createdAt.getTime() > JOB_GIVE_UP_MS) outcome = "close";
        if (outcome === "wait" && kind === "comments" && now - job.createdAt.getTime() > BATCH_GIVE_UP_MS) outcome = "close";
        if (outcome === "wait") continue;
        // One caller wins this update; everyone else sees count 0 and goes on.
        const claim = await db.chatJob.updateMany({ where: { id: job.id, doneAt: null }, data: { doneAt: new Date(now) } });
        if (claim.count !== 1) continue;
        if (outcome === "close") {
          report.closed++;
          continue;
        }
        // Only the person's own thread of this workspace receives the message (the thread may have been deleted meanwhile).
        const thread = await db.chatThread.findFirst({ where: { id: job.threadId, tenantId: job.tenantId, userId: job.userId }, select: { id: true, title: true } });
        if (!thread) {
          report.closed++;
          continue;
        }
        const lang = asLang(job.lang);
        const msg = kind === "comments" ? (summary ? bulkMessage(summary, lang) : null) : jobMessage(kind, outcome, lang);
        if (!msg) {
          report.closed++;
          continue;
        }
        try {
          await appendMessage(thread.id, { role: "assistant", content: msg.text, ...(msg.blocks.length ? { meta: { blocks: msg.blocks } } : {}) });
        } catch (e) {
          // The message was not written: give the row back so the next call tries again.
          await db.chatJob.updateMany({ where: { id: job.id }, data: { doneAt: null } }).catch(() => undefined);
          throw e;
        }
        report.wrote++;
        await deps.notify({ userId: job.userId, tenantId: job.tenantId, lang }, { id: thread.id, title: thread.title }, "job");
      } catch {
        // One bad row never stops the others.
      }
    }
  } catch {
    // The table may not exist yet (before the owner runs scripts/apply-area-d-D12.sql): nothing to settle.
  }
  return report;
}
