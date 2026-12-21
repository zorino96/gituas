// Telegram Business mode words (the Telegram page card and its server action). Client-safe, no server imports.
// Style of telegram-chat.ts: one object per language; `ckb` and `ar` are annotated with the type of `en`, so a missing key fails tsc.
// Latin names (BotFather, Telegram Business, Chatbots) stay as Telegram shows them; the page puts them in their own element.
import type { Lang } from "./lang";

export type TelegramBusinessWords = {
  title: string;
  intro: string;
  loading: string;
  /** The line shown when the state could not be read (the table is not applied, or the database is busy). */
  unavailable: string;
  noBot: string;
  statusTitle: string;
  notConnected: string;
  connected: string;
  /** "Answering" and "not answering" for the whole bot in business chats. */
  answering: string;
  notAnswering: string;
  automationOff: string;
  connectionOff: string;
  cannotReply: string;
  rightsTitle: string;
  rights: { can_reply: string; can_read_messages: string; can_delete_sent_messages: string; can_delete_all_messages: string; can_manage_stories: string };
  noRights: string;
  storiesOn: string;
  storiesOff: string;
  stepsTitle: string;
  steps: string[];
  switchTitle: string;
  switchHint: string;
  premiumNote: string;
  restNote: string;
  refresh: string;
  errors: { signIn: string; shopOnly: string; notAllowed: string; off: string };
};

const en: TelegramBusinessWords = {
  title: "Business mode",
  intro: "The bot can answer inside your own Telegram account, in your chats with buyers, as you. When you type an answer yourself, the bot rests in that chat for 30 minutes.",
  loading: "Reading the connection...",
  unavailable: "The connection could not be read right now. Try again in a moment.",
  noBot: "Connect your bot first, then come back here.",
  statusTitle: "Connection",
  notConnected: "Not connected yet. Follow the steps below.",
  connected: "Connected to your Telegram account.",
  answering: "The bot is answering your business chats.",
  notAnswering: "The bot is not answering your business chats.",
  automationOff: "Automatic answers are switched off for the shop.",
  connectionOff: "The chatbot is switched off in your Telegram settings.",
  cannotReply: "The bot has no right to reply. Give it the right to reply in Telegram.",
  rightsTitle: "What the bot may do",
  rights: {
    can_reply: "Reply to chats",
    can_read_messages: "Read messages",
    can_delete_sent_messages: "Delete its own messages",
    can_delete_all_messages: "Delete any message",
    can_manage_stories: "Post stories",
  },
  noRights: "No rights are given yet.",
  storiesOn: "The bot may post stories from your account. Ask for one in the chat.",
  storiesOff: "Stories need the right to manage stories. Give it in Telegram and it works from the next story.",
  stepsTitle: "How to connect it",
  steps: [
    "Open Telegram, then Settings, then Telegram Business, then Chatbots.",
    "Type the username of your bot and add it.",
    "Choose the chats the bot may answer (all chats, or only the ones you pick).",
    "Give it the right to reply. Add the right to manage stories only if you want story posts.",
    "Write to yourself from another account to test. The answer arrives in your own chat.",
  ],
  switchTitle: "The switch",
  switchHint: "The on and off switch is in Telegram, in the same Chatbots screen. Switch the bot off there and it stops answering at once. Automatic answers for the whole shop are switched in the Gituas settings.",
  premiumNote: "Telegram may ask for Telegram Premium on your account to use Business features. Check this in your Telegram settings.",
  restNote: "When you answer a buyer yourself in the Telegram app, the bot rests in that chat for 30 minutes.",
  refresh: "Check again",
  errors: {
    signIn: "Sign in again.",
    shopOnly: "Business mode is for shops.",
    notAllowed: "You are not allowed to see this.",
    off: "Business mode is not available.",
  },
};

