import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { BOT_FIX, sideNames } from "@/lib/i18n/bot-fix-words";
import { noteFault, placeWord } from "@/lib/ops/fault-words";
import { tellShop } from "@/lib/push/shop-alert";
import { noticeOn } from "./ai-notice";
import { brokenSides, withBroken, type MetaSide } from "./broken";
import type { JobPayload, OutboxKind } from "./jobs";
import { activePause } from "./pause";
import { accountFor, hideComment, likeComment, privateReply, replyToComment, sendDm, type SendResult, type ShopPlatform, type StoreAccount } from "./meta-client";
import { backoffMs, isUnknownDelivery, MAX_ATTEMPTS, retryable } from "./meta-errors";

const HOUR = 3_600_000;
const CLAIM_MS = 5 * 60_000;
/** A reply still waiting for a working connection after this long is dropped. */
const STALE_MS = 24 * 3_600_000;
/** The kinds of job that answer a buyer. */
const ANSWERS: OutboxKind[] = ["PUBLIC_REPLY", "PRIVATE_REPLY", "DM_ANSWER"];

const CONNECT_ACTION: Partial<Record<ShopPlatform, string>> = { WHATSAPP: "app.whatsapp_connect", TELEGRAM: "app.telegram_connect" };

/** The shop's own people hear that a connection stopped (at most once an hour for a platform, push/shop-alert.ts). */
async function tellStopped(tenantId: string, platform: ShopPlatform): Promise<void> {
  // WhatsApp and Telegram leave no mark on the shop, so every later reply meets the same dead token: told once, and again
  // only when it was connected anew since.
  const connected = CONNECT_ACTION[platform];
  if (connected) {
    try {
      const told = await db.auditLog.findFirst({ where: { tenantId, action: `push.connection_${platform}` }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
      if (told && !(await db.auditLog.findFirst({ where: { tenantId, action: connected, createdAt: { gt: told.createdAt } }, select: { id: true } }))) return;
    } catch {
      // A notice must never change what happens to the reply.
      return;
    }
  }
  await tellShop(tenantId, `connection_${platform}`, (lang) => {
    const names = sideNames(lang, [platform]);
    return { title: BOT_FIX[lang].stoppedTitle(names), body: BOT_FIX[lang].stoppedPush(names), url: "/app/settings" };
  });
}

/**
 * An answer that will never go out, and no other answer to that message went or is still waiting: the buyer got nothing. The
 * message leaves "answered" and goes to the owner's "needs you".
 */
async function handOver(job: { id: string; messageId: string; kind: OutboxKind }): Promise<void> {
  if (!ANSWERS.includes(job.kind)) return;
  try {
    if (await db.outboxJob.count({ where: { messageId: job.messageId, id: { not: job.id }, kind: { in: ANSWERS }, status: { in: ["SENT", "PENDING"] } } })) return;
    const handed = await db.conversationMessage.updateMany({ where: { id: job.messageId, outcome: "AUTO_REPLIED" }, data: { outcome: "FLAGGED", outcomeReason: "needs_you" } });
    if (process.env.TELEGRAM_OWNER_ALERTS === "1" && handed.count) void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.onNeedsYou(job.messageId)).catch(() => {});
  } catch (e) {
    console.error("[outbox] hand over failed:", e instanceof Error ? e.message : "unknown error");
  }
}

async function send(acc: StoreAccount, kind: OutboxKind, p: JobPayload, onPhotoSent?: (rest: string[]) => Promise<unknown>): Promise<SendResult> {
  switch (kind) {
    case "PUBLIC_REPLY":
      return replyToComment(acc, p.commentId!, p.text!);
    case "LIKE":
      return likeComment(acc, p.commentId!);
    case "HIDE":
      return hideComment(acc, p.commentId!);
    case "PRIVATE_REPLY": {
      const r = await privateReply(acc, p.commentId!, p.message!);
      // A rejected Facebook template is resent as plain text; "duplicate"/"window" are final.
      // (Not after a timeout: the template may have been delivered, and the text would be a second message.)
      if (!r.ok && r.failure === "other" && !isUnknownDelivery(r.failure, r.error) && p.fallbackText && !("text" in p.message!)) return privateReply(acc, p.commentId!, { text: p.fallbackText });
      return r;
    }
    case "DM_ANSWER":
    case "DM_FOLLOWUP":
      return sendDm(acc, p.recipientId!, p.message!);
    case "DM_PHOTOS": {
      let last: SendResult = { ok: true, id: null, recipientId: p.recipientId ?? null };
      const urls = p.urls ?? [];
      for (const [i, u] of urls.entries()) {
        last = await sendDm(acc, p.recipientId!, { attachment: { type: "image", payload: { url: u, is_reusable: true } } });
        if (!last.ok) return last;
        // A retry after a later failure starts from the photos the buyer has not had yet.
        await onPhotoSent?.(urls.slice(i + 1));
      }
      return last;
    }
  }
}

/** Send one job and record what happened. The conditional claim makes a second concurrent call a no-op. */
export async function runJob(jobId: string, opts: { immediate?: boolean } = {}): Promise<void> {
  const now = new Date();
  // Claim first: the immediate run and the cron sweep can meet on the same job.
  // The immediate run ignores nextAttemptAt (a new job is held for it) and only ever comes from the
  // processMessage call that created the job; the sweep only takes due jobs.
  const claim = await db.outboxJob.updateMany({
    where: { id: jobId, status: "PENDING", ...(opts.immediate ? {} : { nextAttemptAt: { lte: now } }) },
    data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
  });
  if (claim.count !== 1) return;
  const job = await db.outboxJob.findUnique({
    where: { id: jobId },
    include: {
      store: { select: { id: true, pausedReason: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, tgBotId: true, automationEnabled: true, commentRepliesOff: true, rulesOnly: true, aiNotice: true, tenant: { select: { region: true } } } },
      message: { select: { platform: true, channelType: true, createdAt: true } },
    },
  });
  if (!job) return;
  const payload = job.payload as JobPayload;
  const platform = job.message.platform as ShopPlatform;
  const skip = (why: string) => db.outboxJob.update({ where: { id: job.id }, data: { status: "SKIPPED", lastError: why } });
  // The owner's notice: a reply that will not go out for a fault (never for the window, a buyer who blocked, or a person's own choice).
  const lost = (why: string) => noteFault("outbox", `${job.kind} ${why}`, job.store.tenantId);
  // The buyer gets nothing for this one, and not by the owner's own choice.
  const dropped = async (why: string) => {
    await skip(why);
    await handOver(job);
  };
  // Only the Meta side that was refused goes silent (./broken.ts). Told once, when it stops, not on every waiting reply.
  const stopSide = async () => {
    const side = platform as MetaSide;
    // The older mark did not name its side: now one is known.
    const known = job.store.pausedReason === "token" ? null : job.store.pausedReason;
    const first = !brokenSides(job.store.pausedReason).includes(side);
    await db.store.update({ where: { id: job.storeId }, data: { pausedReason: withBroken(known, side) } });
    if (process.env.TELEGRAM_OWNER_ALERTS === "1") void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.onFault(job.storeId, platform)).catch(() => {});
    return async () => {
      if (!first) return;
      noteFault("connection", `${placeWord(platform)} token`, job.store.tenantId);
      await tellStopped(job.store.tenantId, platform);
    };
  };

  // Retries happen later: the merchant may have switched automation off or taken the thread over.
  if (!job.store.automationEnabled) return void (await skip("store_off"));
  if (job.store.commentRepliesOff && job.message.channelType === "COMMENT") return void (await skip("comments_off"));
  // The nudge of 20 hours later is dropped as well when the merchant answered by hand since it was planned, even if the bot is back.
  const nudge = job.kind === "DM_FOLLOWUP";
  // A reminder planned while the replies were on is not sent once only the owner's rules answer.
  if (nudge && job.store.rulesOnly) return void (await skip("rules_only"));
  const keys = [payload.commentId, payload.recipientId].filter((k): k is string => !!k);
  if (keys.length && (await db.threadPause.count({ where: { tenantId: job.store.tenantId, platform, threadKey: { in: keys }, ...(nudge ? { OR: [...activePause(now).OR, { createdAt: { gt: job.createdAt } }] } : activePause(now)) } }))) {
    return void (await skip("thread_paused"));
  }
  // The nudge is only for a buyer who went quiet: any later message of theirs, or an order, cancels it.
  if (job.kind === "DM_FOLLOWUP" && payload.recipientId) {
    const since = { gt: job.createdAt };
    // Later than the message nudged about, not than the job: a message taken up late (retake.ts) has newer ones already behind it.
    const after = { gt: job.message.createdAt ?? job.createdAt };
    const [wrote, ordered] = await Promise.all([
      db.conversationMessage.count({ where: { storeId: job.storeId, authorId: payload.recipientId, direction: "INBOUND", createdAt: after } }),
      db.order.count({ where: { storeId: job.storeId, buyerKey: payload.recipientId, createdAt: since } }),
    ]);
    if (wrote || ordered) return void (await skip(wrote ? "buyer_wrote" : "ordered"));
    // Where buyers are told an AI answers (./ai-notice.ts), the answer says it: a nudge never arrives in its place when the answer did not go out.
    if (noticeOn(job.store)) {
      const answer = await db.outboxJob.findUnique({ where: { messageId_kind: { messageId: job.messageId, kind: "DM_ANSWER" } }, select: { status: true } });
      if (answer?.status !== "SENT") return void (await skip("answer_not_sent"));
    }
  }
  if (payload.requiresPrivate) {
    const priv = await db.outboxJob.findUnique({ where: { messageId_kind: { messageId: job.messageId, kind: "PRIVATE_REPLY" } }, select: { status: true } });
    if (priv?.status === "PENDING") {
      await db.outboxJob.update({ where: { id: job.id }, data: { nextAttemptAt: new Date(now.getTime() + 2 * 60_000) } });
      return;
    }
    if (priv?.status !== "SENT") return void (await dropped("private_reply_not_sent"));
  }

  const acc = await accountFor(job.store, platform);
  // A broken WhatsApp link must not pause the store's Facebook and Instagram replies.
  if (!acc && platform === "WHATSAPP") return void (await dropped("whatsapp_disconnected"), lost("disconnected"));
  // Same for Telegram: a dead or removed bot never sets store.pausedReason.
  if (!acc && platform === "TELEGRAM") return void (await dropped("telegram_disconnected"), lost("disconnected"));
  // The account was disconnected on purpose (its slot is empty): its waiting replies are dropped,
  // and the store's other platforms keep working.
  if (!acc && ((platform === "META_FACEBOOK" && !job.store.fbPageId) || (platform === "META_INSTAGRAM" && !job.store.igUserId))) {
    return void (await skip("account_disconnected"));
  }
  // A reply held back by a broken connection for a day is no longer a reply to anything current:
  // after a reconnect it would land on a stale comment or chat.
  if (!acc && now.getTime() - job.createdAt.getTime() > STALE_MS) return void (await dropped("expired_waiting_for_token"), lost("expired"));
  if (!acc) {
    const told = await stopSide();
    await db.outboxJob.update({ where: { id: job.id }, data: { nextAttemptAt: new Date(Date.now() + HOUR), lastError: "no usable credential" } });
    return void (await told());
  }

  const r = await send(acc, job.kind, payload, (rest) =>
    db.outboxJob.update({ where: { id: job.id }, data: { payload: { ...payload, urls: rest } as Prisma.InputJsonValue } }),
  );
  if (r.ok) {
    await db.outboxJob.update({ where: { id: job.id }, data: { status: "SENT", sentId: r.id, recipientId: r.recipientId ?? job.recipientId, lastError: null, attempts: { increment: 1 } } });
    return;
  }
  if (process.env.TELEGRAM_OWNER_ALERTS === "1" && r.failure === "token" && platform === "WHATSAPP") void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.onFault(job.storeId, platform)).catch(() => {});
  if (r.failure === "token" && (platform === "WHATSAPP" || platform === "TELEGRAM")) {
    await dropped(`token: ${r.error}`.slice(0, 300));
    lost("token");
    return void (await tellStopped(job.store.tenantId, platform));
  }
  if (r.failure === "token" && now.getTime() - job.createdAt.getTime() > STALE_MS) return void (await dropped(`expired: ${r.error}`.slice(0, 300)), lost("expired"));
  if (r.failure === "token") {
    const told = await stopSide();
    await db.outboxJob.update({ where: { id: job.id }, data: { nextAttemptAt: new Date(Date.now() + HOUR), lastError: r.error } });
    return void (await told());
  }
  // A text over the platform's length limit can never be sent. It is FAILED at once (never retried), with a short code the owner's log
  // can show, and the message goes to the owner's "needs you" list when it was an answer: the buyer got nothing. The owner's words are
  // never cut to fit.
  if (r.failure === "too_long") {
    await db.outboxJob.update({ where: { id: job.id }, data: { status: "FAILED", attempts: { increment: 1 }, lastError: "too_long" } });
    lost("too_long");
    if (job.kind === "PRIVATE_REPLY" || job.kind === "DM_ANSWER") {
      await db.conversationMessage.update({ where: { id: job.messageId }, data: { outcome: "FLAGGED", outcomeReason: "needs_you" } }).catch(() => undefined);
      if (process.env.TELEGRAM_OWNER_ALERTS === "1") void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.onNeedsYou(job.messageId)).catch(() => {});
    } else await handOver(job);
    return;
  }
  // Timed out, aborted or dropped after sending: Meta may already have delivered it, and a resend would reach the buyer twice.
  // Final, never retried; the reason is kept in the log.
  if (isUnknownDelivery(r.failure, r.error)) {
    await db.outboxJob.update({ where: { id: job.id }, data: { status: "SKIPPED", attempts: { increment: 1 }, lastError: `unknown_delivery: ${r.error.replace(/^unknown_delivery:\s*/, "")}`.slice(0, 300) } });
    lost("unknown_delivery");
    return void (await handOver(job));
  }
  if (!retryable(r.failure)) {
    await db.outboxJob.update({ where: { id: job.id }, data: { status: "SKIPPED", attempts: { increment: 1 }, lastError: `${r.failure}: ${r.error}`.slice(0, 300) } });
    // "duplicate": the buyer already has an answer.
    if (r.failure !== "duplicate") await handOver(job);
    return;
  }
  const attempts = job.attempts + 1;
  await db.outboxJob.update({
    where: { id: job.id },
    data: attempts >= MAX_ATTEMPTS
      ? { status: "FAILED", attempts, lastError: r.error }
      : { attempts, nextAttemptAt: new Date(Date.now() + backoffMs(attempts)), lastError: r.error },
  });
  if (attempts >= MAX_ATTEMPTS) {
    lost(r.failure);
    await handOver(job);
  }
}
