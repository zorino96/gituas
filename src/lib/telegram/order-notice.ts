// Order notices on Telegram: when an order reaches CONFIRMED, SENT or DELIVERED, the Telegram buyer who made it gets one short message
// of fixed words (src/lib/i18n/telegram-notice.ts). WhatsApp needs approved templates (src/lib/orders/notice.ts) and cannot be reused:
// a Telegram bot chat has no template and no 24 hour window, so this has its own switch, Store.tgOrderNotices (null or false = off).
//
//  - Once: the OrderNotice row (orderId, status) is claimed BEFORE sending (template "telegram"); a second change to the same status finds it.
//  - Only the Telegram buyer who made the order (the order's source message is a TELEGRAM message); other platforms are ignored here.
//  - Never to a buyer who blocked the bot or whom the owner blocked, or whose newest message is stop or /stop.
//  - Outside Iraq the message carries the same AI notice line as other bot messages (src/lib/shop/ai-notice.ts).
//  - Never throws; a failure is recorded on the row and the audit log (reason codes only, never the buyer's text or the token).
import { db } from "@/lib/db";
import { telegramNoticeWords, type NoticeStatusKey } from "@/lib/i18n/telegram-notice";
import { isNoticeStatus, orderRef } from "@/lib/orders/notice-rules";
import { AI_NOTICE, noticeOn } from "@/lib/shop/ai-notice";
import { formatMoney, LANGS, type Lang } from "@/lib/shop/money";
import { isStopWord } from "@/lib/whatsapp/webhook";
import { tgTokenFor } from "./account";
import { telegramEnabled, telegramEnabledFor } from "./flag";
import { sendTgOwnerText } from "./send";

export type TgNoticeReason =
  | "off"
  | "not_noticeable"
  | "no_order"
  | "not_telegram"
  | "no_store"
  | "switched_off"
  | "already_sent"
  | "blocked"
  | "opted_out"
  | "no_token"
  | "send_failed";

export type TgNoticeResult = { ok: true } | { ok: false; reason: TgNoticeReason };

/** Not sent on purpose (the buyer opted out or blocked): quiet, not an error to fix. */
const SKIPPED: ReadonlySet<TgNoticeReason> = new Set(["blocked", "opted_out"]);

const isUnique = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

/** Sorani, Arabic or English: the three languages of the notice. The buyer's message language wins, Sorani is the default. */
function noticeLang(messageLang: string | null | undefined): "ckb" | "ar" | "en" {
  const l = (LANGS as readonly string[]).includes(messageLang ?? "") ? (messageLang as Lang) : "ckb";
  return l === "ar" ? "ar" : l === "en" ? "en" : "ckb";
}

/** "/stop" and "stop" both count; the WhatsApp stop words (English, Sorani, Arabic) are the list. */
const stopped = (text: string | null): boolean => isStopWord((text ?? "").trim().replace(/^\/+/, ""));

export async function sendTelegramOrderNotice(args: { tenantId: string; orderId: string; status: string }): Promise<TgNoticeResult> {
  try {
    // Flag off: no database call at all.
    if (!telegramEnabledFor(args.tenantId)) return { ok: false, reason: "off" };
    if (!isNoticeStatus(args.status)) return { ok: false, reason: "not_noticeable" };
    const status: NoticeStatusKey = args.status;

    const order = await db.order.findFirst({
      where: { id: args.orderId, tenantId: args.tenantId },
      select: { id: true, status: true, productName: true, variantLabel: true, amountMinor: true, deliveryFeeMinor: true, currency: true, sourceMessageId: true },
    });
    if (!order) return { ok: false, reason: "no_order" };
    if (!order.sourceMessageId) return { ok: false, reason: "not_telegram" };
    const msg = await db.conversationMessage.findUnique({ where: { id: order.sourceMessageId }, select: { platform: true, storeId: true, authorId: true, language: true } });
    if (!msg || msg.platform !== "TELEGRAM" || !msg.storeId || !msg.authorId) return { ok: false, reason: "not_telegram" };

    const store = await db.store.findFirst({
      where: { id: msg.storeId, tenantId: args.tenantId },
      select: { id: true, tenantId: true, tgBotId: true, tgOrderNotices: true, aiNotice: true, tenant: { select: { region: true } } },
    });
    if (!store || !store.tgBotId) return { ok: false, reason: "no_store" };
    if (store.tgOrderNotices !== true) return { ok: false, reason: "switched_off" };

    // Claim the (order, status) pair before anything is sent: this is what makes it once.
    let rowId: string;
    try {
      rowId = (await db.orderNotice.create({ data: { orderId: order.id, tenantId: args.tenantId, status, result: "SENDING", template: "telegram" }, select: { id: true } })).id;
    } catch (e) {
      if (isUnique(e)) return { ok: false, reason: "already_sent" };
      throw e;
    }

    const outcome = await attempt(store, msg.authorId, msg.language, status, order);
    const result = outcome.ok ? "SENT" : SKIPPED.has(outcome.reason) ? "SKIPPED" : "FAILED";
    const reason = outcome.ok ? null : outcome.reason;
    await db.orderNotice.update({ where: { id: rowId }, data: { result, reason } });
    await db.auditLog.create({
      data: {
        tenantId: args.tenantId,
        actor: "SYSTEM",
        action: "app.order_notice_tg",
        reasoning: outcome.ok ? `Sent the ${status} Telegram notice for an order.` : `The ${status} Telegram notice for an order was not sent (${reason}).`,
        metadata: { orderId: order.id, status, result, ...(reason ? { reason } : {}) },
      },
    });
    return outcome;
  } catch (e) {
    console.error("[order-notice-tg]", args.orderId, e instanceof Error ? e.message : "failed");
    return { ok: false, reason: "send_failed" };
  }
}

