// Words of the Telegram part of the Publish page (en, ckb, ar). Client-safe: no server imports.
// The refusals mirror what telegramProblem (src/lib/merchant/telegram-rules.ts) says in English on the server.
import type { Lang } from "./lang";

export type PublishWords = {
  /** The platform's name in the composer: a channel, not a person's chat. */
  name: string;
  noChannel: string;
  addChannel: string;
  notAdmin: string;
  pickChannels: string;
  maxChannels: (n: number) => string;
  storyNo: string;
  blockPickChannel: string;
  limits: string;
  options: {
    title: string;
    silent: string;
    silentHint: string;
    protect: string;
    protectHint: string;
    pin: string;
    pinHint: string;
    noPreview: string;
    noPreviewHint: string;
    split: string;
    splitHint: string;
  };
  problems: {
    textLong: (n: number, max: number) => string;
    captionLong: (n: number, max: number) => string;
    splitLong: (n: number, max: number) => string;
    videoBig: (max: number, actual: number) => string;
    albumMax: (max: number, n: number) => string;
  };
  counter: (n: number, max: number) => string;
};

const en: PublishWords = {
  name: "Telegram channel",
  noChannel: "No channel yet.",
  addChannel: "Add a channel",
  notAdmin: "The bot is not an admin here",
  pickChannels: "Which channels?",
  maxChannels: (n) => `Up to ${n} channels in one post.`,
  storyNo: "Telegram has no stories for bots.",
  blockPickChannel: "Pick at least one Telegram channel.",
  limits: "Text up to 4096 characters. Under a picture or video the text is up to 1024. An album is 2 to 10 files. A video is up to 50 MB.",
  options: {
    title: "Telegram options",
    silent: "Send without sound",
    silentHint: "Members get the post but no notification sound.",
    protect: "Protect content",
    protectHint: "Members cannot forward or save the post.",
    pin: "Pin the post",
    pinHint: "The post stays at the top of the channel.",
    noPreview: "Turn off the link preview",
    noPreviewHint: "Links in a text post show no small card.",
    split: "Send the long text as a second message",
    splitHint: "The files go first without text, then the full text (up to 4096 characters) as its own message.",
  },
  problems: {
    textLong: (n, max) => `A Telegram text is at most ${max} characters: this one is ${n}. Shorten it.`,
    captionLong: (n, max) => `A text under a picture or video is at most ${max} characters: this one is ${n}. Shorten it, or send the text as a second message.`,
    splitLong: (n, max) => `Even as its own message a Telegram text is at most ${max} characters: this one is ${n}. Shorten it.`,
    videoBig: (max, actual) => `A video is at most ${max} MB on Telegram: this one is ${actual} MB. Use a shorter or smaller video.`,
    albumMax: (max, n) => `An album holds at most ${max} files: you gave ${n}.`,
  },
  counter: (n, max) => `${n} / ${max}`,
};

