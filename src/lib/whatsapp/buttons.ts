// WhatsApp interactive reply buttons (up to 3 under a message) and the ids that come back when the buyer taps one.
//
// Send:    { type: "interactive", interactive: { type: "button", body: { text }, action: { buttons: [{ type: "reply", reply: { id, title } }] } } }
//          (1 to 3 buttons, title up to 20 characters, id up to 256 characters, body up to 1024). Free-form: inside the 24-hour window only.
// Receive: messages[].interactive { type: "button_reply", button_reply: { id, title } }.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages

import { LANGS, type Lang } from "@/lib/shop/money";

export const MAX_WA_BUTTONS = 3;
export const MAX_WA_BUTTON_TITLE = 20;
export const MAX_WA_BUTTON_ID = 256;
export const MAX_WA_BUTTON_BODY = 1024;

export interface WaButtonInput {
  title: string;
  /** What comes back when the buyer taps it; the title itself when left out. */
  id?: string;
}
/** The Cloud API shape. */
export interface WaButton {
  type: "reply";
  reply: { id: string; title: string };
}

const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("");

/**
 * What the Cloud API accepts: titles trimmed and cut to 20 characters, empty titles dropped, repeated titles and repeated ids dropped
 * (WhatsApp rejects both), at most 3. Returns undefined when nothing is left, so the caller sends a plain message.
 */
export function cleanWaButtons(input: readonly WaButtonInput[] | null | undefined): WaButton[] | undefined {
  const out: WaButton[] = [];
  const titles = new Set<string>();
  const ids = new Set<string>();
  for (const b of Array.isArray(input) ? input : []) {
    if (!b || typeof b !== "object") continue;
    const title = cut((typeof b.title === "string" ? b.title : "").replace(/\s+/g, " ").trim(), MAX_WA_BUTTON_TITLE).trim();
    if (!title || titles.has(title)) continue;
    const id = cut(typeof b.id === "string" && b.id.trim() ? b.id.trim() : title, MAX_WA_BUTTON_ID);
    if (ids.has(id)) continue;
    titles.add(title);
    ids.add(id);
    out.push({ type: "reply", reply: { id, title } });
    if (out.length === MAX_WA_BUTTONS) break;
  }
  return out.length ? out : undefined;
}

/** The message body of a message with reply buttons; null when no button is usable or the text is empty (then send plain text). */
export function replyButtonsBody(text: string, input: readonly WaButtonInput[] | readonly WaButton[] | null | undefined): Record<string, unknown> | null {
  const buttons = cleanWaButtons((input ?? []).map((b) => ("reply" in b ? { title: b.reply.title, id: b.reply.id } : b)));
  const body = cut(text.trim(), MAX_WA_BUTTON_BODY);
  if (!buttons || !body) return null;
  return { type: "interactive", interactive: { type: "button", body: { text: body }, action: { buttons } } };
}

// ---- Gituas's own order buttons: id "gt:<action>:<lang>" -------------------------------------------------------------

export type OrderAction = "ok" | "address" | "cancel";
export const ORDER_ACTIONS: readonly OrderAction[] = ["ok", "address", "cancel"];

/**
 * The titles (20 characters at most) and what a tap stands for as the buyer's words. "Cancel" is never a bare "cancel"/"إلغاء":
 * those are STOP words (an opt-out), and a buyer who only cancels an order must not be treated as unsubscribed.
 */
export const ORDER_WORDS: Record<Lang, Record<OrderAction, { title: string; says: string }>> = {
  ckb: {
    ok: { title: "پشتڕاستکردنەوە", says: "بەڵێ" },
    address: { title: "گۆڕینی ناونیشان", says: "دەمەوێت ناونیشانەکە بگۆڕم" },
    cancel: { title: "هەڵوەشاندنەوە", says: "داواکارییەکە هەڵبوەشێنەوە" },
  },
  kmr: {
    ok: { title: "پشتڕاستکرن", says: "بەلێ" },
    address: { title: "گوهۆڕینا ناڤونیشانێ", says: "دڤێم ناڤونیشانی بگوهۆڕم" },
    cancel: { title: "ڕەتکرنا داخوازێ", says: "داخوازێ ڕەت بکە" },
  },
  ar: {
    ok: { title: "تأكيد الطلب", says: "نعم" },
    address: { title: "تغيير العنوان", says: "أريد تغيير العنوان" },
    cancel: { title: "إلغاء الطلب", says: "ألغِ الطلب" },
  },
  ku_latn: {
    ok: { title: "Pishtrastkirin", says: "bele" },
    address: { title: "Guhorini navnishan", says: "Dem-wet navnishan biguhorim" },
    cancel: { title: "Rewtkirina dawa", says: "Dawa rewt bke" },
  },
  en: {
    ok: { title: "Confirm", says: "yes" },
    address: { title: "Change address", says: "I want to change the address" },
    cancel: { title: "Cancel order", says: "Cancel my order" },
  },
  es: {
    ok: { title: "Confirmar", says: "sí" },
    address: { title: "Cambiar dirección", says: "Quiero cambiar la dirección" },
    cancel: { title: "Cancelar pedido", says: "Cancela mi pedido" },
  },
  pt: {
    ok: { title: "Confirmar", says: "sim" },
    address: { title: "Alterar endereço", says: "Quero alterar o endereço" },
    cancel: { title: "Cancelar pedido", says: "Cancele meu pedido" },
  },
};

export const orderId = (action: OrderAction, lang: Lang): string => `gt:${action}:${lang}`;

export interface OrderTap {
  action: OrderAction;
  lang: Lang;
}
/** An id Gituas wrote for the order buttons, or null for anything else (a price/delivery button, an owner's own, a stranger's). */
export function parseOrderTap(id: string | null | undefined): OrderTap | null {
  const m = /^gt:([a-z]+):([a-z_]+)$/.exec(id ?? "");
  if (!m) return null;
  const action = ORDER_ACTIONS.find((a) => a === m[1]);
  const lang = LANGS.find((l) => l === m[2]);
  return action && lang ? { action, lang } : null;
}

/** "Confirm / Change address / Cancel order" in the buyer's language, ready for the Cloud API. */
export function orderButtons(lang: Lang): WaButton[] {
  return cleanWaButtons(ORDER_ACTIONS.map((a) => ({ title: ORDER_WORDS[lang][a].title, id: orderId(a, lang) }))) ?? [];
}

/** The answer to a tap on "Cancel order": the order is closed and the buyer is told so. */
export const CANCELLED_TEXT: Record<Lang, string> = {
  ckb: "داواکارییەکەت هەڵوەشێنرایەوە. هەر کاتێک ویستت دووبارە بنووسە 🌷",
  kmr: "داخوازا تە هاتە ڕەتکرن. هەر دەمەکێ تە بڤێت دووبارە بنڤیسە 🌷",
  ar: "تم إلغاء طلبك. اكتب لنا متى شئت 🌷",
  ku_latn: "Dawaya te hate rewtkirin. Her demek te bwêt dubare binûse 🌷",
  en: "Your order is cancelled. Write to us any time 🌷",
  es: "Tu pedido quedó cancelado. Escríbenos cuando quieras 🌷",
  pt: "Seu pedido foi cancelado. É só chamar quando quiser 🌷",
};
