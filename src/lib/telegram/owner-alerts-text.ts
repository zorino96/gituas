// Owner alerts on Telegram (PLAN-3), the pure texts: what the bot writes to the shop owner. No database, no network, no env.
// Three languages (en, ckb, ar), plain text (Telegram parse_mode is never used), no emoji, no phone number, no secret.
// Buyer text is data: clipped, links and long digit runs removed, wrapped in isolates so it cannot disturb the line.
import { SHOP_ORIGIN } from "@/lib/hosts";
import type { Lang } from "@/lib/i18n/lang";
import { formatMoney } from "@/lib/shop/money";

import type { OwnerAlertKind } from "./owner-flag";

// Built from code points so that no invisible character is written into the source.
const LRI = String.fromCodePoint(0x2066); // left-to-right isolate
const FSI = String.fromCodePoint(0x2068); // first-strong isolate
const PDI = String.fromCodePoint(0x2069); // pop directional isolate

/** Latin bits (brand names, bot name, links) keep their order inside right-to-left text. */
export const ltrIso = (s: string): string => (s ? `${LRI}${s}${PDI}` : s);
/** Text written by another person (a buyer name, a product name): its own direction, closed. */
export const userIso = (s: string): string => (s ? `${FSI}${s}${PDI}` : s);


// Character classes are built from code points, so that no escape sequence and no invisible character is written into the source.
const cp = (n: number): string => String.fromCodePoint(n);
const range = (a: number, b: number): string => `${cp(a)}-${cp(b)}`;
// Control characters, direction marks and isolates: never inside an alert line.
const CONTROL = new RegExp(
  `[${range(0, 0x1f)}${range(0x7f, 0x9f)}${cp(0x200e)}${cp(0x200f)}${range(0x202a, 0x202e)}${range(0x2066, 0x2069)}]`,
  "g",
);
// 7 or more digits (Latin, Arabic-Indic, Persian), possibly split by spaces, dots, dashes or brackets: a phone or card number.
const D = `0-9${range(0x660, 0x669)}${range(0x6f0, 0x6f9)}`;
const DIGIT_RUN = new RegExp(`[+(]?[${D}](?:[\\s.\\-()]{0,3}[${D}]){6,}`, "g");

export const CLIP_MAX = 100;

const MARKERS: Record<string, { en: string; ckb: string; ar: string }> = {
  "[audio]": { en: "(voice note)", ckb: "(نامەی دەنگی)", ar: "(رسالة صوتية)" },
  "[photo]": { en: "(photo)", ckb: "(وێنە)", ar: "(صورة)" },
  "[document]": { en: "(file)", ckb: "(فایل)", ar: "(ملف)" },
  "[sticker]": { en: "(sticker)", ckb: "(ستیکەر)", ar: "(ملصق)" },
  "[video]": { en: "(video)", ckb: "(ڤیدیۆ)", ar: "(فيديو)" },
  "[location]": { en: "(location)", ckb: "(شوێن)", ar: "(موقع)" },
  "[contact]": { en: "(contact)", ckb: "(پەیوەندی)", ar: "(جهة اتصال)" },
  "[message]": { en: "(message)", ckb: "(نامە)", ar: "(رسالة)" },
};

/**
 * The buyer's words as one short, safe line: control characters out, links replaced by "[link]", digit runs of 7 or more (phone
 * numbers, card numbers) replaced, at most 100 characters (counted by code points), and a message marker such as "[audio]" turned
 * into a word. Digits are matched in Latin, Arabic-Indic and Persian forms, with spaces, dots, dashes and plus signs between them.
 */
export function clipBuyerText(text: string | null | undefined, lang: Lang = "en"): string {
  const raw = (text ?? "").trim();
  const marker = MARKERS[raw.toLowerCase()];
  if (marker) return marker[lang];
  let s = raw
    .replace(CONTROL, " ")
    .replace(/(?:https?:\/\/|www\.|t\.me\/|wa\.me\/)\S*/gi, "[link]")
    .replace(/\b[\w.-]+\.(?:com|net|org|io|me|iq|app|link|ly|co)\b\S*/gi, "[link]");
  // A phone-like run: 7 or more digits, possibly split by spaces, dots, dashes, brackets.
  s = s.replace(DIGIT_RUN, "[number]");
  s = s.replace(/\s+/g, " ").trim();
  const chars = Array.from(s);
  return chars.length > CLIP_MAX ? `${chars.slice(0, CLIP_MAX - 3).join("").trimEnd()}...` : s;
}

