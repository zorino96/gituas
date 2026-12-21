// Words of the Telegram owner alerts (en, ckb, ar): the card on the Telegram page, the line in Settings and the Today tip.
// Client-safe: no server imports. The texts the bot itself sends live in src/lib/telegram/owner-alerts-text.ts.
// Plain words, no emoji, no price. Honest limits: the bot reaches only the chat that pressed Start, and only while the bot works.
import type { Lang } from "./lang";

export type AlertKindKey = "needs_you" | "order" | "fault" | "plan";

export type TelegramAlertsWords = {
  title: string;
  intro: string;
  /** Shown while no bot is connected yet. */
  connectFirst: string;
  stepsTitle: string;
  steps: [string, string, string];
  button: string;
  working: string;
  linkLabel: string;
  openTelegram: string;
  copy: string;
  copied: string;
  qrAlt: string;
  validFor: (minutes: number) => string;
  doNotShare: string;
  waiting: string;
  expired: string;
  linkedTitle: string;
  linkedHint: string;
  kindsTitle: string;
  kinds: Record<AlertKindKey, { label: string; hint: string }>;
  saved: string;
  unlink: string;
  unlinking: string;
  unlinkConfirm: string;
  unlinked: string;
  limits: string;
  errors: { signIn: string; notAllowed: string; shopOnly: string; noBot: string; failed: string };
  settings: { line: string; linked: string; notLinked: string; open: string };
  tip: { text: string; open: string; dismiss: string };
};

const en: TelegramAlertsWords = {
  title: "Get your shop's alerts on Telegram",
  intro: "Link your own Telegram to your shop's bot and the bot tells you, in a short message, when something needs you: a message waiting for you, a new order, a connected account that stopped working, or a plan that is about to end.",
  connectFirst: "Connect your Telegram bot first. Then you can get your shop's alerts here.",
  stepsTitle: "How to link it",
  steps: [
    "Press the button below to make your link. It works once.",
    "Open the link in Telegram, or scan the QR picture with your phone.",
    "Press Start in Telegram. This page then shows that alerts are on.",
  ],
  button: "Get alerts on my Telegram",
  working: "Making your link...",
  linkLabel: "Your link",
  openTelegram: "Open Telegram",
  copy: "Copy",
  copied: "Copied",
  qrAlt: "QR code of your one-time Telegram link",
  validFor: (m) => `Valid for ${m} minutes, one time only.`,
  doNotShare: "Open it yourself and do not share it: whoever opens it first receives the alerts.",
  waiting: "Waiting for you to press Start in Telegram...",
  expired: "The link ran out. Press the button again for a new one.",
  linkedTitle: "Alerts are on",
  linkedHint: "Your Telegram gets the alerts you leave ticked below. The bot never answers this chat as a buyer: to try the bot, write to it from another Telegram account.",
  kindsTitle: "Which alerts you get",
  kinds: {
    needs_you: { label: "A message is waiting for you", hint: "On any platform, when the bot leaves a buyer message for you." },
    order: { label: "A new order", hint: "Once for each new order." },
    fault: { label: "A connected account stopped working", hint: "When a token or permission needs to be connected again." },
    plan: { label: "Your plan is ending or has ended", hint: "A reminder before the end and a note when it ended." },
  },
  saved: "Saved.",
  unlink: "Switch off alerts",
  unlinking: "Switching off...",
  unlinkConfirm: "Stop sending alerts to this Telegram?",
  unlinked: "Alerts are off.",
  limits: "Alerts reach only the Telegram chat that pressed Start, and only while your bot works. The same alert is not sent twice within ten minutes, and the bot sends at most 60 alerts a day.",
  errors: {
    signIn: "Sign in again.",
    notAllowed: "You do not have the right to change this.",
    shopOnly: "This is only for shops.",
    noBot: "Connect a Telegram bot first.",
    failed: "It did not work. Try again.",
  },
  settings: { line: "Alerts on Telegram", linked: "Linked", notLinked: "Not linked", open: "Set up alerts" },
  tip: { text: "A chat is waiting for you. Get an alert on your own Telegram the next time one waits.", open: "Get alerts", dismiss: "Hide" },
};

