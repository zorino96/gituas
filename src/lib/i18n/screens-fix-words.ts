// Words for screens that used to stop or cut without saying so (orders, WhatsApp, Telegram, videos, links, uploads).
// Numbers are passed in already formatted for the language.
import type { Lang } from "./lang";
import { DAY_FULL, MONTH_FULL, uploadRefusal } from "@/lib/upload-words";

export interface ScreensFixWords {
  /** The orders list: every new and confirmed order is there, the finished ones only in part. */
  ordersShown: (shown: string, total: string) => string;
  ordersMore: string;
  /** WhatsApp and Telegram chat lists. */
  chatsShown: (shown: string, total: string) => string;
  noRecentChats: string;
  chatsMore: string;
  buttonsNotWithFile: string;
  videosShown: (shown: string, total: string) => string;
  videosMore: string;
  linkTooLong: (max: string) => string;
  uploadTooLarge: (mb: string) => string;
  /** Under the picker of the Publish screen, for a workspace with a smaller limit than 1 GB. */
  uploadHint: (mb: string) => string;
  /** Added for a workspace that pays nothing. */
  uploadPaidMore: string;
  /** The reply samples on Automation: the two fields, the count under each, and why a save was refused. */
  sampleField: Record<SampleField, string>;
  samplesCount: (lines: string, max: string, longest: string, chars: string) => string;
  tooManySamples: (field: string, lines: string, max: string) => string;
  sampleTooLong: (field: string, line: string, length: string, chars: string) => string;
  /** A platform refused because a permission is missing. */
  noPermission: string;
}

export type SampleField = "questions" | "thanks";

/** What one reply-sample field keeps: lines, and characters in a line. */
export const SAMPLES_MAX = 5;
export const SAMPLE_CHARS_MAX = 300;

export const SCREENS_FIX_WORDS: Record<Lang, ScreensFixWords> = {
  ckb: {
    ordersShown: (s, n) => `هەموو داواکارییە نوێ و پشتڕاستکراوەکان لێرەن. لە داواکارییەکانی تر (نێردراو، گەیەندراو، گەڕاوە، هەڵوەشاوە) تەنها ${s} دانەی نوێترین لە کۆی ${n} دەبینیت.`,
    ordersMore: "داواکارییە کۆنترەکان پیشان بدە",
    chatsShown: (s, n) => `${s} گفتوگۆ لە کۆی ${n} پیشان دراوە.`,
    noRecentChats: "لە ٣٠ ڕۆژی ڕابردوودا هیچ نامەیەک نەهاتووە.",
    chatsMore: "گفتوگۆ کۆنترەکان پیشان بدە",
    buttonsNotWithFile: "دوگمەکان لەگەڵ فایل نانێردرێن. تەنها فایلەکە و نووسینەکە دەنێردرێن. دوگمەکان لێرە دەمێننەوە و دوای ئەوە دەتوانیت بیاننێریت.",
    videosShown: (s, n) => `${s} ڤیدیۆی نوێترین لە کۆی ${n} پیشان دراوە.`,
    videosMore: "ڤیدیۆ کۆنترەکان پیشان بدە",
    linkTooLong: (max) => `ئەم ناونیشانە زۆر درێژە. زۆرترین ${max} پیت دەتوانرێت پاشەکەوت بکرێت.`,
    uploadTooLarge: (mb) => `فایلەکە زۆر گەورەیە. لێرە زۆرترین ${mb} MB دەتوانیت باربکەیت. فایلێکی بچووکتر یان کورتتر هەڵبژێرە.`,
    uploadHint: (mb) => `JPG, PNG, MP4 — تا ${mb} MB`,
    uploadPaidMore: "بە پلانێکی پارەدار دەتوانیت تا ١ گێگابایت باربکەیت.",
    sampleField: { questions: "وەڵامی پرسیارەکان", thanks: "وەڵامی سوپاس" },
    samplesCount: (l, max, longest, chars) => `${l} دێڕ لە ${max}. درێژترین دێڕ: ${longest} پیت لە ${chars}.`,
    tooManySamples: (f, l, max) => `پاشەکەوت نەکرا. ${f}: ${l} دێڕت نووسیوە، تەنها ${max} دێڕ هەڵدەگیرێت. چەند دێڕێک لابە و دووبارە پاشەکەوتی بکە.`,
    sampleTooLong: (f, line, length, chars) => `پاشەکەوت نەکرا. ${f}: دێڕی ${line} بریتییە لە ${length} پیت، زۆرترین ${chars} پیتە. کورتی بکەرەوە و دووبارە پاشەکەوتی بکە.`,
    noPermission: "پلاتفۆرمەکە ڕێگەی نەدا، چونکە مۆڵەتێک کەمە. لە ڕێکخستنەکان دووبارە بیبەستەرەوە و هەموو مۆڵەتەکانی بدە.",
  },
  ar: {
    ordersShown: (s, n) => `كل الطلبات الجديدة والمؤكدة هنا. من الطلبات الأخرى (المرسلة والمسلّمة والمرتجعة والملغاة) يظهر أحدث ${s} من أصل ${n}.`,
    ordersMore: "عرض الطلبات الأقدم",
    chatsShown: (s, n) => `تظهر ${s} محادثة من أصل ${n}.`,
    noRecentChats: "لا توجد رسائل خلال آخر ٣٠ يومًا.",
    chatsMore: "عرض المحادثات الأقدم",
    buttonsNotWithFile: "لا تُرسل الأزرار مع ملف. سيُرسل الملف والنص فقط، وتبقى الأزرار هنا لترسلها بعد ذلك.",
    videosShown: (s, n) => `يظهر أحدث ${s} من أصل ${n} فيديو.`,
    videosMore: "عرض الفيديوهات الأقدم",
    linkTooLong: (max) => `هذا العنوان طويل جدًا. يمكن حفظ ${max} حرف على الأكثر.`,
    uploadTooLarge: (mb) => `الملف كبير جدًا. أقصى ما يمكن رفعه هنا ${mb} MB. اختر ملفًا أصغر أو أقصر.`,
    uploadHint: (mb) => `JPG, PNG, MP4 — حتى ${mb} MB`,
    uploadPaidMore: "مع خطة مدفوعة يمكنك رفع حتى ١ غيغابايت.",
    sampleField: { questions: "نماذج الرد على الأسئلة", thanks: "نماذج الشكر" },
    samplesCount: (l, max, longest, chars) => `الأسطر: ${l} من ${max}. أطول سطر: ${longest} من ${chars} حرف.`,
    tooManySamples: (f, l, max) => `لم يتم الحفظ. ${f}: كتبت ${l} أسطر ولا يُحفظ أكثر من ${max}. احذف بعض الأسطر ثم احفظ من جديد.`,
    sampleTooLong: (f, line, length, chars) => `لم يتم الحفظ. ${f}: السطر ${line} طوله ${length} حرفًا والحد الأقصى ${chars}. اختصره ثم احفظ من جديد.`,
    noPermission: "رفضت المنصة الطلب لأن إذنًا ناقص. أعد ربط الحساب من الإعدادات ووافق على كل الأذونات.",
  },
  en: {
    ordersShown: (s, n) => `All new and confirmed orders are here. Of the other orders (sent, delivered, returned, canceled), the newest ${s} of ${n} are shown.`,
    ordersMore: "Show older orders",
    chatsShown: (s, n) => `Showing ${s} of ${n} chats.`,
    noRecentChats: "No messages in the last 30 days.",
    chatsMore: "Show older chats",
    buttonsNotWithFile: "Buttons cannot go with a file. Only the file and your text will be sent. The buttons stay here, so you can send them afterwards.",
    videosShown: (s, n) => `Showing the newest ${s} of ${n} videos.`,
    videosMore: "Show older videos",
    linkTooLong: (max) => `This address is too long. At most ${max} characters can be saved.`,
    uploadTooLarge: (mb) => `This file is too large. The most you can upload here is ${mb} MB. Choose a smaller or shorter file.`,
    uploadHint: (mb) => `JPG, PNG, MP4 — up to ${mb} MB`,
    uploadPaidMore: "With a paid plan you can upload up to 1 GB.",
    sampleField: { questions: "Replies to questions", thanks: "Thank-you replies" },
    samplesCount: (l, max, longest, chars) => `${l} of ${max} lines. Longest line: ${longest} of ${chars} characters.`,
    tooManySamples: (f, l, max) => `Not saved. ${f}: you wrote ${l} lines and only ${max} can be kept. Remove some lines and save again.`,
    sampleTooLong: (f, line, length, chars) => `Not saved. ${f}: line ${line} has ${length} characters and the most is ${chars}. Shorten it and save again.`,
    noPermission: "The platform did not allow this because a permission is missing. Connect the account again in Settings and allow every permission.",
  },
};

