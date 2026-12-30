// What a WhatsApp buyer wrote while the bot was resting after the merchant's own message (pause.ts). When the rest is over and the
// merchant did not answer, the buyer's last message is answered, if it is a question, an order or a haggle (planDm, `late`): a
// "thanks" that closed the talk stays as it is. WhatsApp only: there an answer typed on the phone is seen and moves the pause on;
// one typed in Messenger or Instagram itself is not, and the bot would answer over it.

import { db } from "@/lib/db";
import { sweepInboxAlerts } from "@/lib/push/inbox-alert";
import { telegramEnabled } from "@/lib/telegram/flag";
import { processMessage } from "./pipeline";
import { retrySubscriptions } from "./resubscribe";
import { retakePaused, retakeUnread } from "./retake";

const HOUR = 3_600_000;

/** Answers the buyer's newest message when it was left because of the pause. `after`: the merchant's last answer. True when one was taken up. */
export async function answerMissed(storeId: string, buyerKey: string, after: Date, now: Date = new Date(), platform: "WHATSAPP" | "TELEGRAM" = "WHATSAPP"): Promise<boolean> {
  const last = await db.conversationMessage.findFirst({
    where: { storeId, platform, channelType: "DM", authorId: buyerKey, createdAt: { gt: after } },
    orderBy: { createdAt: "desc" },
    select: { id: true, direction: true, outcome: true, outcomeReason: true, commentType: true, createdAt: true },
  });
  if (!last || last.direction !== "INBOUND" || last.outcome !== "SKIPPED" || last.outcomeReason !== "thread_paused" || last.commentType !== null) return false;
  // WhatsApp's own window for a free message (Telegram has none, but an answer a day late is as stale there).
  if (now.getTime() - last.createdAt.getTime() > 23 * HOUR) return false;
  // The conditional update makes it once, when two sweeps meet.
  const taken = await db.conversationMessage.updateMany({ where: { id: last.id, outcome: "SKIPPED", outcomeReason: "thread_paused", commentType: null }, data: { outcome: null, outcomeReason: null } });
  if (taken.count !== 1) return false;
  await processMessage(last.id, { late: true });
  return true;
}

/** Every minute (the shop-outbox cron): the chats whose rest ended in the last hour. */
export async function sweepMissed(now: Date = new Date()): Promise<number> {
  const ended = await db.threadPause.findMany({
    where: { platform: "WHATSAPP", until: { lte: now, gt: new Date(now.getTime() - HOUR) } },
    orderBy: { until: "desc" },
    take: 100,
    select: { tenantId: true, threadKey: true, createdAt: true },
  });
  let n = 0;
  for (const p of ended) {
    if (n >= 10) break;
    try {
      const store = await db.store.findFirst({ where: { tenantId: p.tenantId, waPhoneNumberId: { not: null }, automationEnabled: true }, select: { id: true } });
      if (store && (await answerMissed(store.id, p.threadKey, p.createdAt, now))) n++;
    } catch (e) {
      console.error("[missed] chat failed:", e instanceof Error ? e.message : "unknown error");
    }
  }
  // Telegram chats: the same catch-up, only where the Telegram switch is on.
  if (telegramEnabled()) {
    const resting = await db.threadPause.findMany({
      where: { platform: "TELEGRAM", until: { lte: now, gt: new Date(now.getTime() - HOUR) } },
      orderBy: { until: "desc" },
      take: 100,
      select: { tenantId: true, threadKey: true, createdAt: true },
    });
    for (const p of resting) {
      if (n >= 10) break;
      try {
        const store = await db.store.findFirst({ where: { tenantId: p.tenantId, tgBotId: { not: null }, automationEnabled: true }, select: { id: true } });
        if (store && (await answerMissed(store.id, p.threadKey, p.createdAt, now, "TELEGRAM"))) n++;
      } catch (e) {
        console.error("[missed] telegram chat failed:", e instanceof Error ? e.message : "unknown error");
      }
    }
  }
  // The same minute: what waited for a connection or for the AI (retake.ts), then the one push to shops with someone waiting,
  // and the notifications Meta did not switch on (resubscribe.ts).
  const failed = (what: string) => (e: unknown) => console.error(`[missed] ${what} failed:`, e instanceof Error ? e.message : "unknown error");
  await retakeUnread(now).catch(failed("ai retry"));
  await retakePaused(now).catch(failed("paused retake"));
  await sweepInboxAlerts(now).catch(failed("inbox alert"));
  await retrySubscriptions(now).catch(failed("resubscribe"));
  return n;
}
