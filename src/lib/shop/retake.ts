// Every minute (the shop-outbox cron, through missed.ts), two kinds of buyer message are taken up again:
//  - what came in while a Meta connection was refused ("store_paused"), once that side is connected again, up to 24 hours back
//    (a voice note of that time is heard then: it could not be read while its side was refused);
//  - what the AI could not be reached for ("ai_wait_N"), a few times, further apart each time (pipeline.ts, waitForAi).
// The row is claimed first, and jobs are unique per (message, kind): nobody gets the same answer twice. A late answer is also
// never put over one the shop wrote in Facebook's or Instagram's own app.

import { db } from "@/lib/db";
import { FB_V } from "@/lib/publishers/facebook";
import { V as IG_V } from "@/lib/publishers/instagram";
import { brokenSides, isTokenMark, markOf } from "./broken";
import { accountFor, type ShopPlatform, type StoreAccount } from "./meta-client";
import { classifyMetaError } from "./meta-errors";
import { processMessage } from "./pipeline";
import { transcribeVoiceNote, voiceSourceOf } from "./voice-note";

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Messenger, Instagram and WhatsApp take a free message for 24 hours. */
const WINDOW_MS = 24 * HOUR;
/** How long after the last try the next one comes, for ai_wait_1, _2 and _3. */
const AI_AFTER_MS = [2 * MINUTE, 10 * MINUTE, 30 * MINUTE];
/** One buyer's chat is answered for at most its newest messages: a day of "hello?" gets no day of replies. */
const PER_CHAT = 3;
const PER_RUN = 10;
const BUDGET_MS = 15_000;

/** A side whose account was disconnected silences nothing any more (the older mark did not name its side: it goes whole). */
export async function healMarks(): Promise<void> {
  const stores = await db.store.findMany({ where: { pausedReason: { startsWith: "token" } }, select: { id: true, pausedReason: true, fbPageId: true, igUserId: true }, take: 200 });
  for (const s of stores) {
    if (!isTokenMark(s.pausedReason)) continue;
    const sides = brokenSides(s.pausedReason);
    const left = sides.filter((p) => (p === "META_FACEBOOK" ? s.fbPageId : s.igUserId));
    if (left.length === sides.length) continue;
    await db.store.updateMany({ where: { id: s.id, pausedReason: s.pausedReason }, data: { pausedReason: s.pausedReason === "token" ? null : markOf(left) } });
  }
}

const SELECT = {
  id: true, platform: true, channelType: true, authorId: true, externalThreadId: true, externalMessageId: true, parentCommentId: true,
  outcomeReason: true, createdAt: true, updatedAt: true, content: true, audioUrl: true,
  store: { select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, tgBotId: true } },
} as const;

interface Row {
  id: string;
  platform: string;
  channelType: string;
  authorId: string | null;
  externalThreadId: string | null;
  externalMessageId: string | null;
  parentCommentId: string | null;
  outcomeReason: string | null;
  content: string | null;
  audioUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  store: { id: string; tenantId: string; fbPageId: string | null; igUserId: string | null; waPhoneNumberId: string | null; tgBotId: string | null } | null;
}

/** Closes the row without an answer, only while it is still as it was read. */
const leave = (row: Row, outcome: "SKIPPED" | "FLAGGED", reason: string) =>
  db.conversationMessage.updateMany({ where: { id: row.id, outcome: "SKIPPED", outcomeReason: row.outcomeReason }, data: { outcome, outcomeReason: reason } });

/**
 * Messenger and Instagram send no copy of what the shop types in their own apps (echoes are dropped), so the chat is read before a
 * late answer. True: the shop wrote there after this message (what we sent ourselves does not count). "token": the access is
 * still refused. Null: it cannot be told.
 */