async function attempt(
  store: { id: string; tenantId: string; tgBotId: string | null; aiNotice: boolean; tenant: { region: string | null } },
  chatId: string,
  messageLang: string | null,
  status: NoticeStatusKey,
  order: { id: string; productName: string; variantLabel: string; amountMinor: number; deliveryFeeMinor: number | null; currency: string },
): Promise<TgNoticeResult> {
  const contact = await db.telegramContact.findUnique({ where: { storeId_chatId: { storeId: store.id, chatId } }, select: { blockedBot: true, ownerBlocked: true } });
  if (contact?.blockedBot || contact?.ownerBlocked) return { ok: false, reason: "blocked" };
  const latest = await db.conversationMessage.findFirst({
    where: { storeId: store.id, platform: "TELEGRAM", direction: "INBOUND", authorId: chatId },
    orderBy: { createdAt: "desc" },
    select: { content: true },
  });
  if (stopped(latest?.content ?? null)) return { ok: false, reason: "opted_out" };

  const token = await tgTokenFor(store);
  if (!token) return { ok: false, reason: "no_token" };

  const lang = noticeLang(messageLang);
  const total = order.amountMinor + (order.deliveryFeeMinor ?? 0);
  let text = telegramNoticeWords(lang).message(status, {
    ref: orderRef(order.id),
    product: [order.productName, order.variantLabel].filter(Boolean).join(" "),
    total: total > 0 ? formatMoney(total, order.currency, lang) : "",
  });
  // The same line the other platforms' bot messages carry when the workspace is outside Iraq or the owner switched it on.
  if (noticeOn(store)) text = `${AI_NOTICE[lang]}\n\n${text}`;
  const r = await sendTgOwnerText(token, chatId, text);
  return r.ok ? { ok: true } : { ok: false, reason: "send_failed" };
}

/** The status-change hook for the Telegram side: a Telegram order only; never throws, never waits on more than one send. */
export async function noticeTelegramStatusChange(tenantId: string, orderId: string, from: string | null | undefined, to: string): Promise<void> {
  if (!telegramEnabled() || !isNoticeStatus(to) || from === to) return;
  await sendTelegramOrderNotice({ tenantId, orderId, status: to });
}

export type NoticeSwitch = { ok: true; on: boolean } | { ok: false; reason: "off" | "no_store" | "failed" };

/** Whether the switch is on for the workspace's bot store. Never throws. */
export async function telegramOrderNoticeState(tenantId: string): Promise<NoticeSwitch> {
  try {
    if (!telegramEnabledFor(tenantId)) return { ok: false, reason: "off" };
    const store = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { tgOrderNotices: true } });
    if (!store) return { ok: false, reason: "no_store" };
    return { ok: true, on: store.tgOrderNotices === true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** Switch the notices on or off for the workspace's bot store and leave an audit line. The caller checks sign-in and the `configure` right. */
export async function setTelegramOrderNotices(tenantId: string, on: boolean, audit?: { userId?: string | null; actor?: "USER" | "SYSTEM" }): Promise<NoticeSwitch> {
  try {
    if (!telegramEnabledFor(tenantId)) return { ok: false, reason: "off" };
    const store = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true } });
    if (!store) return { ok: false, reason: "no_store" };
    await db.store.update({ where: { id: store.id }, data: { tgOrderNotices: on } });
    await db.auditLog.create({
      data: {
        tenantId,
        actor: audit?.actor ?? "USER",
        action: "app.order_notice_tg_switch",
        reasoning: on ? "Switched Telegram order notices on." : "Switched Telegram order notices off.",
        metadata: { on, ...(audit?.userId ? { userId: audit.userId } : {}) },
        ...(audit?.userId ? { userId: audit.userId } : {}),
      },
    });
    return { ok: true, on };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
