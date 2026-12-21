// Words for sending a picture, video, file, buttons or a location to a Telegram buyer from the inbox (TP16), in en, ckb (Sorani) and ar.
// Client-safe: no server imports. The `en` object defines the type; ckb and ar are annotated with it, so a missing key fails tsc.
import type { Lang } from "./lang";

const en = {
  attach: "Picture, video or file",
  hint: "Picture (JPEG, PNG or WebP, up to 10 MB), video (MP4, up to 50 MB) or a PDF or text file (up to 12 MB). The text in the box under it becomes the caption (up to 1024 characters).",
  remove: "Remove",
  uploading: "Uploading...",
  sendFile: "Send file",
  sendButtons: "Send buttons",
  sendLocation: "Send shop location",
  sending: "Sending...",
  sent: "Sent.",
  captionLabel: "Caption or message text",
  captionPlaceholder: "Caption for the file, or the text above the buttons",
  linkTitleLabel: "Link button name",
  linkUrlLabel: "Link address (https)",
  buttonsHint: "The buyer sees the buttons under the message. A tap on a quick reply comes back as their question.",
  errors: {
    uploadFailed: "The file could not be uploaded.",
    badType: "This file type is not supported. Use a JPEG, PNG or WebP picture, an MP4 video or a PDF file.",
    tooBig: (maxMb: number) => `The file is bigger than ${maxMb} MB.`,
    missing: "The file was not found. Upload it again.",
    captionTooLong: (max: number) => `The caption is too long (up to ${max} characters).`,
    textTooLong: (max: number) => `The text is too long (up to ${max} characters).`,
    emptyText: "Write the text that goes above the buttons first.",
    badButtons: "The buttons are not valid. A link button needs a name and an https address.",
    noPin: "No shop location is saved yet.",
    badPin: "The shop location is not valid.",
    noBuyer: "This buyer has not written to the bot, so you cannot send to them.",
    notConnected: "Telegram is not connected.",
    nothing: "Pick a file, or pick buttons and write the text above them.",
    failed: "It was not sent. Try again.",
  },
};

export type TelegramSendWords = Omit<typeof en, "errors"> & {
  errors: {
    uploadFailed: string;
    badType: string;
    tooBig: (maxMb: number) => string;
    missing: string;
    captionTooLong: (max: number) => string;
    textTooLong: (max: number) => string;
    emptyText: string;
    badButtons: string;
    noPin: string;
    badPin: string;
    noBuyer: string;
    notConnected: string;
    nothing: string;
    failed: string;
  };
};

