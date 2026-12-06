// Words for sending a picture or video in a message (G-6). Kept out of ckb.ts / ar.ts / en.ts so this feature does
// not touch the shared dictionaries. Keys are identical in all three languages.
// Strings that the screen passes through friendlyError() (src/app/app/format.ts) must not contain "rate", "limit",
// "outside", "window", "expired", "reconnect", "not connected" or a stand-alone 10; the 24-hour sentence comes from
// the shared dictionary (t.errors.window24h), not from here.
import type { Lang } from "./lang";

export const dmMediaCkb = {
  attach: "وێنە یان ڤیدیۆ",
  hint: "وێنە (JPEG یان PNG، تا 8 مێگابایت) یان ڤیدیۆ (تا 25 مێگابایت). بێ دەق دەنێردرێت؛ ئەگەر دەقیشت نووسیبێت، دوای وێنەکە دەنێردرێت.",
  remove: "لابردن",
  uploading: "بارکردن…",
  sending: "دەنێردرێت…",
  tooBig: (maxMb: number) => `فایلەکە لە ${maxMb} مێگابایت گەورەترە.`,
  badType: "ئەم جۆرە فایلە پشتگیری ناکرێت. وێنەی JPEG یان PNG، یان ڤیدیۆی MP4 بەکاربهێنە.",
  missing: "فایلەکە نەدۆزرایەوە. دووبارە بارکە.",
  failed: "فایلەکە نەنێردرا. دووبارە هەوڵ بدەرەوە.",
  uploadFailed: "بارکردنی فایلەکە سەرکەوتوو نەبوو.",
  textFailed: "وێنەکە نێردرا، بەڵام دەقەکە نەنێردرا.",
  sentLabel: "(وێنە یان ڤیدیۆ)",
};

export type DmMediaCopy = typeof dmMediaCkb;

export const dmMediaAr: DmMediaCopy = {
  attach: "صورة أو فيديو",
  hint: "صورة (JPEG أو PNG حتى 8 ميغابايت) أو فيديو (حتى 25 ميغابايت). تُرسل دون نص؛ وإن كتبتَ نصًا فيُرسل بعد الصورة.",
  remove: "إزالة",
  uploading: "جارٍ الرفع…",
  sending: "جارٍ الإرسال…",
  tooBig: (maxMb: number) => `الملف أكبر من ${maxMb} ميغابايت.`,
  badType: "نوع الملف غير مدعوم. استخدم صورة JPEG أو PNG أو فيديو MP4.",
  missing: "لم يُعثر على الملف. ارفعه مرة أخرى.",
  failed: "تعذّر إرسال الملف. حاول مرة أخرى.",
  uploadFailed: "فشل رفع الملف.",
  textFailed: "أُرسلت الصورة لكن النص لم يُرسل.",
  sentLabel: "(صورة أو فيديو)",
};

export const dmMediaEn: DmMediaCopy = {
  attach: "Photo or video",
  hint: "A photo (JPEG or PNG, up to 8 MB) or a video (up to 25 MB). It goes without text; if you also wrote a text, it follows the photo.",
  remove: "Remove",
  uploading: "Uploading…",
  sending: "Sending…",
  tooBig: (maxMb: number) => `The file is bigger than ${maxMb} MB.`,
  badType: "This file type is not supported. Use a JPEG or PNG photo, or an MP4 video.",
  missing: "The file was not found. Upload it again.",
  failed: "The file could not be sent. Try again.",
  uploadFailed: "The file could not be uploaded.",
  textFailed: "The photo was sent, but the text was not.",
  sentLabel: "(photo or video)",
};

export function dmMediaCopy(lang: Lang): DmMediaCopy {
  return lang === "ar" ? dmMediaAr : lang === "en" ? dmMediaEn : dmMediaCkb;
}

/** The plain sentence for one refusal of sendDmMedia (the 24-hour sentence is passed in: it lives in the shared dictionary). */
export function dmMediaError(reason: string, copy: DmMediaCopy, windowText: string, maxMb?: number): string {
  if (reason === "window") return windowText;
  if (reason === "too_big") return copy.tooBig(maxMb ?? 25);
  if (reason === "type") return copy.badType;
  if (reason === "missing" || reason === "bad_url" || reason === "no_media") return copy.missing;
  return copy.failed;
}
