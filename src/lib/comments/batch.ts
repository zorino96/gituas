// Many replies to comments, sent in the background. One card (or one /mcp call) confirms the whole batch; the batch is stored as ONE row
// (CommentBatch) and the per-minute clock (/api/cron/scheduled) sends it paced, about one Meta call every two seconds, with a backoff when
// Meta says "slow down". Every comment keeps its own result, so a batch that is cut off resumes where it stopped and never answers a comment
// twice. When it ends, the chat's job settler (src/lib/chat/jobs.ts, kind "comments") writes ONE message into the thread with the counts and
// the reasons. Nothing here decides WHO is answered or WHAT is said: that was confirmed on the card. A batch is only ever as big as the
// confirmed list, and every call is one that the single-comment tools already make (same publisher functions, same thread pause).

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import type { CommentMiss } from "@/lib/merchant/types";
import { withAccounts } from "@/lib/oauth/account-scope";
import { replyToPageComment, privateReplyToPageComment, fetchPageCommentById } from "@/lib/publishers/facebook-engage";
import { likePageComment } from "@/lib/publishers/facebook-manage";
import { replyToComment, privateReplyToComment, fetchCommentById } from "@/lib/publishers/instagram-engage";
import { PRIVATE_REPLY_MAX_CHARS } from "@/lib/publishers/private-reply";
import { pauseThread } from "@/lib/shop/pause";
import { classifyMetaError, type MetaFailure } from "@/lib/shop/meta-errors";
import { ACTIONS_METRIC, MONTH_BUCKETS, OUTBOUND_METRIC, giveBackSlots, type Taken } from "@/lib/mcp/limits";
import { noteFault } from "@/lib/ops/fault-words";
import { BULK, bulkMessage, type BatchReason, type BatchSummary } from "./batch-words";
import { BATCH_MAX } from "./bulk-args";

export { bulkMessage, type BatchSummary };

export type BatchPlatform = "FB" | "IG";

export { BATCH_MAX };
/** The time between two Meta calls of one batch. */
export const PACE_MS = 2_000;
/** A single Meta call is not waited for longer than this; an answer that never came is reported, never repeated. */
const CALL_MS = 9_000;
/** A call is not started with less than this left of the clock call. */
const MIN_LEFT_MS = CALL_MS + 2_000;
/** The longest the platform is asked whose a comment is, before a reply or a like goes to it. */
const LOOK_MS = 4_000;
/** How long a batch that is being worked on is kept from the next clock call (a clock call that dies frees it after this). */
const LEASE_MS = 90_000;
/** After this many rate limits the rest of the batch is given up on (the backoff has grown to 15 minutes by then). */
const MAX_RATE_HITS = 12;
/** Batches taken per clock call (the time of one call is shared by them). */
const BATCHES_PER_CALL = 3;
const REPLY_MAX: Record<BatchPlatform, number> = { FB: 8_000, IG: 2_200 };

/** What happened to one part of one comment: "sent", or the reason it did not go. */
export type PartResult = "sent" | BatchReason;

export interface BatchItem {
  comment: string;
  /** Who wrote it (for the card and the report only). */
  author?: string;
  publicText?: string;
  privateText?: string;
  /** Facebook only. */
  like?: boolean;
  /** Set as the parts are done. */
  result?: { pub?: PartResult; priv?: PartResult; like?: PartResult };
}

export interface BatchMeter {
  /** The Baghdad day the fences were counted on (a place given back goes to the same day). */
  day: string;
  /** How many places of the day's action fence this batch took itself (the chat's own Confirm took the first one). */
  actions: number;
  /** /mcp: the outbound day fence was used once per part, and the Free month's buckets may have been. */
  mcp?: boolean;
  /** The Free month's key (YYYY-MM) when the reply and message buckets were counted. */
  month?: string;
}


// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers

/** What of an item is still to do, in the order it is done. */
export function partsOf(item: BatchItem): ("pub" | "priv" | "like")[] {
  const r = item.result ?? {};
  const out: ("pub" | "priv" | "like")[] = [];
  if (item.publicText && !r.pub) out.push("pub");
  if (item.privateText && !r.priv) out.push("priv");
  if (item.like && !r.like) out.push("like");
  return out;
}

/** How many sends (public replies + private messages) the batch asks for: the unit the day's fences count. */
export function sendsOf(items: readonly BatchItem[]): { pub: number; priv: number } {
  let pub = 0;
  let priv = 0;
  for (const i of items) {
    if (i.publicText) pub++;
    if (i.privateText) priv++;
  }
  return { pub, priv };
}

export function summarise(items: readonly BatchItem[]): BatchSummary {
  const s: BatchSummary = { total: items.length, answered: 0, publicSent: 0, privateSent: 0, liked: 0, problems: {} };
  for (const i of items) {
    const r = i.result ?? {};
    let any = false;
    for (const [k, v] of Object.entries(r) as ["pub" | "priv" | "like", PartResult][]) {
      if (v === "sent") {
        any = true;
        if (k === "pub") s.publicSent++;
        else if (k === "priv") s.privateSent++;
        else s.liked++;
      } else if (v) {
        s.problems[v] = (s.problems[v] ?? 0) + 1;
      }
    }
    if (any) s.answered++;
  }
  return s;
}

/** The rate-limit and other classes from the text of a publisher's error ("IG comment reply 400: {...}"). */
export function classifyError(raw: string): MetaFailure {
  const status = Number(/\b(\d{3}):/.exec(raw)?.[1] ?? 0);
  const code = Number(/"code":\s*(\d+)/.exec(raw)?.[1]) || undefined;
  const sub = Number(/"error_subcode":\s*(\d+)/.exec(raw)?.[1]) || undefined;
  const message = /"message":\s*"([^"]*)"/.exec(raw)?.[1] ?? raw;
  return classifyMetaError(status, { error: { code, error_subcode: sub, message } });
}

/** 1, 2, 4 … minutes, capped at 15. */
export const backoffFor = (hits: number): number => Math.min(15 * 60_000, 60_000 * 2 ** Math.max(0, hits - 1));

// ---------------------------------------------------------------------------------------------------------------------
// What a part does (swappable for tests)

export type CallResult = { ok: true } | { ok: false; error: string };

/** Whether a comment may be answered from the batch's account: "other" = it is not on that account. */
export type Look = "send" | "other" | "rate" | "token" | "unknown";

export interface BatchDeps {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** A comment that was answered in the app (the thread is paused) or by the automation: a second public answer would be a duplicate. */
  publicHandled: (tenantId: string, platform: BatchPlatform, comment: string) => Promise<boolean>;
  /** A private message the automation already sent to this comment's author. */
  privateHandled: (tenantId: string, comment: string) => Promise<boolean>;
  sendPublic: (a: { tenantId: string; platform: BatchPlatform; accountId?: string; comment: string; text: string }) => Promise<CallResult>;
  sendPrivate: (a: { tenantId: string; platform: BatchPlatform; accountId?: string; comment: string; text: string }) => Promise<CallResult>;
  like: (a: { tenantId: string; accountId?: string; comment: string }) => Promise<CallResult>;
  look?: (t: Target, comment: string) => Promise<Look>;
}

/** With several accounts, a comment that cannot be proved to be the batch account's own is not answered from it. */
const UNPROVED: Record<CommentMiss, Look> = { gone: "other", slow: "rate", expired: "token", refused: "unknown", failed: "unknown" };

const fail = (e: unknown): CallResult => ({ ok: false, error: e instanceof Error ? e.message : "request failed" });