const ckb: TelegramSendWords = {
  attach: "وێنە، ڤیدیۆ یان فایل",
  hint: "وێنە (JPEG، PNG یان WebP، تا 10 مێگابایت)، ڤیدیۆ (MP4، تا 50 مێگابایت) یان فایلی PDF و دەق (تا 12 مێگابایت). دەقی خانەی ژێرەوە دەبێتە ژێرنووسی فایلەکە (تا 1024 پیت).",
  remove: "لابردن",
  uploading: "بارکردن...",
  sendFile: "ناردنی فایل",
  sendButtons: "ناردنی دوگمە",
  sendLocation: "ناردنی شوێنی فرۆشگا",
  sending: "دەنێردرێت...",
  sent: "نێردرا.",
  captionLabel: "ژێرنووس یان دەقی نامە",
  captionPlaceholder: "ژێرنووسی فایلەکە، یان دەقی سەرووی دوگمەکان",
  linkTitleLabel: "ناوی دوگمەی بەستەر",
  linkUrlLabel: "ناونیشانی بەستەر (https)",
  buttonsHint: "کڕیار دوگمەکان لە ژێر نامەکە دەبینێت. کاتێک دەستی لە دوگمەی وەڵامی خێرا دەدات، پرسیارەکەی دەگاتە نامەکانت.",
  errors: {
    uploadFailed: "بارکردنی فایلەکە سەرکەوتوو نەبوو.",
    badType: "ئەم جۆرە فایلە پشتگیری ناکرێت. وێنەی JPEG، PNG یان WebP، ڤیدیۆی MP4 یان فایلی PDF بەکاربهێنە.",
    tooBig: (maxMb: number) => `فایلەکە لە ${maxMb} مێگابایت گەورەترە.`,
    missing: "فایلەکە نەدۆزرایەوە. دووبارە بارکە.",
    captionTooLong: (max: number) => `ژێرنووس زۆر درێژە (تا ${max} پیت).`,
    textTooLong: (max: number) => `دەقەکە زۆر درێژە (تا ${max} پیت).`,
    emptyText: "سەرەتا دەقی سەرووی دوگمەکان بنووسە.",
    badButtons: "دوگمەکان دروست نین. دوگمەی بەستەر ناو و ناونیشانی https پێویستە.",
    noPin: "هێشتا شوێنی فرۆشگا پاشەکەوت نەکراوە.",
    badPin: "شوێنی فرۆشگا دروست نییە.",
    noBuyer: "ئەم کڕیارە هێشتا نامەی بۆ بۆتەکە نەناردووە، بۆیە ناتوانیت بۆی بنێریت.",
    notConnected: "تێلێگرام نەبەستراوەتەوە.",
    nothing: "فایلێک هەڵبژێرە، یان دوگمە هەڵبژێرە و دەقی سەرووی بنووسە.",
    failed: "نەنێردرا. دووبارە هەوڵ بدەرەوە.",
  },
};

const ar: TelegramSendWords = {
  attach: "صورة أو فيديو أو ملف",
  hint: "صورة (JPEG أو PNG أو WebP حتى 10 ميغابايت) أو فيديو (MP4 حتى 50 ميغابايت) أو ملف PDF أو نص (حتى 12 ميغابايت). النص في الخانة تحتها يصبح تعليقًا على الملف (حتى 1024 حرفًا).",
  remove: "إزالة",
  uploading: "جارٍ الرفع...",
  sendFile: "إرسال الملف",
  sendButtons: "إرسال الأزرار",
  sendLocation: "إرسال موقع المتجر",
  sending: "جارٍ الإرسال...",
  sent: "تم الإرسال.",
  captionLabel: "التعليق أو نص الرسالة",
  captionPlaceholder: "تعليق الملف، أو النص الذي يظهر فوق الأزرار",
  linkTitleLabel: "اسم زر الرابط",
  linkUrlLabel: "عنوان الرابط (https)",
  buttonsHint: "يرى المشتري الأزرار تحت الرسالة. عند الضغط على زر رد سريع يصلك سؤاله مباشرة.",
  errors: {
    uploadFailed: "فشل رفع الملف.",
    badType: "نوع الملف غير مدعوم. استخدم صورة JPEG أو PNG أو WebP، أو فيديو MP4، أو ملف PDF.",
    tooBig: (maxMb: number) => `الملف أكبر من ${maxMb} ميغابايت.`,
    missing: "لم يُعثر على الملف. ارفعه مرة أخرى.",
    captionTooLong: (max: number) => `التعليق طويل جدًا (حتى ${max} حرفًا).`,
    textTooLong: (max: number) => `النص طويل جدًا (حتى ${max} حرفًا).`,
    emptyText: "اكتب أولًا النص الذي يظهر فوق الأزرار.",
    badButtons: "الأزرار غير صالحة. زر الرابط يحتاج إلى اسم وعنوان https.",
    noPin: "لم يتم حفظ موقع المتجر بعد.",
    badPin: "موقع المتجر غير صالح.",
    noBuyer: "هذا المشتري لم يكتب للبوت بعد، لذلك لا يمكنك الإرسال إليه.",
    notConnected: "تيليجرام غير متصل.",
    nothing: "اختر ملفًا، أو اختر أزرارًا واكتب النص الذي يظهر فوقها.",
    failed: "لم يتم الإرسال. حاول مرة أخرى.",
  },
};

export function telegramSendWords(lang: Lang): TelegramSendWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