const ckb: PublishWords = {
  name: "کەناڵی تێلێگرام",
  noChannel: "هێشتا هیچ کەناڵێک نییە.",
  addChannel: "کەناڵێک زیاد بکە",
  notAdmin: "بۆت لێرە ئەدمین نییە",
  pickChannels: "بۆ کام کەناڵەکان؟",
  maxChannels: (n) => `تا ${n} کەناڵ لە یەک پۆستدا.`,
  storyNo: "تێلێگرام بۆ بۆتەکان ستۆری نییە.",
  blockPickChannel: "لانی کەم یەک کەناڵی تێلێگرام هەڵبژێرە.",
  limits: "دەق تا 4096 پیت. لە ژێر وێنە یان ڤیدیۆدا دەق تا 1024 پیت. ئەلبوم 2 بۆ 10 فایل. ڤیدیۆ تا 50 مێگابایت.",
  options: {
    title: "هەڵبژاردنەکانی تێلێگرام",
    silent: "بێ دەنگ بنێرە",
    silentHint: "ئەندامان پۆستەکە وەردەگرن بەڵام دەنگی ئاگادارکردنەوە نییە.",
    protect: "ناوەڕۆک بپارێزە",
    protectHint: "ئەندامان ناتوانن پۆستەکە فۆروارد بکەن یان پاشەکەوتی بکەن.",
    pin: "پۆستەکە بچەسپێنە",
    pinHint: "پۆستەکە لە سەرەوەی کەناڵ دەمێنێتەوە.",
    noPreview: "پێشبینینی لینک بکوژێنەوە",
    noPreviewHint: "لینکەکانی ناو پۆستی دەق کارتی بچووک نیشان نادەن.",
    split: "دەقە درێژەکە وەک نامەی دووەم بنێرە",
    splitHint: "سەرەتا فایلەکان بێ دەق دەچن، پاشان دەقی تەواو (تا 4096 پیت) وەک نامەیەکی جیا.",
  },
  problems: {
    textLong: (n, max) => `دەقی تێلێگرام زۆرترین ${max} پیتە: ئەمە ${n}ە. کورتی بکەوە.`,
    captionLong: (n, max) => `دەقی ژێر وێنە یان ڤیدیۆ زۆرترین ${max} پیتە: ئەمە ${n}ە. کورتی بکەوە، یان دەقەکە وەک نامەی دووەم بنێرە.`,
    splitLong: (n, max) => `تەنانەت وەک نامەی جیاش دەقی تێلێگرام زۆرترین ${max} پیتە: ئەمە ${n}ە. کورتی بکەوە.`,
    videoBig: (max, actual) => `ڤیدیۆ لە تێلێگرام زۆرترین ${max} مێگابایتە: ئەمە ${actual} مێگابایتە. ڤیدیۆیەکی کورتتر یان بچووکتر بەکاربهێنە.`,
    albumMax: (max, n) => `ئەلبوم زۆرترین ${max} فایل دەگرێت: تۆ ${n}ت داوە.`,
  },
  counter: (n, max) => `${n} / ${max}`,
};

const ar: PublishWords = {
  name: "قناة تيليغرام",
  noChannel: "لا توجد قناة بعد.",
  addChannel: "إضافة قناة",
  notAdmin: "البوت ليس مشرفاً هنا",
  pickChannels: "أي قنوات؟",
  maxChannels: (n) => `حتى ${n} قنوات في منشور واحد.`,
  storyNo: "تيليغرام لا يوفّر قصصاً للبوتات.",
  blockPickChannel: "اختر قناة تيليغرام واحدة على الأقل.",
  limits: "النص حتى 4096 حرفاً. تحت الصورة أو الفيديو حتى 1024 حرفاً. الألبوم من 2 إلى 10 ملفات. الفيديو حتى 50 ميغابايت.",
  options: {
    title: "خيارات تيليغرام",
    silent: "إرسال بدون صوت",
    silentHint: "يصل المنشور للأعضاء دون صوت إشعار.",
    protect: "حماية المحتوى",
    protectHint: "لا يستطيع الأعضاء إعادة توجيه المنشور أو حفظه.",
    pin: "تثبيت المنشور",
    pinHint: "يبقى المنشور في أعلى القناة.",
    noPreview: "إيقاف معاينة الرابط",
    noPreviewHint: "الروابط في منشور نصي لا تعرض بطاقة صغيرة.",
    split: "إرسال النص الطويل كرسالة ثانية",
    splitHint: "تُرسل الملفات أولاً بلا نص، ثم النص الكامل (حتى 4096 حرفاً) كرسالة مستقلة.",
  },
  problems: {
    textLong: (n, max) => `نص تيليغرام لا يتجاوز ${max} حرفاً: هذا النص ${n}. اختصره.`,
    captionLong: (n, max) => `النص تحت الصورة أو الفيديو لا يتجاوز ${max} حرفاً: هذا النص ${n}. اختصره، أو أرسل النص كرسالة ثانية.`,
    splitLong: (n, max) => `حتى كرسالة مستقلة لا يتجاوز نص تيليغرام ${max} حرفاً: هذا النص ${n}. اختصره.`,
    videoBig: (max, actual) => `الفيديو في تيليغرام لا يتجاوز ${max} ميغابايت: هذا ${actual} ميغابايت. استخدم فيديو أقصر أو أصغر.`,
    albumMax: (max, n) => `الألبوم يتسع لـ ${max} ملفات على الأكثر: أعطيت ${n}.`,
  },
  counter: (n, max) => `${n} / ${max}`,
};

export function telegramPublishWords(lang: Lang): PublishWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