const ckb: TelegramBusinessWords = {
  title: "دۆخی Business",
  intro: "بۆتەکە دەتوانێت لە ناو هەژمارە تایبەتییەکەی تێلێگرامی خۆتدا، لە گفتوگۆکانت لەگەڵ کڕیاران، وەک تۆ وەڵام بداتەوە. کاتێک خۆت وەڵامێک دەنووسیت، بۆتەکە ٣٠ خولەک لەو گفتوگۆیەدا دەحەسێتەوە.",
  loading: "پەیوەندییەکە دەخوێندرێتەوە...",
  unavailable: "ئێستا نەتوانرا پەیوەندییەکە بخوێندرێتەوە. دوای کەمێک دووبارە هەوڵ بدەرەوە.",
  noBot: "سەرەتا بۆتەکەت پەیوەست بکە، پاشان بگەڕێوە ئێرە.",
  statusTitle: "پەیوەندی",
  notConnected: "هێشتا پەیوەست نەکراوە. هەنگاوەکانی خوارەوە بەجێبهێنە.",
  connected: "بە هەژماری تێلێگرامەکەتەوە پەیوەستە.",
  answering: "بۆتەکە وەڵامی گفتوگۆکانی Business دەداتەوە.",
  notAnswering: "بۆتەکە وەڵامی گفتوگۆکانی Business نادات.",
  automationOff: "وەڵامی خۆکار بۆ فرۆشگاکە کوژێندراوەتەوە.",
  connectionOff: "چاتبۆتەکە لە ڕێکخستنەکانی تێلێگرامەکەتدا کوژێندراوەتەوە.",
  cannotReply: "بۆتەکە مافی وەڵامدانەوەی نییە. لە تێلێگرام مافی وەڵامدانەوەی پێ بدە.",
  rightsTitle: "بۆتەکە چی دەتوانێت بیکات",
  rights: {
    can_reply: "وەڵامدانەوەی گفتوگۆکان",
    can_read_messages: "خوێندنەوەی نامەکان",
    can_delete_sent_messages: "سڕینەوەی نامەکانی خۆی",
    can_delete_all_messages: "سڕینەوەی هەر نامەیەک",
    can_manage_stories: "بڵاوکردنەوەی ستۆری",
  },
  noRights: "هێشتا هیچ مافێک نەدراوە.",
  storiesOn: "بۆتەکە دەتوانێت لە هەژمارەکەتەوە ستۆری بڵاوبکاتەوە. لە چاتدا داوای بکە.",
  storiesOff: "ستۆری مافی بەڕێوەبردنی ستۆری دەوێت. لە تێلێگرام بیدە، لە ستۆری داهاتووەوە کار دەکات.",
  stepsTitle: "چۆن پەیوەستی بکەیت",
  steps: [
    "تێلێگرام بکەرەوە، پاشان Settings، پاشان Telegram Business، پاشان Chatbots.",
    "ناوی بەکارهێنەری بۆتەکەت بنووسە و زیادی بکە.",
    "ئەو گفتوگۆیانە هەڵبژێرە کە بۆتەکە دەتوانێت وەڵامیان بداتەوە (هەموو گفتوگۆکان، یان تەنها ئەوانەی خۆت دیاریان دەکەیت).",
    "مافی وەڵامدانەوەی پێ بدە. مافی بەڕێوەبردنی ستۆری تەنها ئەگەر ستۆریت دەوێت.",
    "لە هەژمارێکی دیکەوە بۆ خۆت بنووسە بۆ تاقیکردنەوە. وەڵامەکە لە گفتوگۆی خۆتدا دێت.",
  ],
  switchTitle: "گۆڕەکە",
  switchHint: "گۆڕی کردنەوە و کوژاندنەوە لە تێلێگرامە، لە هەمان شاشەی Chatbots. لەوێ بۆتەکە بکوژێنەوە و یەکسەر دەوەستێت. وەڵامی خۆکار بۆ هەموو فرۆشگاکە لە ڕێکخستنەکانی گیتواس دەگۆڕدرێت.",
  premiumNote: "لەوانەیە تێلێگرام Telegram Premium لە هەژمارەکەتدا بوێت بۆ بەکارهێنانی تایبەتمەندییەکانی Business. لە ڕێکخستنەکانی تێلێگرامدا بیپشکنە.",
  restNote: "کاتێک خۆت لە ئەپی تێلێگرام وەڵامی کڕیارێک دەدەیتەوە، بۆتەکە ٣٠ خولەک لەو گفتوگۆیەدا دەحەسێتەوە.",
  refresh: "دووبارە بپشکنە",
  errors: {
    signIn: "دووبارە بچۆ ژوورەوە.",
    shopOnly: "دۆخی Business بۆ فرۆشگایە.",
    notAllowed: "ڕێگەت پێنەدراوە ئەمە ببینیت.",
    off: "دۆخی Business بەردەست نییە.",
  },
};