const fmtN = (lang: Lang, n: number): string => (lang === "en" ? String(n) : String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]));

/** The lines of a sample field as they would be stored (trimmed, empty ones dropped), with the number each has on screen. */
const sampleLines = (xs: readonly string[]) =>
  xs.map((s, i) => ({ at: i + 1, length: Array.from(s.trim()).length })).filter((l) => l.length > 0);

/** The count shown under a sample field. */
export function samplesCount(lang: Lang, xs: readonly string[]): { text: string; over: boolean } {
  const lines = sampleLines(xs);
  const longest = Math.max(0, ...lines.map((l) => l.length));
  return {
    text: SCREENS_FIX_WORDS[lang].samplesCount(fmtN(lang, lines.length), fmtN(lang, SAMPLES_MAX), fmtN(lang, longest), fmtN(lang, SAMPLE_CHARS_MAX)),
    over: lines.length > SAMPLES_MAX || longest > SAMPLE_CHARS_MAX,
  };
}

/** Why these samples cannot be saved whole, or null. Nothing is ever cut to fit. */
export function sampleProblem(lang: Lang, field: SampleField, xs: readonly string[]): string | null {
  const w = SCREENS_FIX_WORDS[lang];
  const lines = sampleLines(xs);
  if (lines.length > SAMPLES_MAX) return w.tooManySamples(w.sampleField[field], fmtN(lang, lines.length), fmtN(lang, SAMPLES_MAX));
  const long = lines.find((l) => l.length > SAMPLE_CHARS_MAX);
  return long ? w.sampleTooLong(w.sampleField[field], fmtN(lang, long.at), fmtN(lang, long.length), fmtN(lang, SAMPLE_CHARS_MAX)) : null;
}

/** The upload route's refusal for a file over the limit: the real limit and what to do. */
export function tooLargeWords(lang: Lang, maxBytes: number, free: boolean): string {
  const w = SCREENS_FIX_WORDS[lang];
  const text = w.uploadTooLarge(fmtN(lang, Math.floor(maxBytes / (1024 * 1024))));
  return free ? `${text} ${w.uploadPaidMore}` : text;
}

/** The reason an upload was refused, as the upload route worded it; null for anything else (the screen keeps its own line). */
export function uploadReason(err: unknown, lang: Lang): string | null {
  const message = err instanceof Error ? err.message : "";
  if (message && (message === uploadRefusal(DAY_FULL, lang) || message === uploadRefusal(MONTH_FULL, lang))) return message;
  // The too-large sentence up to its number.
  const start = SCREENS_FIX_WORDS[lang].uploadTooLarge("#").split("#")[0];
  return message.startsWith(start) ? message : null;
}