const ckb: TelegramAlertsWords = {
  title: "ئاگادارییەکانی فرۆشگاکەت لە تێلێگرام وەربگرە",
  intro: "تێلێگرامی خۆت بە بۆتی فرۆشگاکەتەوە ببەستەرەوە، ئینجا بۆتەکە بە نامەیەکی کورت پێت دەڵێت کاتێک شتێک پێویستی بە تۆیە: نامەیەک چاوەڕێی تۆیە، داواکارییەکی نوێ، ئەکاونتێکی بەستراو ڕاوەستاوە، یان پلانەکەت نزیکە تەواو بێت.",
  connectFirst: "سەرەتا بۆتی تێلێگرامەکەت ببەستەوە. دواتر لێرە ئاگادارییەکانی فرۆشگاکەت وەردەگریت.",
  stepsTitle: "چۆن دەیبەستیتەوە",
  steps: [
    "دوگمەی خوارەوە دابگرە بۆ دروستکردنی لینکەکەت. تەنها جارێک کار دەکات.",
    "لینکەکە لە تێلێگرام بکەرەوە، یان وێنەی QR بە مۆبایلەکەت سکان بکە.",
    "لە تێلێگرام Start دابگرە. ئینجا ئەم پەڕەیە نیشان دەدات کە ئاگادارییەکان کراونەتەوە.",
  ],
  button: "ئاگاداری لە تێلێگرامەکەم وەربگرە",
  working: "لینکەکەت دروست دەکرێت...",
  linkLabel: "لینکەکەت",
  openTelegram: "کردنەوەی تێلێگرام",
  copy: "کۆپی",
  copied: "کۆپی کرا",
  qrAlt: "کۆدی QR ی لینکی تاکجارەکی تێلێگرامەکەت",
  validFor: (m) => `${m} خولەک کاری دەکات و تەنها جارێک.`,
  doNotShare: "خۆت بیکەرەوە و بە کەس مەیدە: هەرکەس یەکەم جار بیکاتەوە ئاگادارییەکان وەردەگرێت.",
  waiting: "چاوەڕێی ئەوەم Start لە تێلێگرام دابگریت...",
  expired: "کاتی لینکەکە تەواو بوو. دووبارە دوگمەکە دابگرە بۆ لینکێکی نوێ.",
  linkedTitle: "ئاگاداریەکان کراونەتەوە",
  linkedHint: "تێلێگرامەکەت ئەو ئاگاداریانە وەردەگرێت کە لە خوارەوە دیاریت کردوون. بۆتەکە هەرگیز وەک کڕیار وەڵامی ئەم چاتە نادات: بۆ تاقیکردنەوەی بۆتەکە لە ئەکاونتێکی تری تێلێگرامەوە بۆی بنووسە.",
  kindsTitle: "کام ئاگاداری وەربگریت",
  kinds: {
    needs_you: { label: "نامەیەک چاوەڕێی تۆیە", hint: "لە هەموو پلاتفۆرمێک، کاتێک بۆتەکە نامەی کڕیارێک بۆ تۆ جێدەهێڵێت." },
    order: { label: "داواکارییەکی نوێ", hint: "یەک جار بۆ هەر داواکارییەکی نوێ." },
    fault: { label: "ئەکاونتێکی بەستراو ڕاوەستا", hint: "کاتێک تۆکن یان مۆڵەتێک پێویستی بە بەستنەوەی نوێیە." },
    plan: { label: "پلانەکەت نزیکە تەواو بێت یان تەواو بوو", hint: "بیرخستنەوەیەک پێش کۆتایی و ئاگادارییەک کاتێک تەواو بوو." },
  },
  saved: "پاشەکەوت کرا.",
  unlink: "ئاگاداریەکان بکوژێنەوە",
  unlinking: "دەکوژێتەوە...",
  unlinkConfirm: "ئاگاداری بۆ ئەم تێلێگرامە ڕابگیرێت؟",
  unlinked: "ئاگاداریەکان کوژانەوە.",
  limits: "ئاگاداریەکان تەنها دەگەنە ئەو چاتەی تێلێگرام کە Start ی داگرتووە، و تەنها تا بۆتەکەت کار بکات. هەمان ئاگاداری لە ماوەی دە خولەکدا دووجار نانێردرێت، و بۆتەکە بەرزترین ٦٠ ئاگاداری لە ڕۆژێکدا دەنێرێت.",
  errors: {
    signIn: "دووبارە بچۆ ژوورەوە.",
    notAllowed: "مافی گۆڕینی ئەمەت نییە.",
    shopOnly: "ئەمە تەنها بۆ فرۆشگاکانە.",
    noBot: "سەرەتا بۆتێکی تێلێگرام بەستەوە.",
    failed: "نەبوو. دووبارە هەوڵبدەرەوە.",
  },
  settings: { line: "ئاگاداری لە تێلێگرام", linked: "بەستراوە", notLinked: "نەبەستراوە", open: "ڕێکخستنی ئاگاداری" },
  tip: { text: "چاتێک چاوەڕێی تۆیە. دەتوانیت جاری داهاتوو ئاگاداری لە تێلێگرامی خۆت وەربگریت.", open: "ئاگاداری وەربگرە", dismiss: "بیشارەوە" },
};