/** Same scrub for a short name (a buyer, a product): no links, no long digit runs, at most 60 characters. */
export function cleanName(name: string | null | undefined, max = 60): string {
  const s = clipBuyerText(name, "en");
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 3).join("").trimEnd()}...` : s;
}

const PLATFORM_NAME: Record<string, string> = {
  META_FACEBOOK: "Facebook",
  FACEBOOK: "Facebook",
  META_INSTAGRAM: "Instagram",
  INSTAGRAM: "Instagram",
  WHATSAPP: "WhatsApp",
  TELEGRAM: "Telegram",
  TIKTOK: "TikTok",
  YOUTUBE: "YouTube",
};

export function platformName(platform: string): string {
  return PLATFORM_NAME[platform] ?? "Gituas";
}

/** The Gituas page where the owner answers: DMs, comments, WhatsApp, Telegram. */
export function inboxPath(platform: string, channelType?: string | null): string {
  if (platform === "WHATSAPP") return "/app/whatsapp";
  if (platform === "TELEGRAM") return "/app/telegram";
  return channelType === "COMMENT" ? "/app/comments" : "/app/messages";
}

export type AlertData = {
  needs_you: { platform: string; channelType?: string | null; buyer?: string | null; text?: string | null; reason?: "needs_you" | "unclear" };
  /** `total` is ready-made text; else `amountMinor` + `currency` are formatted in the reader's language. */
  order: { platform?: string | null; ref: string; product?: string | null; total?: string | null; amountMinor?: number; currency?: string };
  fault: { platform: string };
  /** `planName` and `when` come from the billing words (renewName, whenWords); `path` from renewPath. */
  plan: { phase: "D3" | "D1" | "ENDED"; planName: string; when?: string | null; path: string };
};

type Words = {
  needsYou: (reason: "needs_you" | "unclear") => string;
  voice: string;
  order: string;
  item: string;
  total: string;
  fault: (platform: string) => string;
  faultAsk: string;
  planSoon: (name: string, when: string) => string;
  planEnded: (name: string) => string;
  more: string;
  linked: (bot: string) => string;
  invalid: string;
  stopped: string;
  moved: string;
  help: string;
  open: string;
};

const en: Words = {
  needsYou: (r) => (r === "unclear" ? "A message the bot was not sure about" : "A message is waiting for you"),
  voice: "(voice note)",
  order: "New order",
  item: "Item",
  total: "Total",
  fault: (p) => `${p} stopped working for your shop.`,
  faultAsk: "Open Gituas and connect it again so replies keep going out.",
  planSoon: (n, w) => `Your ${n} ends ${w}.`,
  planEnded: (n) => `Your ${n} has ended.`,
  more: "More is waiting. Open Gituas to see it.",
  linked: (b) => `Done. This chat now gets your shop's alerts from ${b}. Send /stop here to turn them off.`,
  invalid: "This link is wrong or has expired. Press the button in Gituas again to get a new one.",
  stopped: "Alerts are off. This chat will not get alerts any more.",
  moved: "Alerts moved to another chat.",
  help: "This chat gets your shop's alerts. To try the bot as a buyer, write to it from another Telegram account. Send /stop to turn alerts off.",
  open: "Open",
};

const ckb: Words = {
  needsYou: (r) => (r === "unclear" ? "نامەیەک کە بۆتەکە دڵنیا نەبوو لێی" : "نامەیەک چاوەڕێی تۆیە"),
  voice: "(نامەی دەنگی)",
  order: "داواکارییەکی نوێ",
  item: "کاڵا",
  total: "کۆی گشتی",
  fault: (p) => `${p} بۆ فرۆشگاکەت ڕاوەستا.`,
  faultAsk: "Gituas بکەرەوە و دووبارە بیبەستەوە تا وەڵامەکان بەردەوام بن.",
  planSoon: (n, w) => `${n} ${w} تەواو دەبێت.`,
  planEnded: (n) => `${n} تەواو بوو.`,
  more: "زیاتر چاوەڕێیە. Gituas بکەرەوە بۆ بینینی.",
  linked: (b) => `تەواو. ئەم چاتە ئێستا ئاگادارییەکانی فرۆشگاکەت لە ${b} وەردەگرێت. /stop لێرە بنێرە بۆ کوژاندنەوەیان.`,
  invalid: "ئەم لینکە هەڵەیە یان کاتی بەسەرچووە. دووبارە دوگمەکە لە Gituas دابگرە بۆ لینکێکی نوێ.",
  stopped: "ئاگاداریی کوژایەوە. ئەم چاتە چیتر ئاگاداری وەرناگرێت.",
  moved: "ئاگاداریەکان گوازرانەوە بۆ چاتێکی تر.",
  help: "ئەم چاتە ئاگادارییەکانی فرۆشگاکەت وەردەگرێت. بۆ تاقیکردنەوەی بۆتەکە وەک کڕیار، لە ئەکاونتێکی تری تێلێگرامەوە بۆی بنووسە. /stop بنێرە بۆ کوژاندنەوەی ئاگادارییەکان.",
  open: "بیکەرەوە",
};