const ar: TelegramBusinessWords = {
  title: "وضع Business",
  intro: "يستطيع البوت أن يردّ داخل حسابك الشخصي في تيليغرام، في محادثاتك مع الزبائن، باسمك. وعندما تكتب ردّاً بنفسك يرتاح البوت في تلك المحادثة 30 دقيقة.",
  loading: "جارٍ قراءة الربط...",
  unavailable: "تعذّرت قراءة الربط الآن. حاول مرة أخرى بعد قليل.",
  noBot: "اربط البوت أولاً ثم عد إلى هنا.",
  statusTitle: "الربط",
  notConnected: "لم يُربط بعد. اتبع الخطوات أدناه.",
  connected: "مربوط بحسابك في تيليغرام.",
  answering: "البوت يردّ على محادثاتك في Business.",
  notAnswering: "البوت لا يردّ على محادثاتك في Business.",
  automationOff: "الردود التلقائية متوقفة للمتجر.",
  connectionOff: "الشات بوت متوقف في إعدادات تيليغرام لديك.",
  cannotReply: "ليس للبوت حق الرد. امنحه حق الرد في تيليغرام.",
  rightsTitle: "ما يستطيع البوت فعله",
  rights: {
    can_reply: "الرد على المحادثات",
    can_read_messages: "قراءة الرسائل",
    can_delete_sent_messages: "حذف رسائله",
    can_delete_all_messages: "حذف أي رسالة",
    can_manage_stories: "نشر القصص",
  },
  noRights: "لم تُمنح أي حقوق بعد.",
  storiesOn: "يستطيع البوت نشر قصص من حسابك. اطلب ذلك في المحادثة.",
  storiesOff: "القصص تحتاج حق إدارة القصص. امنحه في تيليغرام فيعمل من القصة التالية.",
  stepsTitle: "كيف تربطه",
  steps: [
    "افتح تيليغرام ثم Settings ثم Telegram Business ثم Chatbots.",
    "اكتب اسم مستخدم البوت وأضفه.",
    "اختر المحادثات التي يستطيع البوت الرد عليها (كل المحادثات أو التي تحددها فقط).",
    "امنحه حق الرد. وأضف حق إدارة القصص فقط إذا أردت نشر قصص.",
    "اكتب لنفسك من حساب آخر للتجربة. يصل الرد في محادثتك أنت.",
  ],
  switchTitle: "المفتاح",
  switchHint: "مفتاح التشغيل والإيقاف في تيليغرام، في شاشة Chatbots نفسها. أوقف البوت هناك فيتوقف فوراً. أما الردود التلقائية للمتجر كله فتُضبط من إعدادات غيتواس.",
  premiumNote: "قد يطلب تيليغرام اشتراك Telegram Premium في حسابك لاستخدام ميزات Business. تحقق من ذلك في إعدادات تيليغرام.",
  restNote: "عندما تردّ على زبون بنفسك في تطبيق تيليغرام، يرتاح البوت في تلك المحادثة 30 دقيقة.",
  refresh: "تحقق مرة أخرى",
  errors: {
    signIn: "سجّل الدخول من جديد.",
    shopOnly: "وضع Business للمتاجر.",
    notAllowed: "غير مسموح لك برؤية هذا.",
    off: "وضع Business غير متاح.",
  },
};

export function telegramBusinessWords(lang: Lang): TelegramBusinessWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