const ar: TelegramAlertsWords = {
  title: "استلم تنبيهات متجرك على تيليغرام",
  intro: "اربط حسابك الشخصي على تيليغرام ببوت متجرك، فيخبرك البوت برسالة قصيرة عندما يحتاجك شيء: رسالة بانتظارك، طلب جديد، حساب مرتبط توقف عن العمل، أو خطة قاربت على الانتهاء.",
  connectFirst: "اربط بوت تيليغرام أولاً. بعدها تستلم تنبيهات متجرك من هنا.",
  stepsTitle: "كيف تربطه",
  steps: [
    "اضغط الزر أدناه لإنشاء رابطك. يعمل مرة واحدة فقط.",
    "افتح الرابط في تيليغرام، أو امسح صورة QR بهاتفك.",
    "اضغط Start في تيليغرام. بعدها تُظهر هذه الصفحة أن التنبيهات مفعّلة.",
  ],
  button: "استلم التنبيهات على تيليغرام الخاص بي",
  working: "جارٍ إنشاء رابطك...",
  linkLabel: "رابطك",
  openTelegram: "افتح تيليغرام",
  copy: "نسخ",
  copied: "تم النسخ",
  qrAlt: "رمز QR لرابط تيليغرام الخاص بك لمرة واحدة",
  validFor: (m) => `صالح لمدة ${m} دقيقة ولمرة واحدة فقط.`,
  doNotShare: "افتحه بنفسك ولا تشاركه: من يفتحه أولاً يستلم التنبيهات.",
  waiting: "بانتظار أن تضغط Start في تيليغرام...",
  expired: "انتهت مدة الرابط. اضغط الزر مرة أخرى للحصول على رابط جديد.",
  linkedTitle: "التنبيهات مفعّلة",
  linkedHint: "يستلم تيليغرام الخاص بك التنبيهات التي تتركها محددة أدناه. لا يرد البوت على هذه المحادثة كمشترٍ أبداً: لتجربة البوت اكتب له من حساب تيليغرام آخر.",
  kindsTitle: "أي التنبيهات تستلم",
  kinds: {
    needs_you: { label: "رسالة بانتظارك", hint: "على أي منصة، عندما يترك البوت رسالة مشترٍ لك." },
    order: { label: "طلب جديد", hint: "مرة واحدة لكل طلب جديد." },
    fault: { label: "حساب مرتبط توقف عن العمل", hint: "عندما يحتاج رمز أو إذن إلى ربط جديد." },
    plan: { label: "خطتك على وشك الانتهاء أو انتهت", hint: "تذكير قبل النهاية وإشعار عند الانتهاء." },
  },
  saved: "تم الحفظ.",
  unlink: "إيقاف التنبيهات",
  unlinking: "جارٍ الإيقاف...",
  unlinkConfirm: "إيقاف إرسال التنبيهات إلى هذا الحساب على تيليغرام؟",
  unlinked: "تم إيقاف التنبيهات.",
  limits: "تصل التنبيهات فقط إلى محادثة تيليغرام التي ضغطت Start، وفقط ما دام بوتك يعمل. لا يُرسل التنبيه نفسه مرتين خلال عشر دقائق، ويرسل البوت 60 تنبيهاً كحد أقصى في اليوم.",
  errors: {
    signIn: "سجّل الدخول من جديد.",
    notAllowed: "ليست لديك صلاحية تغيير هذا.",
    shopOnly: "هذا للمتاجر فقط.",
    noBot: "اربط بوت تيليغرام أولاً.",
    failed: "لم ينجح الأمر. حاول مرة أخرى.",
  },
  settings: { line: "التنبيهات على تيليغرام", linked: "مرتبط", notLinked: "غير مرتبط", open: "إعداد التنبيهات" },
  tip: { text: "هناك محادثة بانتظارك. استلم تنبيهاً على تيليغرام الخاص بك في المرة القادمة.", open: "استلم التنبيهات", dismiss: "إخفاء" },
};

export function telegramAlertsWords(lang: Lang): TelegramAlertsWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
