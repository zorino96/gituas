// Words of the Telegram page assembly (en, ckb, ar): the health strip, the "paste a new token" form, the Settings row and the Today tile.
// Client-safe: no server imports. The state keys match BotState in src/lib/telegram/health.ts.
import type { Lang } from "./lang";

export type PageStateKey = "ok" | "token_revoked" | "webhook_missing" | "webhook_other" | "errors" | "off";

export type TelegramPageWords = {
  healthTitle: string;
  state: Record<PageStateKey, string>;
  hint: Record<PageStateKey, string>;
  newTokenLabel: string;
  reconnect: string;
  reconnecting: string;
  reconnected: string;
  sectionFailed: string;
  askOwner: string;
  settings: { name: string; notConnected: string; open: string; connect: string; disconnectFailed: string };
  today: { needYou: string };
};

const en: TelegramPageWords = {
  healthTitle: "Connection",
  state: {
    ok: "Working",
    token_revoked: "Token no longer valid",
    webhook_missing: "Not receiving messages",
    webhook_other: "Not receiving messages",
    errors: "Telegram reported errors",
    off: "Not available",
  },
  hint: {
    ok: "Your Telegram bot is connected and receives messages.",
    token_revoked: "Telegram no longer accepts this bot's token. Paste a new token from BotFather to reconnect.",
    webhook_missing: "Gituas reconnects the bot by itself within the hour. Nothing else to do.",
    webhook_other: "Gituas reconnects the bot by itself within the hour. Nothing else to do.",
    errors: "Telegram could not deliver some messages to Gituas lately. This usually fixes itself.",
    off: "",
  },
  newTokenLabel: "New bot token",
  reconnect: "Reconnect",
  reconnecting: "Reconnecting...",
  reconnected: "Reconnected.",
  sectionFailed: "This part could not be loaded. Reload the page in a minute.",
  askOwner: "Only the owner or an admin of the shop can connect the Telegram bot.",
  settings: {
    name: "Telegram",
    notConnected: "Not connected",
    open: "Open Telegram page",
    connect: "Connect",
    disconnectFailed: "Could not disconnect. Try again.",
  },
  today: { needYou: "Telegram chats that need you" },
};

const ckb: TelegramPageWords = {
  healthTitle: "پەیوەندی بۆتەکە",
  state: {
    ok: "کار دەکات",
    token_revoked: "تۆکن چیتر دروست نییە",
    webhook_missing: "نامە وەرناگرێت",
    webhook_other: "نامە وەرناگرێت",
    errors: "تێلێگرام هەڵەی ڕاپۆرت کردووە",
    off: "بەردەست نییە",
  },
  hint: {
    ok: "بۆتی تێلێگرامت بەستراوەتەوە و نامە وەردەگرێت.",
    token_revoked: "تێلێگرام چیتر تۆکنی ئەم بۆتە قبوڵ ناکات. تۆکنێکی نوێ لە BotFather وەربگرە و لێرە دایبنێ.",
    webhook_missing: "گیتواس خۆی لە ماوەی کاتژمێرێکدا بۆتەکە دووبارە دەبەستێتەوە. هیچی تر پێویست نییە.",
    webhook_other: "گیتواس خۆی لە ماوەی کاتژمێرێکدا بۆتەکە دووبارە دەبەستێتەوە. هیچی تر پێویست نییە.",
    errors: "تێلێگرام لەم دواییەدا نەیتوانیوە هەندێک نامە بگەیەنێتە گیتواس. زۆربەی کات خۆی چاک دەبێتەوە.",
    off: "",
  },
  newTokenLabel: "تۆکنی نوێی بۆت",
  reconnect: "دووبارە ببەستەوە",
  reconnecting: "دەبەسترێتەوە...",
  reconnected: "دووبارە بەسترایەوە.",
  sectionFailed: "ئەم بەشە بار نەکرا. دوای کەمێک پەڕەکە نوێ بکەرەوە.",
  askOwner: "تەنها خاوەن یان بەڕێوەبەری فرۆشگاکە دەتوانێت بۆتی تێلێگرام ببەستێتەوە.",
  settings: {
    name: "تێلێگرام",
    notConnected: "نەبەستراوە",
    open: "کردنەوەی پەڕەی تێلێگرام",
    connect: "بەستنەوە",
    disconnectFailed: "نەپچڕا. دووبارە هەوڵ بدەرەوە.",
  },
  today: { needYou: "چاتی تێلێگرام کە پێویستیان بە تۆیە" },
};

const ar: TelegramPageWords = {
  healthTitle: "حالة الاتصال",
  state: {
    ok: "يعمل",
    token_revoked: "الرمز لم يعد صالحاً",
    webhook_missing: "لا يستقبل الرسائل",
    webhook_other: "لا يستقبل الرسائل",
    errors: "أبلغ تيليغرام عن أخطاء",
    off: "غير متاح",
  },
  hint: {
    ok: "بوت تيليغرام مرتبط ويستقبل الرسائل.",
    token_revoked: "لم يعد تيليغرام يقبل رمز هذا البوت. الصق رمزاً جديداً من BotFather لإعادة الربط.",
    webhook_missing: "يعيد Gituas ربط البوت تلقائياً خلال ساعة. لا شيء آخر عليك فعله.",
    webhook_other: "يعيد Gituas ربط البوت تلقائياً خلال ساعة. لا شيء آخر عليك فعله.",
    errors: "تعذر على تيليغرام تسليم بعض الرسائل إلى Gituas مؤخراً. يُحل هذا عادةً من تلقاء نفسه.",
    off: "",
  },
  newTokenLabel: "رمز البوت الجديد",
  reconnect: "إعادة الربط",
  reconnecting: "جارٍ الربط...",
  reconnected: "تمت إعادة الربط.",
  sectionFailed: "تعذر تحميل هذا القسم. أعد تحميل الصفحة بعد دقيقة.",
  askOwner: "صاحب المتجر أو المشرف فقط يستطيع ربط بوت تيليغرام.",
  settings: {
    name: "تيليغرام",
    notConnected: "غير مرتبط",
    open: "فتح صفحة تيليغرام",
    connect: "ربط",
    disconnectFailed: "تعذر الفصل. حاول مرة أخرى.",
  },
  today: { needYou: "محادثات تيليغرام التي تحتاج إليك" },
};

export function telegramPageWords(lang: Lang): TelegramPageWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
