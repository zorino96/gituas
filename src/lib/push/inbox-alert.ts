// Every minute (the shop-outbox cron, through shop/missed.ts): one push for the buyers who now wait for the owner and the new
// orders, together. What came within an hour of the last push waits for the next one.

import { db } from "@/lib/db";
import { NEEDS_YOU_REASONS } from "@/lib/chat/needs-you";
import { BOT_FIX } from "@/lib/i18n/bot-fix-words";
import { tellShop } from "./shop-alert";

/** An event held back by the hour's gap is still found after it. */
const BACK_MS = 2 * 3_600_000;

interface Fresh {
  waiting: { buyer: string; at: Date; thread: string }[];
  orders: Date[];
}

export async function sweepInboxAlerts(now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - BACK_MS);
  // This runs every minute: only shops that asked for notices are looked at, and both reads go by an index
  // (ConversationMessage [storeId, createdAt], Order [tenantId, createdAt]).
  const tenantIds = (await db.pushSubscription.findMany({ select: { tenantId: true }, distinct: ["tenantId"] })).map((s) => s.tenantId);
  if (!tenantIds.length) return 0;
  const storeIds = (await db.store.findMany({ where: { tenantId: { in: tenantIds } }, select: { id: true } })).map((s) => s.id);
  const [messages, orders] = await Promise.all([
    db.conversationMessage.findMany({
      where: { storeId: { in: storeIds }, direction: "INBOUND", outcome: "FLAGGED", outcomeReason: { in: [...NEEDS_YOU_REASONS] }, createdAt: { gt: new Date(now.getTime() - 24 * 3_600_000) }, updatedAt: { gt: since } },
      select: { id: true, channelType: true, authorId: true, externalMessageId: true, updatedAt: true, store: { select: { tenantId: true } } },
      take: 500,
    }),
    db.order.findMany({ where: { tenantId: { in: tenantIds }, status: "NEW", source: { not: "MANUAL" }, createdAt: { gt: since } }, select: { tenantId: true, createdAt: true }, take: 500 }),
  ]);
  const by = new Map<string, Fresh>();
  const of = (tenantId: string) => by.get(tenantId) ?? by.set(tenantId, { waiting: [], orders: [] }).get(tenantId)!;
  for (const m of messages) {
    if (!m.store) continue;
    const comment = m.channelType === "COMMENT";
    of(m.store.tenantId).waiting.push({ buyer: m.authorId ?? m.id, at: m.updatedAt, thread: (comment ? m.externalMessageId : m.authorId) ?? m.id });
  }
  for (const o of orders) of(o.tenantId).orders.push(o.createdAt);

  let told = 0;
  for (const [tenantId, fresh] of by) {
    const sent = await tellShop(tenantId, "inbox", async (lang, last) => {
      const after = last ?? since;
      const waiting = fresh.waiting.filter((w) => w.at > after);
      // What the owner already answered by hand waits for nobody.
      const hand = waiting.length
        ? await db.threadPause.findMany({ where: { tenantId, threadKey: { in: waiting.map((w) => w.thread) } }, select: { threadKey: true, createdAt: true } })
        : [];
      const buyers = new Set(waiting.filter((w) => !hand.some((h) => h.threadKey === w.thread && h.createdAt >= w.at)).map((w) => w.buyer)).size;
      const newOrders = fresh.orders.filter((at) => at > after).length;
      if (!buyers && !newOrders) return null;
      const words = BOT_FIX[lang];
      return {
        title: words.inboxTitle,
        body: [newOrders ? words.inboxOrders(newOrders) : null, buyers ? words.inboxWaiting(buyers) : null].filter(Boolean).join(" · "),
        url: newOrders && !buyers ? "/app/orders" : "/app/messages",
      };
    }, now, BACK_MS);
    if (sent) told++;
  }
  return told;
}
