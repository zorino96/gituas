// Long jobs the chat started (an AI video, a scheduled post): the job is linked to its thread (ChatJob), the thread counts as RUNNING
// meanwhile (store.ts listThreads), and when the job ends the clock writes ONE assistant message into the thread and pushes.
// Nothing here touches the render engines, the video billing or the cron's own auth: it only reads the job's status.

import { db } from "@/lib/db";
import { dict, type Dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import type { PublishOutcome } from "@/lib/merchant/publish-core";
import { classifyFailure, isShapeRefusal, type FailureKind } from "@/lib/publishers/failure";
import { notifyTurn, type NotifyKind } from "@/lib/push/notify";
import { sendPush } from "@/lib/push/send";
import { bulkMessage, type BatchSummary } from "@/lib/comments/batch-words";
import { ownerUiLang } from "@/lib/workspace/outside";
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

/** What the message about a scheduled post is made from: the post itself and what the clock wrote down about it. */
export interface PostExtra {
  input?: unknown;
  lastError?: string | null;
  /** The PublishOutcome[] of the run; a post that was refused or cut off as a whole has none. */
  result?: unknown;
}

type PostReason = keyof Dict["chat"]["jobs"]["postReason"];
const REASON: Record<FailureKind, PostReason | null> = { maybe_published: "maybe", reconnect: "access", limit: "limit", passes_by_itself: "busy", file: "file", unknown: null };

/** What one platform answered, as the message needs it. */
interface PostPart {
  name: string;
  ok: boolean;
  error: string;
}

const joined = (names: string[]) => [...new Set(names)].filter(Boolean).join(" + ");

/** The platforms of a post with their answers: from the stored result, or from lastError ("IG: ... | FB: ...", or one sentence about the whole post). */
function partsOf(post: PostExtra, targets: string[], t: Dict): PostPart[] {
  const nameOf = (x: string) => (t.platform as Record<string, string>)[x] ?? "";
  if (Array.isArray(post.result) && post.result.length) {
    const all = post.result as PublishOutcome[];
    // The account is named only where the post went to several of one platform.
    return all.map((o) => ({ name: all.filter((x) => x.target === o.target).length > 1 && o.accountName ? `${nameOf(o.target)} (${o.accountName})` : nameOf(o.target), ok: o.ok, error: o.error ?? "" }));
  }
  return (post.lastError ?? "").split(/ \| (?=(?:FB|IG|YT|TT): )/).map((part) => {
    const [, target, body] = /^(?:(FB|IG|YT|TT): )?([\s\S]*)$/.exec(part)!;
    return { name: target ? nameOf(target) : joined(targets.map(nameOf)), ok: false, error: body };
  });
}

/** How a post is named to its owner: the start of its caption, or of a YouTube video's title. */
function postName(input: { caption?: unknown; youtube?: { title?: unknown } | null }): string {
  const words = [input.caption, input.youtube?.title].find((x): x is string => typeof x === "string" && !!x.trim()) ?? "";
  const all = [...words.replace(/\s+/g, " ").trim()];
  return all.length > 50 ? `${all.slice(0, 50).join("").trim()}…` : all.join("");
}

type StoredInput = { caption?: unknown; targets?: unknown; youtube?: { title?: unknown } | null; clock?: { tries?: unknown } | null };
const inputOf = (post: PostExtra): StoredInput => (post.input && typeof post.input === "object" ? post.input : {}) as StoredInput;

/**
 * A scheduled post that has ended: where it is out, where it is not, why when that is known, and what to do. A platform that may have
 * taken it after all is called neither. The provider's own words are never shown.
 */
function postText(post: PostExtra, outcome: "ready" | "failed", lang: Lang): string {
  const t = dict(lang);
  const j = t.chat.jobs;
  const input = inputOf(post);
  const parts = partsOf(post, Array.isArray(input.targets) ? input.targets.map(String) : [], t).map((p) => ({ ...p, kind: classifyFailure(p.error) }));
  const out = parts.filter((p) => p.ok);
  const bad = parts.filter((p) => !p.ok);
  if (outcome === "ready" && (!out.length || !bad.length)) return j.postDone;
  const about = postName(input);
  const lost = bad.filter((p) => p.kind !== "maybe_published");
  const lead = out.length ? [j.postOutOn(about, joined(out.map((p) => p.name))), ...(lost.length ? [j.postNotOutOn(joined(lost.map((p) => p.name)))] : [])] : [lost.length ? j.postNotOut(about) : j.postUnsure(about)];
  const tried = Number(input.clock?.tries ?? 0) > 1 && lost.some((p) => p.kind === "passes_by_itself") ? [j.postTried] : [];
  const reasons = bad.map((p) => {
    const why = isShapeRefusal(p.error) ? "shape" : REASON[p.kind];
    return why ? j.postReason[why](p.name || j.postPlatform) : j.postAgain;
  });
  return [...lead, ...tried, ...new Set(reasons)].join(" ");
}

/** The word before the hour: what would stop the post, and what to do so that it still goes out. */
function postAheadText(input: StoredInput, problems: readonly { target: string; kind: "reconnect" | "account" | "file" }[], lang: Lang): string {
  const t = dict(lang);
  const names = t.platform as Record<string, string>;
  return [t.chat.jobs.postAhead(postName(input)), ...new Set(problems.map((p) => t.chat.jobs.postAheadFix[p.kind](names[p.target] ?? t.chat.jobs.postPlatform)))].join(" ");
}

type PostRow = { id: string; tenantId: string; createdById: string };

/**
 * Says something about a scheduled post to the person who scheduled it: in the chat it was scheduled in (message and push), or, for a post
 * from the Publish screen or an AI app, as a push alone. Never throws; returns whether it was handed over.
 */
async function tellOwner(post: PostRow, say: (lang: Lang) => string, where: { chat: boolean }): Promise<boolean> {
  try {
    const job = await db.chatJob.findFirst({ where: { tenantId: post.tenantId, kind: "scheduled", jobId: post.id }, select: { threadId: true, userId: true, lang: true } });
    if (job && !where.chat) return false;
    const push = (lang: Lang, body: string, url: string) => sendPush(job?.userId ?? post.createdById, { title: dict(lang).chat.jobs.postTitle, body, url, tag: `post-${post.id}` }, { tenantId: post.tenantId });
    const thread = job ? await db.chatThread.findFirst({ where: { id: job.threadId, tenantId: post.tenantId, userId: job.userId }, select: { id: true } }) : null;
    if (thread) {
      const text = say(await chatLangOf({ threadId: thread.id, lang: asLang(job!.lang) }));
      await appendMessage(thread.id, { role: "assistant", content: text });
      await push(asLang(job!.lang), say(asLang(job!.lang)), `/app/assistant/${encodeURIComponent(thread.id)}`);
      return true;
    }
    // No chat of its own: the language of this person's last job in this workspace, else the one the workspace's owner reads.
    const last = job ?? (await db.chatJob.findFirst({ where: { tenantId: post.tenantId, userId: post.createdById }, orderBy: { createdAt: "desc" }, select: { lang: true } }));
    const lang = last ? asLang(last.lang) : await ownerUiLang(post.tenantId);
    return (await push(lang, say(lang), "/app/publish")) > 0;
  } catch {
    return false;
  }
}

/** A post that is due soon and would not go out as it is. The caller makes sure this is asked once for a post. */
export function warnAboutPost(post: PostRow & { input: unknown }, problems: readonly { target: string; kind: "reconnect" | "account" | "file" }[]): Promise<boolean> {
  return tellOwner(post, (lang) => postAheadText(inputOf(post), problems, lang), { chat: true });
}

/** A post that ended badly, or only partly well, and was not scheduled in a chat (settleChatJobs speaks for those): one push. */
export function tellPostEnded(post: PostRow & { status: "DONE" | "FAILED"; input: unknown; lastError: string | null; outcomes?: unknown; tries?: number }): Promise<boolean> {
  const extra: PostExtra = { input: { ...inputOf(post), clock: { tries: post.tries } }, lastError: post.lastError, result: post.outcomes };
  return tellOwner(post, (lang) => postText(extra, post.status === "DONE" ? "ready" : "failed", lang), { chat: false });
}

/** The message that goes into the thread: a sentence in the person's language and one link. Never a provider's error text. */
export function jobMessage(kind: Exclude<JobKind, "comments">, outcome: "ready" | "failed", lang: Lang, edit: EditExtra = {}, post: PostExtra = {}): { text: string; blocks: ViewBlock[] } {
  const j = dict(lang).chat.jobs;
  // An edited video: the finished file opens from the link and is in the chat as an attachment, ready to post.
  if (kind === "videoedit") return { text: editText(outcome, lang, edit), blocks: outcome === "ready" && edit.url ? [{ kind: "list", items: [{ title: j.openVideo, href: edit.url }] }] : [] };
  const text = kind === "advideo" ? (outcome === "ready" ? j.videoReady : j.videoFailed) : postText(post, outcome, lang);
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
    // Jobs without a time of their own first, then posts by their time: posts scheduled for days ahead must not fill the batch and leave the rest unannounced.
    const open = await db.chatJob.findMany({ where: { doneAt: null }, orderBy: [{ dueAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }], take: BATCH });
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
          const found = await db.scheduledPost.findFirst({ where: { id: job.jobId, tenantId: job.tenantId }, select: { status: true, input: true, lastError: true, result: true } });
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