async function wroteInApp(row: Row, acc: StoreAccount): Promise<boolean | "token" | null> {
  const facebook = acc.platform === "META_FACEBOOK";
  const get = async <T>(path: string, query: Record<string, string>): Promise<T[]> => {
    const res = await fetch(`${facebook ? FB_V : IG_V}/${path}?${new URLSearchParams({ ...query, access_token: acc.token })}`, { signal: AbortSignal.timeout(8_000) });
    const body = (await res.json().catch(() => null)) as { data?: T[] } | null;
    if (!res.ok || !Array.isArray(body?.data)) throw classifyMetaError(res.status, body);
    return body.data;
  };
  try {
    const [thread] = await get<{ id: string }>(`${acc.accountId}/conversations`, { platform: facebook ? "messenger" : "instagram", user_id: row.authorId! });
    if (!thread) return null;
    const messages = await get<{ id: string; from?: { id?: string }; created_time?: string }>(`${encodeURIComponent(thread.id)}/messages`, { fields: "id,from,created_time", limit: "10" });
    const later = messages.filter((m) => m.from?.id && m.from.id !== row.authorId && Date.parse(m.created_time ?? "") > row.createdAt.getTime()).map((m) => m.id);
    if (!later.length) return false;
    const ours = await db.outboxJob.findMany({ where: { storeId: row.store!.id, sentId: { in: later } }, select: { sentId: true } });
    return later.length > ours.length;
  } catch (e) {
    return e === "token" ? "token" : null;
  }
}

/** Not to be taken up: answered meanwhile (by the owner's own hand, or a chat by the answer to a newer message), or not yet tellable. */
async function settled(row: Row): Promise<boolean> {
  const chat = row.channelType !== "COMMENT";
  const keys = (chat ? [row.authorId ?? row.externalThreadId] : [row.externalMessageId, row.parentCommentId]).filter((k): k is string => !!k);
  if (keys.length && (await db.threadPause.count({ where: { tenantId: row.store!.tenantId, platform: row.platform as ShopPlatform, threadKey: { in: keys }, createdAt: { gt: row.createdAt } } }))) {
    await leave(row, "SKIPPED", "thread_paused");
    return true;
  }
  if (chat && row.authorId && (await db.conversationMessage.count({ where: { storeId: row.store!.id, platform: row.platform as ShopPlatform, authorId: row.authorId, direction: "INBOUND", outcome: "AUTO_REPLIED", createdAt: { gt: row.createdAt } } }))) {
    await leave(row, "SKIPPED", "with_next");
    return true;
  }
  // A comment the shop answered in the platform's own app: that reply arrives as a comment of the shop's own under it.
  const self = [row.store!.fbPageId, row.store!.igUserId].filter((x): x is string => !!x);
  if (!chat && keys.length && self.length && (await db.conversationMessage.count({ where: { storeId: row.store!.id, platform: row.platform as ShopPlatform, channelType: "COMMENT", authorId: { in: self }, parentCommentId: { in: keys }, createdAt: { gt: row.createdAt } } }))) {
    await leave(row, "SKIPPED", "thread_paused");
    return true;
  }
  if (chat && row.authorId && (row.platform === "META_FACEBOOK" || row.platform === "META_INSTAGRAM")) {
    const acc = await accountFor(row.store!, row.platform);
    const wrote = acc ? await wroteInApp(row, acc) : "token";
    // No working access: it waits for the reconnect (24 hours at most).
    if (wrote === "token") return true;
    // Not tellable: the owner looks, rather than the buyer being answered twice.
    if (wrote !== false) {
      await leave(row, wrote ? "SKIPPED" : "FLAGGED", wrote ? "thread_paused" : "needs_you");
      return true;
    }
  }
  return false;
}

/** True when the message was processed. `keep`: its reason stays through the claim (the AI's count of tries). */
async function takeUp(row: Row, keep: boolean): Promise<boolean> {
  if (await settled(row)) return false;
  // Before the claim: the row must not wait "unhandled" (outcome null) for as long as the listening takes.
  if (!keep && row.content === "[audio]") {
    const src = voiceSourceOf(row.audioUrl);
    if (src) await transcribeVoiceNote(row.id, row.store!.id, src);
  }
  const taken = await db.conversationMessage.updateMany({
    where: { id: row.id, outcome: "SKIPPED", outcomeReason: row.outcomeReason },
    data: { outcome: null, ...(keep ? {} : { outcomeReason: null }) },
  });
  if (taken.count !== 1) return false;
  await processMessage(row.id);
  return true;
}