export const realDeps: BatchDeps = {
  now: Date.now,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  async publicHandled(tenantId, platform, comment) {
    try {
      const [paused, auto] = await Promise.all([
        db.threadPause.count({ where: { tenantId, platform: platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK", threadKey: comment } }),
        db.conversationMessage.count({ where: { store: { tenantId }, channelType: "COMMENT", externalMessageId: comment, outcome: "AUTO_REPLIED" } }),
      ]);
      return paused + auto > 0;
    } catch {
      return false;
    }
  },
  async privateHandled(tenantId, comment) {
    try {
      return (await db.outboxJob.count({ where: { kind: "PRIVATE_REPLY", status: "SENT", message: { externalMessageId: comment, store: { tenantId } } } })) > 0;
    } catch {
      return false;
    }
  },
  async sendPublic({ tenantId, platform, accountId, comment, text }) {
    try {
      const r = await withAccounts(platform === "IG" ? { META_INSTAGRAM: accountId } : { META_FACEBOOK: accountId }, () => (platform === "IG" ? replyToComment(tenantId, comment, text) : replyToPageComment(tenantId, comment, text)));
      if (!r.ok) return { ok: false, error: r.error ?? "failed" };
      // The thread is paused, as when the owner answers by hand: the automation stays out of it.
      await pauseThread(tenantId, platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK", comment, { forGood: true }).catch(() => undefined);
      return { ok: true };
    } catch (e) {
      return fail(e);
    }
  },
  async sendPrivate({ tenantId, platform, accountId, comment, text }) {
    try {
      const r = await withAccounts(platform === "IG" ? { META_INSTAGRAM: accountId } : { META_FACEBOOK: accountId }, () => (platform === "IG" ? privateReplyToComment(tenantId, comment, text) : privateReplyToPageComment(tenantId, comment, { text })));
      if (!r.ok) return { ok: false, error: r.error ?? "failed" };
      await pauseThread(tenantId, platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK", comment, { forGood: true }).catch(() => undefined);
      return { ok: true };
    } catch (e) {
      return fail(e);
    }
  },
  async like({ tenantId, accountId, comment }) {
    try {
      const r = await withAccounts({ META_FACEBOOK: accountId }, () => likePageComment(tenantId, comment));
      return r.ok ? { ok: true } : { ok: false, error: r.error ?? "failed" };
    } catch (e) {
      return fail(e);
    }
  },
  /**
   * With several accounts connected, nothing public goes to a comment that cannot be shown to be on the batch's own account (a Page
   * token can also comment on another Page's content). With one account there is nothing to mix up, and the platform is not asked.
   */
  async look({ tenantId, platform, accountId }, comment) {
    const provider = platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK";
    try {
      const accounts = await db.oAuthCredential.findMany({ where: { tenantId, provider }, select: { providerAccountId: true, providerAccountName: true } });
      if (accounts.length < 2) return "send";
      const name = accounts.find((a) => a.providerAccountId === accountId)?.providerAccountName ?? undefined;
      return await withAccounts({ [provider]: accountId }, async (): Promise<Look> => {
        const r = platform === "FB" ? await fetchPageCommentById(tenantId, comment) : await fetchCommentById(tenantId, comment, name);
        return r.ok ? "send" : UNPROVED[r.miss];
      });
    } catch {
      return "unknown";
    }
  },
};

/** A call that is not waited for longer than CALL_MS: its outcome is then unknown and it is never sent again. */
function bounded<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<"timeout">((r) => (t = setTimeout(() => r("timeout"), ms)))]).finally(() => clearTimeout(t)) as Promise<T | "timeout">;
}

const FAILURE: Record<MetaFailure, PartResult | "rate"> = { token: "token", rate: "rate", window: "window", gone: "gone", duplicate: "duplicate", too_long: "too_long", other: "failed" };

export interface Target {
  tenantId: string;
  platform: BatchPlatform;
  accountId?: string;
}

/** Why a public reply or a like must not go to this comment, or null when it may. A private message is refused by Meta itself. */
async function lookFirst(item: BatchItem, t: Target, deps: BatchDeps): Promise<PartResult | "rate" | null> {
  if (!deps.look) return null;
  const seen = await bounded(deps.look(t, item.comment), LOOK_MS);
  if (seen === "timeout" || seen === "unknown") return "failed";
  if (seen === "other") return "other_account";
  return seen === "rate" || seen === "token" ? seen : null;
}

/** What one part came to: its result, or "rate" (Meta said slow down: the batch waits), or "token" for the whole batch. */
async function runPart(part: "pub" | "priv" | "like", item: BatchItem, t: Target, deps: BatchDeps): Promise<PartResult | "rate"> {
  if (part === "pub") {
    const text = item.publicText ?? "";
    if (Array.from(text).length > REPLY_MAX[t.platform]) return "too_long";
    if (await deps.publicHandled(t.tenantId, t.platform, item.comment)) return "already_replied";
    const no = await lookFirst(item, t, deps);
    if (no) return no;
    const r = await bounded(deps.sendPublic({ ...t, comment: item.comment, text }), CALL_MS);
    if (r === "timeout") return "timeout";
    return r.ok ? "sent" : FAILURE[classifyError(r.error)];
  }
  if (part === "priv") {
    const text = item.privateText ?? "";
    if (Array.from(text).length > PRIVATE_REPLY_MAX_CHARS[t.platform]) return "too_long";
    if (await deps.privateHandled(t.tenantId, item.comment)) return "already_private";
    const r = await bounded(deps.sendPrivate({ ...t, comment: item.comment, text }), CALL_MS);
    if (r === "timeout") return "timeout";
    if (r.ok) return "sent";
    // Meta's own words for "one private message per comment" and "older than 7 days" (the same reading as the single private_reply tool).
    if (/only one|already|one message/i.test(r.error)) return "duplicate";
    if (/7 days|seven days|allowed window|outside of allowed|2018278|2534022/i.test(r.error)) return "window";
    return FAILURE[classifyError(r.error)];
  }
  if (t.platform !== "FB") return "no_like";
  const no = await lookFirst(item, t, deps);
  if (no) return no;
  const r = await bounded(deps.like({ tenantId: t.tenantId, accountId: t.accountId, comment: item.comment }), CALL_MS);
  if (r === "timeout") return "timeout";
  return r.ok ? "sent" : FAILURE[classifyError(r.error)];
}

export interface RunOutcome {
  /** Every part has a result. */
  finished: boolean;
  /** Meta said slow down: how many rate limits this run met (the caller backs off). */
  rate: number;
}

/**
 * Works through the items in order, one Meta call every PACE_MS, until everything has a result, the clock call's time is nearly out, or
 * Meta says slow down. `save` is called after every part (a batch that is cut off resumes from there). Items are changed in place.
 */
export async function runItems(items: BatchItem[], t: Target, o: { deadline: number; deps?: BatchDeps; save?: () => Promise<void>; giveUp?: boolean }): Promise<RunOutcome> {
  const deps = o.deps ?? realDeps;
  let calls = 0;
  let rate = 0;
  outer: for (const item of items) {
    for (const part of partsOf(item)) {
      if (o.giveUp) {
        (item.result ??= {})[part] = "rate_limit";
        continue;
      }
      if (deps.now() + MIN_LEFT_MS + (deps.look ? LOOK_MS : 0) > o.deadline) break outer;
      if (calls > 0) await deps.sleep(PACE_MS);
      const r = await runPart(part, item, t, deps);
      calls++;
      if (r === "rate") {
        rate++;
        break outer;
      }
      (item.result ??= {})[part] = r;
      if (r === "token") {
        // Nothing more can go with this connection: every part still waiting says so, at once.
        for (const rest of items) for (const p of partsOf(rest)) (rest.result ??= {})[p] = "token";
        await o.save?.();
        return { finished: true, rate };
      }
      await o.save?.();
    }
  }
  if (o.giveUp) await o.save?.();
  return { finished: items.every((i) => partsOf(i).length === 0), rate };
}

// ---------------------------------------------------------------------------------------------------------------------
// The queue

export interface EnqueueInput {
  tenantId: string;
  userId: string;
  /** The thread that gets the closing message; null for /mcp. */
  threadId: string | null;
  source: "chat" | "mcp";
  platform: BatchPlatform;
  lang: Lang;
  accountId?: string;
  items: BatchItem[];
  meter: BatchMeter;
}

/** Stores a batch. null when it could not be stored (the table is not there yet, the database did not answer): the caller then sends what fits itself. */
export async function enqueueCommentBatch(i: EnqueueInput): Promise<{ id: string } | null> {
  try {
    const row = await db.commentBatch.create({
      data: {
        tenantId: i.tenantId,
        userId: i.userId,
        threadId: i.threadId,
        source: i.source,
        platform: i.platform,
        lang: i.lang,
        accountId: i.accountId ?? null,
        items: i.items as unknown as Prisma.InputJsonValue,
        total: i.items.length,
        meter: i.meter as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    return row;
  } catch {
    return null;
  }
}

/** Gives back the places of the parts that did not go out: the day's actions, and for /mcp the outbound day fence and the Free month's buckets. */
export async function refundUnsent(tenantId: string, meter: BatchMeter | null, items: readonly BatchItem[]): Promise<void> {
  if (!meter) return;
  let pub = 0;
  let priv = 0;
  let sent = 0;
  for (const it of items) {
    if (it.publicText && it.result?.pub !== "sent") pub++;
    if (it.privateText && it.result?.priv !== "sent") priv++;
    if (it.publicText && it.result?.pub === "sent") sent++;
    if (it.privateText && it.result?.priv === "sent") sent++;
  }
  const back: Taken[] = [];
  // The places held are the batch's own (meter.actions) plus, in the chat, the one the Confirm took; the sends that went out keep theirs
  // (the Confirm's place is always kept). Counting from what was SENT, not from what is unsent, never gives back a place that was not taken
  // (the parts cut off by the day's fence never took one).
  const held = meter.mcp ? meter.actions : meter.actions + 1;
  const keep = meter.mcp ? sent : Math.max(1, sent);
  const actions = Math.max(0, Math.min(meter.actions, held - keep));
  if (actions > 0) back.push({ metric: ACTIONS_METRIC, month: meter.day, amount: actions });
  if (meter.mcp) {
    if (pub + priv > 0) back.push({ metric: OUTBOUND_METRIC, month: meter.day, amount: pub + priv });
    if (meter.month && pub > 0) back.push({ metric: MONTH_BUCKETS.reply.metric, month: meter.month, amount: pub });
    if (meter.month && priv > 0) back.push({ metric: MONTH_BUCKETS.message.metric, month: meter.month, amount: priv });
  }
  if (back.length) await giveBackSlots(tenantId, back);
}

export interface BatchReport {
  checked: number;
  finished: number;
  parts: number;
}

const asItems = (v: unknown): BatchItem[] => (Array.isArray(v) ? (v as BatchItem[]) : []);

/**
 * The clock's pass over the open batches (called every minute). Each batch is claimed with one conditional update (a second call, or a
 * second worker, finds it leased), worked through for as long as this call has, and either finished (status DONE, the summary written, the
 * unsent places given back; the thread's closing message comes from settleChatJobs) or left for the next minute, after a backoff if Meta
 * said slow down. Never throws: the table may not exist yet.
 */
/** The parts that did not go out for a fault (not the window, a comment that is gone or one already answered), one notice per kind. */
function noteBatchFaults(items: readonly BatchItem[], tenantId: string): void {
  const faults = new Map<string, number>();
  for (const item of items) for (const r of Object.values(item.result ?? {})) if (r === "failed" || r === "token" || r === "timeout" || r === "rate_limit") faults.set(r, (faults.get(r) ?? 0) + 1);
  for (const [r, n] of faults) noteFault("comments", r, tenantId, n);
}

export async function runCommentBatches(o: { deadline: number; deps?: BatchDeps }): Promise<BatchReport> {
  const deps = o.deps ?? realDeps;
  const report: BatchReport = { checked: 0, finished: 0, parts: 0 };
  try {
    const due = await db.commentBatch.findMany({
      where: { status: { in: ["PENDING", "RUNNING"] }, nextRunAt: { lte: new Date(deps.now()) } },
      orderBy: { createdAt: "asc" },
      take: BATCHES_PER_CALL,
      select: { id: true },
    });
    for (const d of due) {
      if (deps.now() + MIN_LEFT_MS > o.deadline) break;
      const claim = await db.commentBatch.updateMany({
        where: { id: d.id, status: { in: ["PENDING", "RUNNING"] }, nextRunAt: { lte: new Date(deps.now()) } },
        data: { status: "RUNNING", nextRunAt: new Date(deps.now() + LEASE_MS) },
      });
      if (claim.count !== 1) continue;
      report.checked++;
      try {
        const row = await db.commentBatch.findUnique({ where: { id: d.id } });
        if (!row) continue;
        const items = asItems(row.items);
        const before = items.reduce((n, i) => n + partsOf(i).length, 0);
        const giveUp = row.rateHits >= MAX_RATE_HITS;
        const save = async () => {
          await db.commentBatch.updateMany({ where: { id: row.id, status: "RUNNING" }, data: { items: items as unknown as Prisma.InputJsonValue, nextRunAt: new Date(deps.now() + LEASE_MS) } });
        };
        const out = await runItems(items, { tenantId: row.tenantId, platform: row.platform === "IG" ? "IG" : "FB", accountId: row.accountId ?? undefined }, { deadline: o.deadline, deps, save, giveUp });
        report.parts += before - items.reduce((n, i) => n + partsOf(i).length, 0);
        if (out.finished) {
          const summary = summarise(items);
          await db.commentBatch.updateMany({
            where: { id: row.id },
            data: { items: items as unknown as Prisma.InputJsonValue, status: "DONE", doneAt: new Date(deps.now()), summary: summary as unknown as Prisma.InputJsonValue },
          });
          await refundUnsent(row.tenantId, (row.meter as BatchMeter | null) ?? null, items).catch(() => undefined);
          await db.auditLog
            .create({ data: { tenantId: row.tenantId, actor: row.source === "mcp" ? "AI_CLAUDE" : "USER", action: "app.comment_batch", reasoning: `Replied to ${summary.answered} of ${summary.total} ${row.platform} comments in a batch.`, metadata: { batchId: row.id, source: row.source, ...summary } as unknown as Prisma.InputJsonValue } })
            .catch(() => undefined);
          noteBatchFaults(items, row.tenantId);
          // An AI app is never told how its batch ended: when replies did not go, the owner is (on the devices with notifications on).
          if (row.source === "mcp" && Object.keys(summary.problems).length) {
            const { sendPush } = await import("@/lib/push/send");
            await sendPush(row.userId, { title: "Gituas", body: bulkMessage(summary, row.lang as Lang).text, url: "/app/comments", tag: row.id }, { tenantId: row.tenantId });
          }
          report.finished++;
        } else {
          // Left for the next minute; after a rate limit, for later.
          const hits = row.rateHits + out.rate;
          await db.commentBatch.updateMany({
            where: { id: row.id },
            data: { items: items as unknown as Prisma.InputJsonValue, status: "PENDING", rateHits: hits, nextRunAt: new Date(deps.now() + (out.rate ? backoffFor(hits) : 1_000)) },
          });
        }
      } catch {
        noteFault("comments", "batch threw");
        // One bad batch never stops the others; its lease runs out and it is tried again.
      }
    }
  } catch {
    // The table may not exist yet (before the owner runs scripts/apply-comment-batch.sql): nothing to send.
  }
  return report;
}
