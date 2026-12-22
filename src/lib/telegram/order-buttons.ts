// A tap on a button under the owner's new-order alert. The webhook hands every "oa:" tap here, whatever the flags say, so a
// tap is never stored as a buyer message or answered by the AI. Never throws, and the callback is answered exactly once.
// Only the linked owner chat acts, only on an order of this shop, and every action sets a value: a second tap changes nothing.
import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { changeOrderStatus, markOrderForReview } from "@/lib/orders/status";
import { setProductStock } from "@/lib/shop/stock";

import { tgTokenFor } from "./account";
import { answerCallbackQuery } from "./api";
import { editText } from "./api-more";
import { decodeTap, labelHash, type Tap } from "./order-buttons-view";
import { alertKeyboard, orderAlert } from "./owner-alerts-hooks";
import { alertText, orderWords, REVIEW_MARKS, reviewMark, stateLine, stockLine } from "./owner-alerts-text";
import { orderButtonsEnabled } from "./owner-flag";
import { langFromTelegram, ownerLangOf } from "./owner-util";
import type { TgDmEvent } from "./parse";

type TapStore = { id: string; tenantId: string; tgBotId: string | null; tgOwnerChatId: string | null };

type Result = {
  outcome: "saved" | "already" | "notPossible" | "notFound" | "sizeNotFound";
  stock?: { soldOut: boolean; size: string | null };
};

async function applyStatus(store: TapStore, tap: Tap): Promise<Result> {
  const base = { tenantId: store.tenantId, storeId: store.id, orderId: tap.orderId };
  const r =
    tap.action === "ac"
      ? await changeOrderStatus({ ...base, status: "CONFIRMED", from: ["NEW"] })
      : await changeOrderStatus({ ...base, status: "DELIVERED", from: ["NEW", "CONFIRMED", "SENT"] });
  if (r.ok) return { outcome: r.changed ? "saved" : "already" };
  return { outcome: r.reason === "not_found" ? "notFound" : "notPossible" };
}

async function applyReview(store: TapStore, orderId: string, lang: Lang): Promise<Result> {
  const r = await markOrderForReview({ tenantId: store.tenantId, storeId: store.id, orderId, line: reviewMark(lang), marks: REVIEW_MARKS });
  if (r.ok) return { outcome: r.changed ? "saved" : "already" };
  return { outcome: r.reason === "not_found" ? "notFound" : "notPossible" };
}

/** The button carries a hash of the size name (or "all"): the name is found again among the product's sizes of today. */
async function applyStock(store: TapStore, tap: Tap, productId: string | null): Promise<Result> {
  const product = productId
    ? await db.product.findFirst({ where: { id: productId, storeId: store.id }, select: { variants: { select: { label: true } } } })
    : null;
  if (!productId || !product) return { outcome: "sizeNotFound" };
  const label = tap.hash === "all" ? null : product.variants.find((v) => labelHash(v.label) === tap.hash)?.label;
  if (label === undefined) return { outcome: "sizeNotFound" };
  const soldOut = tap.action === "so";
  const r = await setProductStock({ tenantId: store.tenantId, storeId: store.id, productId, label, inStock: !soldOut });
  if (!r.ok) return { outcome: "sizeNotFound" };
  return { outcome: r.changed ? "saved" : "already", stock: { soldOut, size: label } };
}

/** Writes the alert again as the order stands now, so a button that no longer fits disappears. */
async function refresh(token: string, chatId: string, messageId: string, store: TapStore, orderId: string, lang: Lang, stock: Result["stock"]): Promise<void> {
  const alert = await orderAlert(orderId);
  if (!alert || alert.storeId !== store.id) return;
  const text = [
    alertText("order", lang, alert.data),
    stateLine(lang, alert.order.status),
    REVIEW_MARKS.some((mark) => alert.order.note?.includes(mark)) ? reviewMark(lang) : "",
    stock ? stockLine(lang, stock.soldOut, stock.size) : "",
  ];
  await editText(token, chatId, messageId, text.filter(Boolean).join("\n"), {
    replyMarkup: { inline_keyboard: await alertKeyboard(lang, alert.order) },
  });
}

export async function handleOrderTap(store: TapStore, event: TgDmEvent): Promise<void> {
  let token: string | null = null;
  let answered = false;
  // Until the owner is proven, the words follow the tapper's own Telegram language (no database read).
  let lang: Lang = langFromTelegram(event.lang) ?? "ckb";
  const answer = async (text?: string, showAlert?: boolean): Promise<void> => {
    if (answered || !token || !event.callbackQueryId) return;
    answered = true;
    const opts = text ? { text, ...(showAlert ? { showAlert } : {}) } : undefined;
    await answerCallbackQuery(token, event.callbackQueryId, opts).catch(() => {});
  };
  try {
    token = await tgTokenFor(store);
    if (!orderButtonsEnabled()) return await answer(orderWords(lang).off);
    if (store.tgOwnerChatId !== event.chatId) return await answer(orderWords(lang).ownerOnly, true);
    lang = await ownerLangOf(store.tenantId, event.lang);
    const tap = decodeTap(event.payload);
    if (!tap) return await answer();
    const order = await db.order.findFirst({ where: { id: tap.orderId, tenantId: store.tenantId, storeId: store.id }, select: { productId: true } });
    if (!order) return await answer(orderWords(lang).notFound);

    const result =
      tap.action === "so" || tap.action === "bk"
        ? await applyStock(store, tap, order.productId)
        : tap.action === "rv"
          ? await applyReview(store, tap.orderId, lang)
          : await applyStatus(store, tap);
    if (result.outcome === "saved") {
      await db.auditLog
        .create({ data: { tenantId: store.tenantId, actor: "USER", action: "app.order_button_tg", metadata: { storeId: store.id, orderId: tap.orderId, action: tap.action } } })
        .catch(() => {});
    }
    await answer(orderWords(lang)[result.outcome]);

    if (result.outcome === "notFound" || result.outcome === "sizeNotFound" || !token || !event.tapMessageId) return;
    // The change is saved and answered: an edit that fails (or "not modified") is of no matter.
    await refresh(token, event.chatId, event.tapMessageId, store, tap.orderId, lang, result.stock).catch(() => {});
  } catch (e) {
    console.error("[telegram] order tap failed:", e instanceof Error ? e.message : "unknown error");
    await answer(orderWords(lang).notPossible);
  }
}