/**
 * Whether the bot itself answers, after a reconnect, what came in meanwhile. Off until the platform owner decides
 * (LATE_ANSWERS=1): until then those messages are handed to the shop ("needs you"), and nothing late goes out by itself.
 */
const answersLate = () => process.env.LATE_ANSWERS === "1";

/** One message of the time without a connection: to the shop, unless it was answered already. */
async function handOver(row: Row): Promise<boolean> {
  if (await settled(row)) return false;
  await leave(row, "FLAGGED", "needs_you");
  return true;
}

/** What came in while a connection was refused, oldest first. */
export async function retakePaused(now: Date = new Date(), limit = PER_RUN): Promise<number> {
  await healMarks();
  // Of a marked store, the sides that answer again are taken up (./broken.ts): the other one still waits.
  const on = (pausedReason: object | string | null) => ({ is: { automationEnabled: true, pausedReason } });
  const rows: Row[] = await db.conversationMessage.findMany({
    where: {
      direction: "INBOUND", outcome: "SKIPPED", outcomeReason: "store_paused", createdAt: { gt: new Date(now.getTime() - WINDOW_MS) },
      OR: [
        { store: on(null) },
        { platform: "META_FACEBOOK", store: on("token:META_INSTAGRAM") },
        { platform: "META_INSTAGRAM", store: on("token:META_FACEBOOK") },
        { platform: { in: ["WHATSAPP", "TELEGRAM"] }, store: on({ startsWith: "token" }) },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: SELECT,
  });
  const perChat = new Map<string, number>();
  const due: Row[] = [];
  // Newest first here, so that a chat keeps its newest ones.
  for (const row of rows) {
    if (!row.store) continue;
    if (row.channelType !== "COMMENT") {
      const chat = `${row.store.id}:${row.platform}:${row.authorId ?? row.id}`;
      const n = (perChat.get(chat) ?? 0) + 1;
      perChat.set(chat, n);
      if (n > PER_CHAT) {
        await leave(row, "SKIPPED", "with_next");
        continue;
      }
    }
    due.unshift(row);
  }
  const started = Date.now();
  const live = new Map<string, boolean>();
  let done = 0;
  for (const row of due) {
    if (done >= limit || Date.now() - started > BUDGET_MS) break;
    try {
      // Still no working connection for this platform: it waits (for 24 hours at most).
      const key = `${row.store!.id}:${row.platform}`;
      if (!live.has(key)) live.set(key, !!(await accountFor(row.store!, row.platform as ShopPlatform)));
      if (live.get(key) && (await (answersLate() ? takeUp(row, false) : handOver(row)))) done++;
    } catch (e) {
      console.error("[retake] message failed:", e instanceof Error ? e.message : "unknown error");
    }
  }
  return done;
}

/** What the AI could not be reached for. */
export async function retakeUnread(now: Date = new Date(), limit = PER_RUN): Promise<number> {
  const rows: Row[] = await db.conversationMessage.findMany({
    where: { direction: "INBOUND", outcome: "SKIPPED", outcomeReason: { startsWith: "ai_wait_" }, createdAt: { gt: new Date(now.getTime() - 7 * 24 * HOUR) } },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: SELECT,
  });
  const started = Date.now();
  let done = 0;
  for (const row of rows) {
    if (done >= limit || Date.now() - started > BUDGET_MS) break;
    if (!row.store) continue;
    const tried = Number(row.outcomeReason?.slice("ai_wait_".length)) || 1;
    try {
      // Too late to answer a chat (or a comment a day old): the owner takes it.
      if (now.getTime() - row.createdAt.getTime() > WINDOW_MS) {
        await leave(row, "FLAGGED", "needs_you");
        continue;
      }
      if (now.getTime() - row.updatedAt.getTime() < (AI_AFTER_MS[tried - 1] ?? AI_AFTER_MS[AI_AFTER_MS.length - 1])) continue;
      if (await takeUp(row, true)) done++;
    } catch (e) {
      console.error("[retake] message failed:", e instanceof Error ? e.message : "unknown error");
    }
  }
  return done;
}
