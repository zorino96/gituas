// Long jobs the chat started (an AI video, a scheduled post): the job is linked to its thread (ChatJob), the thread counts as RUNNING
// meanwhile (store.ts listThreads), and when the job ends the clock writes ONE assistant message into the thread and pushes.
// Nothing here touches the render engines, the video billing or the cron's own auth: it only reads the job's status.

import { db } from "@/lib/db";
import { dict, type Dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import { notifyTurn, type NotifyKind } from "@/lib/push/notify";
import { bulkMessage, type BatchSummary } from "@/lib/comments/batch-words";
import { chatLangOf } from "./language";
import { appendMessage, attachmentsOf, loadMessages, nextAttachmentId, runsOfThread } from "./store";
import type { ViewBlock } from "./types";

export type JobKind = "advideo" | "scheduled" | "comments" | "videoedit";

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

/** A scheduled post got another time: the chat that waits for it waits until then. Like linking, it never fails the change itself. */
export async function moveChatJob(i: { tenantId: string; kind: JobKind; jobId: string; dueAt: Date }): Promise<void> {
  try {
    await db.chatJob.updateMany({ where: { tenantId: i.tenantId, kind: i.kind, jobId: i.jobId, doneAt: null }, data: { dueAt: i.dueAt } });
  } catch {
    // the post has its new time all the same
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

/** What a finished video edit adds to its message: the id the video has in the chat, the note the runner left, the reason it failed, the file's address. */
export interface EditExtra {
  attachmentId?: string | null;
  note?: string | null;
  url?: string | null;
}

/** The sentence about an edit that ended: ready (with what was left out and why), or failed (by the reason code the runner gave, never its text). */
function editText(outcome: "ready" | "failed", lang: Lang, x: EditExtra): string {
  const j = dict(lang).chat.jobs;
  if (outcome === "failed") return x.note === "toolong" ? j.editFailedLong : x.note === "nofile" || x.note === "badfile" ? j.editFailedFile : j.editFailed;
  const extra = x.note === "nospeech" ? j.editNoSpeech : x.note === "noallowance" ? j.editNoAllowance : x.note === "notranslation" ? j.editNoTranslation : "";
  return [x.attachmentId ? j.editReady(x.attachmentId) : j.videoReady, extra].filter(Boolean).join(" ");
}

/** What the message about a scheduled post that did not go out is made from: the post itself and what the clock wrote down about it. */
export interface PostExtra {
  input?: unknown;
  lastError?: string | null;
}

type PostReason = keyof Dict["chat"]["jobs"]["postReason"];

/**
 * The known ways a scheduled post fails, by what the publishers, Meta and the scheduled clock write into lastError. First match wins: a post
 * that may be out after all comes first, because the person must look before it is scheduled again.
 */
const POST_REASONS: readonly [PostReason, RegExp][] = [
  // "کاتی تەواو بوو" begins the clock's own note on a post it found cut off in the middle (api/cron/scheduled).
  ["maybe", /may still have gone through|did not answer the publish call|^کاتی تەواو بوو/i],
  ["access", /not connected|token (?:expired|refresh failed)|access token|"code":190\b|session has (?:expired|been invalidated)/i],
  ["shape", /aspect ratio|"code":36003\b|2207009/i],
  ["limit", /quota reached|reached Facebook's limit|2207042|"code":(?:4|17|32|613)\b/i],
  ["busy", /not ready|too late|still processing|did not answer|media id is not available|"code":9007\b|2207027/i],
  ["file", /2207003|2207004|2207005|2207026|2207052|"code":(?:9004|352|36000|36001)\b|could not process the Reel|item \d+ status: ERROR|container status: ERROR/i],
];

/** The plain reasons in lastError ("IG: ... | FB: ...", or one sentence about the whole post), each once. What is not known gives nothing. */
function postReasons(post: PostExtra, targets: string[], lang: Lang): string[] {
  const t = dict(lang);
  const j = t.chat.jobs;
  const nameOf = (x: string) => (t.platform as Record<string, string>)[x] ?? "";
  const out = (post.lastError ?? "").split(/ \| (?=(?:FB|IG|YT|TT): )/).flatMap((part) => {
    const [, target, body] = /^(?:(FB|IG|YT|TT): )?([\s\S]*)$/.exec(part)!;
    const why = POST_REASONS.find(([, known]) => known.test(body))?.[0];
    const where = target ? nameOf(target) : targets.map(nameOf).filter(Boolean).join(" + ");
    return why ? [j.postReason[why](where || j.postPlatform)] : [];
  });
  return [...new Set(out)];
}

/** A scheduled post that did not go out: which one, why when that is known, and what to do. The provider's own words are never shown. */
function postFailedText(post: PostExtra, lang: Lang): string {
  const j = dict(lang).chat.jobs;
  const input = (post.input && typeof post.input === "object" ? post.input : {}) as { caption?: unknown; targets?: unknown; youtube?: { title?: unknown } | null };
  const words = [input.caption, input.youtube?.title].find((x): x is string => typeof x === "string" && !!x.trim()) ?? "";
  const all = [...words.replace(/\s+/g, " ").trim()];
  const start = all.length > 50 ? `${all.slice(0, 50).join("").trim()}…` : all.join("");
  const reasons = postReasons(post, Array.isArray(input.targets) ? input.targets.map(String) : [], lang);
  return [j.postNotOut(start), ...(reasons.length ? reasons : [j.postAgain])].join(" ");
}

/** The message that goes into the thread: a sentence in the person's language and one link. Never a provider's error text. */
export function jobMessage(kind: Exclude<JobKind, "comments">, outcome: "ready" | "failed", lang: Lang, edit: EditExtra = {}, post: PostExtra = {}): { text: string; blocks: ViewBlock[] } {
  const j = dict(lang).chat.jobs;
  // An edited video: the finished file opens from the link and is in the chat as an attachment, ready to post.
  if (kind === "videoedit") return { text: editText(outcome, lang, edit), blocks: outcome === "ready" && edit.url ? [{ kind: "list", items: [{ title: j.openVideo, href: edit.url }] }] : [] };
  const text = kind === "advideo" ? (outcome === "ready" ? j.videoReady : j.videoFailed) : outcome === "ready" ? j.postDone : postFailedText(post, lang);
  // A ready video opens in the Video section; a post, in Publish. A failed video has nothing to open: the retry is a sentence in the chat.
  const link = kind === "advideo" ? (outcome === "ready" ? { title: j.openVideo, href: "/app/video" } : null) : { title: j.openPosts, href: "/app/publish" };
  return { text, blocks: link ? [{ kind: "list", items: [link] }] : [] };
}

/**
 * Makes a finished edit a file of the thread: the run that started it (edit_video, DONE with the job's id) gets the video as its media and the
 * next free attachment id, so attachmentsOf and the screen show it and post_now / post_youtube / post_tiktok accept it. Idempotent: a run that
 * already has its video keeps its id. Returns the id, or null when the run is gone.
 */
export async function attachEditedVideo(i: { tenantId: string; threadId: string; jobId: string; url: string; pathname: string }): Promise<string | null> {
  const run = await db.chatRun.findFirst({
    where: { tenantId: i.tenantId, threadId: i.threadId, tool: "edit_video", status: "DONE", result: { path: ["jobId"], equals: i.jobId } },
    select: { id: true, result: true },
  });
  if (!run) return null;
  const result = (run.result && typeof run.result === "object" && !Array.isArray(run.result) ? run.result : {}) as Record<string, unknown>;
  if (typeof result.attachmentId === "string" && result.media) return result.attachmentId;
  const known = attachmentsOf(await loadMessages(i.threadId), await runsOfThread(i.threadId), i.tenantId);
  const attachmentId = nextAttachmentId(known);
  await db.chatRun.update({ where: { id: run.id }, data: { result: { ...result, media: { url: i.url, pathname: i.pathname, kind: "video", name: "edited-video.mp4" }, attachmentId } } });
  return attachmentId;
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
        const kind: JobKind = job.kind === "scheduled" ? "scheduled" : job.kind === "comments" ? "comments" : job.kind === "videoedit" ? "videoedit" : "advideo";
        // The job is read for the same workspace that started it, never by id alone.
        let summary: BatchSummary | null = null;
        let row: { status: string } | null;
        let post: PostExtra = {};
        let edit: { outUrl: string | null; outPath: string | null; note: string | null } | null = null;
        if (kind === "videoedit") {
          const found = await db.videoEdit.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true, outUrl: true, outPath: true, note: true } });
          edit = found;
          row = found;
        } else if (kind === "comments") {
          const batch = await db.commentBatch.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true, summary: true } });
          summary = (batch?.summary as BatchSummary | null) ?? null;
          row = batch;
        } else if (kind === "advideo") row = await db.adVideo.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true } });
        else {
          const found = await db.scheduledPost.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true, input: true, lastError: true } });
          if (found) post = found;
          row = found;
        }
        let outcome = outcomeOf(kind, row);
        if (outcome === "wait" && (kind === "advideo" || kind === "videoedit") && now - job.createdAt.getTime() > JOB_GIVE_UP_MS) outcome = "close";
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
        // The words are in the language the person writes to this chat in now; the push keeps the screen's, as every push does.
        const screenLang = asLang(job.lang);
        const lang = await chatLangOf({ threadId: thread.id, lang: screenLang });
        // A finished edit becomes an attachment of the thread first (so "post it" works), then the message names it.
        const attachmentId = kind === "videoedit" && outcome === "ready" && edit?.outUrl && edit.outPath ? await attachEditedVideo({ tenantId: job.tenantId, threadId: thread.id, jobId: job.jobId, url: edit.outUrl, pathname: edit.outPath }).catch(() => null) : null;
        const msg = kind === "comments" ? (summary ? bulkMessage(summary, lang) : null) : jobMessage(kind, outcome, lang, { attachmentId, note: edit?.note ?? null, url: edit?.outUrl ?? null }, post);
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
        await deps.notify({ userId: job.userId, tenantId: job.tenantId, lang: screenLang }, { id: thread.id, title: thread.title }, "job");
      } catch {
        // One bad row never stops the others.
      }
    }
  } catch {
    // The table may not exist yet (before the owner runs scripts/apply-area-d-D12.sql): nothing to settle.
  }
  return report;
}
