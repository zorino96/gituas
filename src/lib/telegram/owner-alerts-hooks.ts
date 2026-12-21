// Owner alerts on Telegram (PLAN-3): the entry points the shop's hot paths call. Every call site is ONE line of the form
//   if (process.env.TELEGRAM_OWNER_ALERTS === "1") void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.onX(...)).catch(() => {});
// so with the flag off nothing here is even loaded. Every function wraps its whole body in try/catch and returns void; the first
// database read of each selects the store's owner chat and returns at once when there is none.
import { db } from "@/lib/db";
import { noticeKey, phaseOf, renewName, renewPath, whenWords } from "@/lib/billing/reminders";
import { renewalItemsOf } from "@/lib/billing/reminders-run";
import { sendOwnerAlert, sendOwnerAlertToTenant, pruneOwnerAlertRows } from "./owner-alerts";
import { kindsOf, ownerAlertsEnabled } from "./owner-flag";
import { ownerLangOf } from "./owner-util";

/** Which buyer messages are worth an alert: "needs you" on any channel, "unclear" in chats only (an ad can bring many unclear comments). */
export function worthAlert(reason: string | null | undefined, channelType: string): boolean {
  return reason === "needs_you" || (reason === "unclear" && channelType === "DM");
}

/** A message was left for the owner (pipeline finish, or an answer too long to send). */
export async function onNeedsYou(messageId: string): Promise<void> {
  try {
    if (!ownerAlertsEnabled()) return;
    const m = await db.conversationMessage.findUnique({
      where: { id: messageId },
      select: {
        platform: true, channelType: true, authorId: true, authorName: true, authorHandle: true, content: true, outcomeReason: true, storeId: true,
        store: { select: { tgOwnerChatId: true, tgOwnerAlerts: true } },
      },
    });
    if (!m?.storeId || !m.store?.tgOwnerChatId || !kindsOf(m.store.tgOwnerAlerts).needs_you) return;
    if (!worthAlert(m.outcomeReason, m.channelType)) return;
    await sendOwnerAlert(m.storeId, "needs_you", {
      platform: m.platform,
      channelType: m.channelType,
      buyer: m.authorName ?? m.authorHandle,
      text: m.content,
      reason: m.outcomeReason === "unclear" ? "unclear" : "needs_you",
      // One alert per buyer thread per 10 minutes: five messages in a row are one nudge, not five.
      key: `${m.platform}:${m.channelType}:${m.authorId ?? messageId}`,
    });
  } catch {
    // An alert never breaks the reply path.
  }
}

/** The automatic path opened an order (a manual order is typed by the owner and never alerts). Once per order. */
export async function onNewOrder(orderId: string): Promise<void> {
  try {
    if (!ownerAlertsEnabled()) return;
    const o = await db.order.findUnique({
      where: { id: orderId },
      select: { id: true, storeId: true, productName: true, variantLabel: true, amountMinor: true, deliveryFeeMinor: true, currency: true, source: true, sourceMessageId: true },
    });
    if (!o?.storeId || o.source === "MANUAL") return;
    const store = await db.store.findUnique({ where: { id: o.storeId }, select: { tgOwnerChatId: true, tgOwnerAlerts: true } });
    if (!store?.tgOwnerChatId || !kindsOf(store.tgOwnerAlerts).order) return;
    const msg = o.sourceMessageId ? await db.conversationMessage.findUnique({ where: { id: o.sourceMessageId }, select: { platform: true } }) : null;
    await sendOwnerAlert(o.storeId, "order", {
      platform: msg?.platform ?? null,
      ref: `#${o.id.slice(-6).toUpperCase()}`,
      product: [o.productName, o.variantLabel].filter(Boolean).join(" "),
      amountMinor: o.amountMinor + (o.deliveryFeeMinor ?? 0),
      currency: o.currency,
      key: o.id,
      window: "once",
    });
  } catch {
    // Nothing to do.
  }
}

/** A connected account of this shop stopped working (Messenger, Instagram or WhatsApp token). Once per platform per day. */
export async function onFault(storeId: string, platform: string): Promise<void> {
  try {
    if (!ownerAlertsEnabled()) return;
    await sendOwnerAlert(storeId, "fault", { platform, key: platform, window: "day" });
  } catch {
    // Nothing to do.
  }
}

/** A workspace-level connection (Instagram refresh, YouTube access) failed: the oldest linked shop of the workspace hears it once a day. */
export async function onTenantFault(tenantId: string, platform: string): Promise<void> {
  try {
    if (!ownerAlertsEnabled()) return;
    await sendOwnerAlertToTenant(tenantId, "fault", { platform, key: platform, window: "day" });
  } catch {
    // Nothing to do.
  }
}

/**
 * Plans that are about to end or just ended, for workspaces with a linked owner chat: once per (plan, phase). Reuses what the
 * billing reminders decide (phaseOf, renewalItemsOf, the names and the pay link) and changes nothing there. Independent of e-mail.
 */
export async function runOwnerPlanAlerts(now = new Date()): Promise<number> {
  let sent = 0;
  try {
    if (!ownerAlertsEnabled()) return 0;
    const stores = await db.store.findMany({
      where: { tgOwnerChatId: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { id: true, tenantId: true, tgOwnerAlerts: true },
      take: 500,
    });
    const by = new Map<string, { id: string; alert: boolean }[]>();
    for (const s of stores) by.set(s.tenantId, [...(by.get(s.tenantId) ?? []), { id: s.id, alert: kindsOf(s.tgOwnerAlerts).plan }]);
    for (const [tenantId, linked] of by) {
      try {
        if (!linked.some((s) => s.alert)) continue;
        const items = await renewalItemsOf(tenantId, now);
        if (!items.length) continue;
        const lang = await ownerLangOf(tenantId);
        for (const item of items) {
          const p = phaseOf(item.paidUntil, now);
          if (!p) continue;
          // Only shops with the plan alert on: a shop plan goes to its own shop when that shop is linked, else (and for the workspace plans) to the oldest linked shop.
          const on = linked.filter((s) => s.alert);
          const target = (item.product === "SHOP" ? on.find((s) => s.id === item.refId) : undefined) ?? on[0];
          await sendOwnerAlert(target.id, "plan", {
            phase: p.phase,
            planName: renewName(item, lang),
            when: p.phase === "ENDED" ? null : whenWords(p.days, lang),
            path: renewPath(item, tenantId),
            key: `${noticeKey(item)}.${p.phase}`,
            window: "once",
          });
          sent++;
        }
      } catch {
        // One workspace never stops the others.
      }
    }
  } catch {
    // The daily run never throws.
  }
  return sent;
}

/** The daily cron: plan alerts, then the removal of old dedupe rows. */
export async function runOwnerAlertsDaily(now = new Date()): Promise<void> {
  try {
    if (!ownerAlertsEnabled()) return;
    await runOwnerPlanAlerts(now);
    await pruneOwnerAlertRows(now.getTime());
  } catch {
    // Nothing to do.
  }
}
