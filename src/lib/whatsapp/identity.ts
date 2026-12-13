// WhatsApp thread identity. A buyer is a phone number (wa_id) and/or a business-scoped user id (BSUID); WhatsApp may hide the
// phone when the buyer uses a username. The thread key (ConversationMessage.authorId, ThreadPause.threadKey, Order.buyerKey)
// stays the phone digits whenever we know them, so phone-only threads are untouched, and falls back to the BSUID otherwise.
// The BSUID is also kept in externalThreadId of the buyer's inbound rows, so a later message that carries only the BSUID
// finds its way back to the phone thread. No schema change.

import { db } from "@/lib/db";
import { isBsuid } from "@/lib/whatsapp/ids";

type Who = { phone: string | null; userId: string | null };

/** The thread an incoming message belongs to: its phone when sent, else the key of the thread this BSUID already has, else the BSUID. */
export async function resolveThreadKey(storeId: string, who: Who): Promise<string | null> {
  if (who.phone) {
    // A BSUID thread that now shows its phone joins the phone thread.
    if (who.userId) await rekeyThread(storeId, [who.userId], who.phone);
    return who.phone;
  }
  const userId = who.userId;
  if (!userId) return null;
  const own = await db.conversationMessage.findFirst({ where: { storeId, platform: "WHATSAPP", authorId: userId }, select: { id: true } });
  if (own) return userId;
  const linked = await db.conversationMessage.findFirst({
    where: { storeId, platform: "WHATSAPP", externalThreadId: userId, authorId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { authorId: true },
  });
  return linked?.authorId ?? userId;
}

/** Move a buyer's whole thread (messages, queued/sent bot lines, the bot pause, open orders) from old keys to a new key. */
export async function rekeyThread(storeId: string, fromKeys: string[], toKey: string): Promise<void> {
  const from = [...new Set(fromKeys.filter((k) => k && k !== toKey))];
  if (!from.length) return;
  const moved = await db.conversationMessage.updateMany({ where: { storeId, platform: "WHATSAPP", authorId: { in: from } }, data: { authorId: toKey } });
  if (!moved.count) return;
  await db.outboxJob.updateMany({ where: { storeId, recipientId: { in: from } }, data: { recipientId: toKey } });
  const store = await db.store.findUnique({ where: { id: storeId }, select: { tenantId: true } });
  if (!store) return;
  await db.order.updateMany({ where: { tenantId: store.tenantId, buyerKey: { in: from } }, data: { buyerKey: toKey } });
  const paused = await db.threadPause.findFirst({ where: { tenantId: store.tenantId, platform: "WHATSAPP", threadKey: { in: from } }, orderBy: { until: { sort: "desc", nulls: "first" } }, select: { until: true, createdAt: true } });
  if (paused) {
    await db.threadPause.upsert({
      where: { tenantId_platform_threadKey: { tenantId: store.tenantId, platform: "WHATSAPP", threadKey: toKey } },
      create: { tenantId: store.tenantId, platform: "WHATSAPP", threadKey: toKey, until: paused.until, createdAt: paused.createdAt },
      update: paused.until === null ? { until: null } : {},
    });
    await db.threadPause.deleteMany({ where: { tenantId: store.tenantId, platform: "WHATSAPP", threadKey: { in: from } } });
  }
}

/**
 * The buyer's phone or BSUID changed (system events user_changed_number / user_changed_user_id). Their thread follows them:
 * rows under the old BSUID take the new one, and a new phone number becomes the thread key.
 */
export async function applyIdentityChange(storeId: string, ev: { userId: string; previousUserId: string | null; waId: string | null }): Promise<void> {
  const olds = [ev.previousUserId, ev.userId].filter((x): x is string => !!x);
  const rows = await db.conversationMessage.findMany({
    where: { storeId, platform: "WHATSAPP", authorId: { not: null }, OR: [{ externalThreadId: { in: olds } }, { authorId: { in: olds } }] },
    select: { authorId: true },
    distinct: ["authorId"],
    take: 20,
  });
  const keys = rows.map((r) => r.authorId).filter((k): k is string => !!k);
  if (!keys.length) return;
  // The phone when there is one (new number, or the thread already was a phone thread); else the new BSUID.
  const target = ev.waId ?? keys.find((k) => !isBsuid(k)) ?? ev.userId;
  await rekeyThread(storeId, keys, target);
  if (ev.previousUserId && ev.previousUserId !== ev.userId) {
    await db.conversationMessage.updateMany({ where: { storeId, platform: "WHATSAPP", externalThreadId: ev.previousUserId }, data: { externalThreadId: ev.userId } });
  }
}
