// Owner alerts on Telegram (PLAN-3): the one place that sends an alert to the shop owner's linked chat.
// Never throws, never queues, never retries: an alert is only useful now. Flag off: returns before any database or network call.
//
//   dedupe   one Usage row per (store, kind, key, window); the primary key makes the create atomic across instances
//   cap      60 alerts per store per Baghdad day, then ONE "more is waiting" line, then nothing
//   403      the owner blocked the bot (or the chat is gone): the owner chat is cleared, only if it is still that chat
import { createHash } from "node:crypto";

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { tgTokenFor } from "./account";
import { alertText, moreWaiting, type AlertData } from "./owner-alerts-text";
import { kindsOf, ownerAlertsEnabled, type OwnerAlertKind } from "./owner-flag";
import { baghdadDay, claimOnce, ownerLangOf } from "./owner-util";
import type { KeyboardRows } from "./order-buttons-view";
import { sendTgKeyboard, sendTgMessage } from "./send";

export const DAILY_CAP = 60;
const TEN_MINUTES = 10 * 60_000;

export type AlertWindow = "10m" | "day" | "once";
export type OwnerAlertInput<K extends OwnerAlertKind> = AlertData[K] & {
  /** What makes two alerts "the same" inside the window (an order id, a message id, a platform). Default: the text itself. */
  key?: string;
  /** 10 minutes (default), the Baghdad day, or once for ever. */
  window?: AlertWindow;
  /** Buttons under the alert. Never part of the dedupe key, never on the "more is waiting" line. */
  keyboard?: KeyboardRows;
};

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

/** Sends one alert to the store's owner chat. Resolves (never rejects) whatever happens. */
export async function sendOwnerAlert<K extends OwnerAlertKind>(storeId: string, kind: K, data: OwnerAlertInput<K>): Promise<void> {
  try {
    if (!ownerAlertsEnabled()) return;
    const store = await db.store.findUnique({
      where: { id: storeId },
      select: { id: true, tenantId: true, tgBotId: true, tgOwnerChatId: true, tgOwnerAlerts: true },
    });
    if (!store?.tgOwnerChatId || !store.tgBotId) return;
    if (!kindsOf(store.tgOwnerAlerts)[kind]) return;
    const token = await tgTokenFor(store);
    if (!token) return;

    const lang: Lang = await ownerLangOf(store.tenantId);
    const text = alertText(kind, lang, data);

    // Dedupe: the same (kind, key) inside its window sends once.
    const window = data.window ?? "10m";
    const now = Date.now();
    const bucket = window === "10m" ? String(Math.floor(now / TEN_MINUTES)) : "";
    const month = window === "once" ? "once" : baghdadDay(now);
    const metric = `tg_alert_k:${kind}:${sha1(data.key ?? text).slice(0, 12)}:${bucket}`;
    if (!(await claimOnce(store.id, month, metric))) return;

    // Daily cap: counted before sending, so parallel alerts cannot all slip under it.
    const used = await db.usage.upsert({
      where: { tenantId_month_metric: { tenantId: store.id, month: baghdadDay(now), metric: "tg_owner_alert" } },
      create: { tenantId: store.id, month: baghdadDay(now), metric: "tg_owner_alert", count: 1 },
      update: { count: { increment: 1 } },
      select: { count: true },
    });
    if (used.count > DAILY_CAP + 1) return;

    const chatId = store.tgOwnerChatId;
    const over = used.count > DAILY_CAP;
    const r =
      data.keyboard && !over
        ? await sendTgKeyboard(token, chatId, text, data.keyboard)
        : await sendTgMessage(token, chatId, { text: over ? moreWaiting(lang) : text });
    if (!r.ok && r.failure === "gone") {
      // The owner blocked the bot, or the chat is gone. Only clear it while it is still this chat: a newer link stays.
      await db.store.updateMany({ where: { id: store.id, tgOwnerChatId: chatId }, data: { tgOwnerChatId: null, tgOwnerLinkedAt: null } });
    }
    // rate / token / other: dropped, never retried, never queued.
  } catch {
    // An alert must never break the thing that raised it.
  }
}

/** For events that belong to the workspace, not one shop: the oldest shop that has a linked chat gets it. */
export async function sendOwnerAlertToTenant<K extends OwnerAlertKind>(tenantId: string, kind: K, data: OwnerAlertInput<K>): Promise<void> {
  try {
    if (!ownerAlertsEnabled()) return;
    const store = await db.store.findFirst({
      where: { tenantId, tgOwnerChatId: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (store) await sendOwnerAlert(store.id, kind, data);
  } catch {
    // Nothing to do.
  }
}

/** Removes the day rows of the dedupe and the cap that are older than 3 days. "once" rows sort after every date and stay. */
export async function pruneOwnerAlertRows(now = Date.now()): Promise<number> {
  try {
    const oldest = baghdadDay(now - 3 * 86_400_000);
    const r = await db.usage.deleteMany({
      where: {
        month: { lt: oldest },
        OR: [{ metric: { startsWith: "tg_alert_k:" } }, { metric: "tg_owner_alert" }, { metric: { startsWith: "tg_owner_help:" } }],
      },
    });
    return r.count;
  } catch {
    return 0;
  }
}