const ar: Words = {
  needsYou: (r) => (r === "unclear" ? "رسالة لم يتأكد البوت منها" : "رسالة بانتظارك"),
  voice: "(رسالة صوتية)",
  order: "طلب جديد",
  item: "المنتج",
  total: "المجموع",
  fault: (p) => `توقف ${p} عن العمل في متجرك.`,
  faultAsk: "افتح Gituas وأعد الربط حتى تستمر الردود بالخروج.",
  planSoon: (n, w) => `ينتهي ${n} ${w}.`,
  planEnded: (n) => `انتهى ${n}.`,
  more: "هناك المزيد بانتظارك. افتح Gituas لرؤيته.",
  linked: (b) => `تم. هذه المحادثة تستلم الآن تنبيهات متجرك من ${b}. أرسل /stop هنا لإيقافها.`,
  invalid: "هذا الرابط خاطئ أو انتهت مدته. اضغط الزر في Gituas من جديد للحصول على رابط جديد.",
  stopped: "تم إيقاف التنبيهات. لن تستلم هذه المحادثة تنبيهات بعد الآن.",
  moved: "تم نقل التنبيهات إلى محادثة أخرى.",
  help: "هذه المحادثة تستلم تنبيهات متجرك. لتجربة البوت كمشترٍ اكتب له من حساب تيليجرام آخر. أرسل /stop لإيقاف التنبيهات.",
  open: "افتح",
};

const W: Record<Lang, Words> = { en, ckb, ar };
const wordsOf = (lang: Lang): Words => W[lang] ?? ckb;

const link = (path: string): string => `${SHOP_ORIGIN}${path}`;
// Under 600 characters in total, whatever the input.
const MAX_TOTAL = 590;
const fit = (s: string): string => (Array.from(s).length > MAX_TOTAL ? `${Array.from(s).slice(0, MAX_TOTAL - 1).join("")}...` : s);

/** One alert: 2 to 4 short lines, the link on its own last line. */
export function alertText<K extends OwnerAlertKind>(kind: K, lang: Lang, data: AlertData[K]): string {
  const w = wordsOf(lang);
  if (kind === "needs_you") {
    const d = data as AlertData["needs_you"];
    const head = `${w.needsYou(d.reason ?? "needs_you")}`;
    const who = `${ltrIso(platformName(d.platform))}: ${userIso(cleanName(d.buyer) || "-")}`;
    const clip = clipBuyerText(d.text, lang);
    return fit([head, who, clip ? userIso(clip) : "", link(inboxPath(d.platform, d.channelType))].filter(Boolean).join("\n"));
  }
  if (kind === "order") {
    const d = data as AlertData["order"];
    const first = `${w.order} ${ltrIso(d.ref)}${d.platform ? ` (${ltrIso(platformName(d.platform))})` : ""}`;
    const product = cleanName(d.product, 80);
    const total = d.total ?? (d.amountMinor && d.amountMinor > 0 ? formatMoney(d.amountMinor, d.currency ?? "IQD", lang) : "");
    return fit(
      [first, product ? `${w.item}: ${userIso(product)}` : "", total ? `${w.total}: ${ltrIso(total)}` : "", link("/app/orders")]
        .filter(Boolean)
        .join("\n"),
    );
  }
  if (kind === "fault") {
    const d = data as AlertData["fault"];
    return fit([w.fault(ltrIso(platformName(d.platform))), w.faultAsk, link("/app/settings")].join("\n"));
  }
  const d = data as AlertData["plan"];
  const name = userIso(cleanName(d.planName, 80));
  const line = d.phase === "ENDED" ? w.planEnded(name) : w.planSoon(name, d.when ?? "");
  return fit([line, link(d.path.startsWith("/") ? d.path : "/app/billing")].join("\n"));
}

/** The line sent when the daily cap is reached: one only. */
export function moreWaiting(lang: Lang): string {
  return `${wordsOf(lang).more}\n${link("/app")}`;
}

