// Words for sending a picture or video to a WhatsApp buyer (G-7). Kept out of wa.ckb.ts / wa.ar.ts / wa.en.ts so this feature does not
// touch the shared dictionaries. Keys are identical in all three languages.
// Strings that the screen passes through friendlyError() (src/app/app/format.ts) must not contain "rate", "limit", "outside",
// "window", "expired", "reconnect", "not connected" or a stand-alone 10; the closed-window, STOP and not-connected sentences come
// from the shared WhatsApp dictionary (t.wa.errors), not from here.
import type { Lang } from "./lang";

export const waMediaCkb = {
  attach: "وێنە یان ڤیدیۆ",
  hint: "وێنە (JPEG، PNG یان WebP، تا 5 مێگابایت) یان ڤیدیۆ (MP4، تا 16 مێگابایت). دەقی ناو خانەکە دەبێتە ژێرنووسی وێنەکە (تا 1024 پیت).",
  remove: "لابردن",
  uploading: "بارکردن…",
  sendMedia: "ناردنی وێنە",
  sendingMedia: "دەنێردرێت…",
  sent: "وێنەکە نێردرا.",
  tooBig: (maxMb: number) => `فایلەکە لە ${maxMb} مێگابایت گەورەترە.`,
  badType: "ئەم جۆرە فایلە پشتگیری ناکرێت. وێنەی JPEG یان PNG، یان ڤیدیۆی MP4 بەکاربهێنە.",
  missing: "فایلەکە نەدۆزرایەوە. دووبارە بارکە.",
  failed: "فایلەکە نەنێردرا. دووبارە هەوڵ بدەرەوە.",
  uploadFailed: "بارکردنی فایلەکە سەرکەوتوو نەبوو.",
  captionTooLong: (max: number) => `ژێرنووس زۆر درێژە (تا ${max} پیت).`,
  confirmCard: "وێنە یان ڤیدیۆ",
  captionLabel: "ژێرنووس",
};

export type WaMediaCopy = typeof waMediaCkb;

export const waMediaAr: WaMediaCopy = {
  attach: "صورة أو فيديو",
  hint: "صورة (JPEG أو PNG أو WebP حتى 5 ميغابايت) أو فيديو (MP4 حتى 16 ميغابايت). النص في الخانة يصبح تعليقًا على الصورة (حتى 1024 حرفًا).",
  remove: "إزالة",
  uploading: "جارٍ الرفع…",
  sendMedia: "إرسال الصورة",
  sendingMedia: "جارٍ الإرسال…",
  sent: "أُرسلت الصورة.",
  tooBig: (maxMb: number) => `الملف أكبر من ${maxMb} ميغابايت.`,
  badType: "نوع الملف غير مدعوم. استخدم صورة JPEG أو PNG أو فيديو MP4.",
  missing: "لم يُعثر على الملف. ارفعه مرة أخرى.",
  failed: "تعذّر إرسال الملف. حاول مرة أخرى.",
  uploadFailed: "فشل رفع الملف.",
  captionTooLong: (max: number) => `التعليق طويل جدًا (حتى ${max} حرفًا).`,
  confirmCard: "صورة أو فيديو",
  captionLabel: "التعليق",
};

export const waMediaEn: WaMediaCopy = {
  attach: "Photo or video",
  hint: "A photo (JPEG, PNG or WebP, up to 5 MB) or a video (MP4, up to 16 MB). The text in the box becomes the caption (up to 1024 characters).",
  remove: "Remove",
  uploading: "Uploading…",
  sendMedia: "Send photo",
  sendingMedia: "Sending…",
  sent: "The photo was sent.",
  tooBig: (maxMb: number) => `The file is bigger than ${maxMb} MB.`,
  badType: "This file type is not supported. Use a JPEG or PNG photo, or an MP4 video.",
  missing: "The file was not found. Upload it again.",
  failed: "The file could not be sent. Try again.",
  uploadFailed: "The file could not be uploaded.",
  captionTooLong: (max: number) => `The caption is too long (at most ${max} characters).`,
  confirmCard: "Photo or video",
  captionLabel: "Caption",
};

export function waMediaCopy(lang: Lang): WaMediaCopy {
  return lang === "ar" ? waMediaAr : lang === "en" ? waMediaEn : waMediaCkb;
}

/** The plain sentence for one refusal of sendWaMedia. The closed-window, STOP and not-connected sentences are passed in (shared dictionary). */
export function waMediaError(
  reason: string,
  copy: WaMediaCopy,
  shared: { outsideWindow: string; optedOut: string; notConnected: string },
  detail?: { maxMb?: number },
): string {
  switch (reason) {
    case "outside_window": return shared.outsideWindow;
    case "opted_out": return shared.optedOut;
    case "not_connected": return shared.notConnected;
    case "too_big": return copy.tooBig(detail?.maxMb ?? 16);
    case "type": return copy.badType;
    case "missing":
    case "bad_url":
    case "no_media": return copy.missing;
    case "caption_too_long": return copy.captionTooLong(1024);
    default: return copy.failed;
  }
}
