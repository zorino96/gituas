// Quick replies (tap-to-answer buttons under a message) on Instagram and Messenger, and the payloads they send back.
//
// Send:    message: { text, quick_replies: [{ content_type: "text", title, payload }] }  (up to 13, title up to 20 characters)
// Receive: messaging[].message.quick_reply.payload (the tap, with message.text = the title) and
//          messaging[].postback { mid, title, payload } (a tapped button or ice breaker; needs the messaging_postbacks field).
// Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/quick-replies

import type { Classification } from "./policy";
import { LANGS, type Lang } from "./money";

export const MAX_QUICK_REPLIES = 13;
export const MAX_QUICK_REPLY_TITLE = 20;
export const MAX_QUICK_REPLY_PAYLOAD = 1000;

export interface QuickReplyInput {
  title: string;
  /** What comes back in the webhook; the title itself when left out. */
  payload?: string;
}
/** The Send API shape. */
export interface QuickReplyWire {
  content_type: "text";
  title: string;
  payload: string;
}

const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("");

/**
 * What the Send API accepts: titles trimmed and cut to 20 characters, empty and repeated titles dropped, at most 13.
 * Returns undefined when nothing is left, so the caller sends a plain message.
 */
export function cleanQuickReplies(input: readonly QuickReplyInput[] | null | undefined): QuickReplyWire[] | undefined {
  const out: QuickReplyWire[] = [];
  const seen = new Set<string>();
  for (const q of Array.isArray(input) ? input : []) {
    if (!q || typeof q !== "object") continue;
    const title = cut((typeof q.title === "string" ? q.title : "").replace(/\s+/g, " ").trim(), MAX_QUICK_REPLY_TITLE).trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const payload = cut(typeof q.payload === "string" && q.payload.trim() ? q.payload.trim() : title, MAX_QUICK_REPLY_PAYLOAD);
    out.push({ content_type: "text", title, payload });
    if (out.length === MAX_QUICK_REPLIES) break;
  }
  return out.length ? out : undefined;
}

// ---- Gituas's own buttons: payload "gt:<kind>:<lang>" -----------------------------------------------------------------

export type ReplyKind = "price" | "delivery" | "availability" | "order";
export const REPLY_KINDS: readonly ReplyKind[] = ["price", "delivery", "availability", "order"];

/** The button titles (each 20 characters at most) and, for a postback without a title, the question the buyer asked. */
export const REPLY_WORDS: Record<Lang, Record<ReplyKind, { title: string; asks: string }>> = {
  ckb: {
    price: { title: "نرخ چەندە؟", asks: "نرخی چەندە؟" },
    delivery: { title: "گەیاندن", asks: "گەیاندنتان چۆنە؟" },
    availability: { title: "بەردەستە؟", asks: "بەردەستە؟" },
    order: { title: "دەمەوێت", asks: "دەمەوێت داوای بکەم" },
  },
  kmr: {
    price: { title: "بها چەندە؟", asks: "بهایێ وێ چەندە؟" },
    delivery: { title: "گەهاندن", asks: "گەهاندن چاوایە؟" },
    availability: { title: "هەیە؟", asks: "هەیە؟" },
    order: { title: "دڤێم", asks: "دڤێم داخوازا وێ بکەم" },
  },
  ar: {
    price: { title: "كم السعر؟", asks: "كم السعر؟" },
    delivery: { title: "التوصيل", asks: "كيف التوصيل؟" },
    availability: { title: "هل هو متوفر؟", asks: "هل هو متوفر؟" },
    order: { title: "أريد الطلب", asks: "أريد أن أطلب" },
  },
  ku_latn: {
    price: { title: "Nirx chende?", asks: "Nirxi chende?" },
    delivery: { title: "Geyandin", asks: "Geyandin chone?" },
    availability: { title: "Heye?", asks: "Heye?" },
    order: { title: "Dem-wet", asks: "Dem-wet daway bkem" },
  },
  en: {
    price: { title: "Price?", asks: "How much is it?" },
    delivery: { title: "Delivery", asks: "How does delivery work?" },
    availability: { title: "Is it available?", asks: "Is it available?" },
    order: { title: "I want to order", asks: "I want to order" },
  },
  es: {
    price: { title: "¿Precio?", asks: "¿Cuánto cuesta?" },
    delivery: { title: "Envío", asks: "¿Cómo es el envío?" },
    availability: { title: "¿Está disponible?", asks: "¿Está disponible?" },
    order: { title: "Quiero pedir", asks: "Quiero hacer un pedido" },
  },
  pt: {
    price: { title: "Preço?", asks: "Quanto custa?" },
    delivery: { title: "Entrega", asks: "Como funciona a entrega?" },
    availability: { title: "Tem disponível?", asks: "Tem disponível?" },
    order: { title: "Quero pedir", asks: "Quero fazer um pedido" },
  },
};

export const payloadFor = (kind: ReplyKind, lang: Lang): string => `gt:${kind}:${lang}`;

export interface OwnPayload {
  kind: ReplyKind;
  lang: Lang;
}
/** A payload Gituas wrote, or null for anything else (an owner's own, an ice breaker, a stranger's). */
export function parsePayload(payload: string | null | undefined): OwnPayload | null {
  const m = /^gt:([a-z]+):([a-z_]+)$/.exec(payload ?? "");
  if (!m) return null;
  const kind = REPLY_KINDS.find((k) => k === m[1]);
  const lang = LANGS.find((l) => l === m[2]);
  return kind && lang ? { kind, lang } : null;
}

/** The standard buttons, in the buyer's language, ready for the Send API. */
export function standardReplies(lang: Lang, kinds: readonly ReplyKind[] = REPLY_KINDS): QuickReplyWire[] {
  return cleanQuickReplies(kinds.map((k) => ({ title: REPLY_WORDS[lang][k].title, payload: payloadFor(k, lang) }))) ?? [];
}

/** What a tap on one of our buttons means, labelled with no model: the buyer already chose the question. */
export function classificationFor(p: OwnPayload): Classification {
  return p.kind === "order"
    ? { type: "ORDER", intent: "none", language: p.lang, confidence: 1 }
    : { type: "QUESTION", intent: p.kind, language: p.lang, confidence: 1 };
}

/** The text a tapped button leaves in the inbox: its title, or the question it stands for when Meta gave no title. */
export function tapText(title: string | null, payload: string | null): string {
  if (title?.trim()) return title.trim();
  const own = parsePayload(payload);
  return own ? REPLY_WORDS[own.lang][own.kind].asks : "";
}

/** Automatic answers carry the standard buttons only when the owner of the deployment switched them on (SHOP_QUICK_REPLIES=1). */
export const autoQuickRepliesOn = (): boolean => process.env.SHOP_QUICK_REPLIES === "1";