export function linkedText(lang: Lang, botUsername: string): string {
  return wordsOf(lang).linked(ltrIso(botUsername ? `@${botUsername}` : "Telegram"));
}
export const invalidText = (lang: Lang): string => wordsOf(lang).invalid;
export const stoppedText = (lang: Lang): string => wordsOf(lang).stopped;
export const movedText = (lang: Lang): string => wordsOf(lang).moved;
export const ownerChatHelp = (lang: Lang): string => wordsOf(lang).help;

// ---- Order buttons on the new-order alert (words only; the keyboard is in order-buttons-view.ts). ----

export type OrderStatusWord = "NEW" | "CONFIRMED" | "SENT" | "DELIVERED" | "RETURNED" | "CANCELLED";

export type OrderWords = {
  accept: string;
  completed: string;
  review: string;
  out: string;
  back: string;
  ownerOnly: string;
  saved: string;
  already: string;
  notPossible: string;
  notFound: string;
  sizeNotFound: string;
  off: string;
  status: string;
  /** The same words as the orders page (dict.orders.status). */
  statuses: Record<OrderStatusWord, string>;
};

const ORDER_W: Record<Lang, OrderWords> = {
  en: {
    accept: "Accept",
    completed: "Mark completed",
    review: "Needs review",
    out: "Out of stock",
    back: "Back in stock",
    ownerOnly: "These buttons are for the shop owner only.",
    saved: "Saved.",
    already: "Already done.",
    notPossible: "That is not possible now.",
    notFound: "Order not found.",
    sizeNotFound: "Size not found.",
    off: "The buttons are off.",
    status: "Status",
    statuses: { NEW: "New", CONFIRMED: "Confirmed", SENT: "Sent", DELIVERED: "Delivered", RETURNED: "Returned", CANCELLED: "Canceled" },
  },
  ckb: {
    accept: "وەرگرتن",
    completed: "تەواو بوو",
    review: "پێداچوونەوەی دەوێت",
    out: "نەماوە",
    back: "هاتەوە",
    ownerOnly: "ئەم دوگمانە تەنها بۆ خاوەنی فرۆشگایە.",
    saved: "پاشەکەوت کرا.",
    already: "پێشتر کراوە.",
    notPossible: "ئێستا ئەمە ناکرێت.",
    notFound: "داواکارییەکە نەدۆزرایەوە.",
    sizeNotFound: "قیاسەکە نەدۆزرایەوە.",
    off: "دوگمەکان کوژێنراونەتەوە.",
    status: "دۆخ",
    statuses: { NEW: "نوێ", CONFIRMED: "پشتڕاستکراوە", SENT: "نێردراوە", DELIVERED: "گەیەندراوە", RETURNED: "گەڕاوەتەوە", CANCELLED: "هەڵوەشاوە" },
  },
  ar: {
    accept: "قبول",
    completed: "تم التسليم",
    review: "يحتاج مراجعة",
    out: "نفد",
    back: "متوفر من جديد",
    ownerOnly: "هذه الأزرار لصاحب المتجر فقط.",
    saved: "تم الحفظ.",
    already: "تم ذلك من قبل.",
    notPossible: "لا يمكن ذلك الآن.",
    notFound: "لم يتم العثور على الطلب.",
    sizeNotFound: "لم يتم العثور على المقاس.",
    off: "الأزرار متوقفة.",
    status: "الحالة",
    statuses: { NEW: "جديد", CONFIRMED: "مؤكد", SENT: "تم الإرسال", DELIVERED: "تم التسليم", RETURNED: "مرتجع", CANCELLED: "ملغي" },
  },
};

export const orderWords = (lang: Lang): OrderWords => ORDER_W[lang] ?? ORDER_W.ckb;

/** The line under the alert after a tap: where the order stands now. */
export function stateLine(lang: Lang, status: OrderStatusWord): string {
  const w = orderWords(lang);
  return `${w.status}: ${w.statuses[status]}`;
}

/** The marker line written into the order note. The status does not change and the buyer is not messaged. */
export const reviewMark = (lang: Lang): string => `[${orderWords(lang).review}]`;
/** Every language's marker: a note that has any of them is already marked. */
export const REVIEW_MARKS: string[] = (["en", "ckb", "ar"] as const).map(reviewMark);

/** The stock line: sold out or back, with the size when one size is meant. */
export function stockLine(lang: Lang, soldOut: boolean, size?: string | null): string {
  const w = orderWords(lang);
  const name = cleanName(size);
  return `${soldOut ? w.out : w.back}${name ? `: ${userIso(name)}` : ""}`;
}
