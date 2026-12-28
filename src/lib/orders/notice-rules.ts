// Automatic order notices over WhatsApp (G-27): the settings a shop keeps and what fills a template's variables. Pure functions, no database.
//
// A shop picks, per order status (confirmed, shipped, delivered), one APPROVED UTILITY template of its own WhatsApp number and says which
// order detail goes into each of the template's variables (in order). Nothing here sends anything; src/lib/orders/notice.ts does, through the
// same send core as every other template (opt-in, STOP, approval and count checks stay there).

import { cityLabel } from "@/lib/orders/cities";
import { cityLangOf, formatMoney, type Lang } from "@/lib/shop/money";

/** The statuses that send a notice. NEW, RETURNED and CANCELLED never do. */
export const NOTICE_STATUSES = ["CONFIRMED", "SENT", "DELIVERED"] as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];

export const isNoticeStatus = (s: string): s is NoticeStatus => (NOTICE_STATUSES as readonly string[]).includes(s);

/** What can fill one variable of the template. */
export const NOTICE_FIELDS = ["customer", "order", "product", "price", "total", "address", "city"] as const;
export type NoticeField = (typeof NOTICE_FIELDS)[number];

export const isNoticeField = (s: string): s is NoticeField => (NOTICE_FIELDS as readonly string[]).includes(s);

export interface NoticeEvent {
  /** The template's name and language code as listed on the shop's WhatsApp account. */
  name: string;
  language: string;
  /** One order detail per template variable, in the order the template lists its variables. */
  fields: NoticeField[];
}

export interface NoticeSettings {
  /** The master switch. Off (or never saved) = nothing is ever sent automatically. */
  enabled: boolean;
  events: Partial<Record<NoticeStatus, NoticeEvent>>;
}

export const EMPTY_SETTINGS: NoticeSettings = { enabled: false, events: {} };

const NAME = /^[a-z0-9_]{1,512}$/;

/** Settings from untrusted JSON (the stored column, a form, a tool): anything not understood is dropped, never guessed. */
export function cleanSettings(raw: unknown): NoticeSettings {
  if (!raw || typeof raw !== "object") return { enabled: false, events: {} };
  const o = raw as { enabled?: unknown; events?: unknown };
  const events: NoticeSettings["events"] = {};
  if (o.events && typeof o.events === "object") {
    for (const status of NOTICE_STATUSES) {
      const e = (o.events as Record<string, unknown>)[status];
      if (!e || typeof e !== "object") continue;
      const { name, language, fields } = e as { name?: unknown; language?: unknown; fields?: unknown };
      if (typeof name !== "string" || !NAME.test(name) || typeof language !== "string" || !/^[A-Za-z_]{2,10}$/.test(language)) continue;
      const list = Array.isArray(fields) ? fields.filter((f): f is NoticeField => typeof f === "string" && isNoticeField(f)) : [];
      if (Array.isArray(fields) && list.length !== fields.length) continue;
      events[status] = { name, language, fields: list };
    }
  }
  return { enabled: o.enabled === true, events };
}

/**
 * The language a template's values are written in: a template under "ar" is read in Arabic script, "en"/"en_US" in English, and
 * any other in Sorani. Outside Iraq "es" and "pt_BR" are their own, and any other language but Kurdish is read in English.
 */
export function valueLang(language: string, outside = false): Lang {
  const l = language.toLowerCase();
  if (l.startsWith("en")) return "en";
  if (l.startsWith("ar")) return "ar";
  if (!outside) return "ckb";
  if (l.startsWith("es")) return "es";
  if (l.startsWith("pt")) return "pt";
  return l.startsWith("ku") || l.startsWith("ckb") ? "ckb" : "en";
}

export interface NoticeOrder {
  id: string;
  customerName: string;
  productName: string;
  variantLabel: string;
  amountMinor: number;
  deliveryFeeMinor: number | null;
  currency: string;
  address: string | null;
  city: string | null;
}

/** A short order reference the buyer can quote: "#" and the last 6 characters of the id. */
export function orderRef(id: string): string {
  return `#${id.slice(-6).toUpperCase()}`;
}

/** What one field says for this order. A detail the order does not have is "-" (WhatsApp refuses an empty value). */
export function fieldValue(field: NoticeField, o: NoticeOrder, lang: Lang): string {
  let v = "";
  switch (field) {
    case "customer": v = o.customerName; break;
    case "order": v = orderRef(o.id); break;
    case "product": v = [o.productName, o.variantLabel].filter(Boolean).join(" "); break;
    case "price": v = o.amountMinor > 0 ? formatMoney(o.amountMinor, o.currency, lang) : ""; break;
    case "total": v = o.amountMinor + (o.deliveryFeeMinor ?? 0) > 0 ? formatMoney(o.amountMinor + (o.deliveryFeeMinor ?? 0), o.currency, lang) : ""; break;
    case "address": v = o.address ?? ""; break;
    case "city": v = cityLabel(o.city, cityLangOf(lang)); break;
  }
  return v.replace(/\s+/g, " ").trim() || "-";
}

export function noticeValues(fields: readonly NoticeField[], o: NoticeOrder, language: string, outside = false): string[] {
  const lang = valueLang(language, outside);
  return fields.map((f) => fieldValue(f, o, lang));
}

/**
 * The buyer's ids to try, best first: the number the order was written with (a WhatsApp wa_id is the phone digits) and the id the order's
 * chat used. Each is only used if that person wrote to the shop first, which the send core checks.
 */
export function buyerCandidates(o: { phone: string | null; buyerKey: string | null }): string[] {
  const out: string[] = [];
  for (const c of [o.phone, o.buyerKey]) if (c && !out.includes(c)) out.push(c);
  return out;
}
