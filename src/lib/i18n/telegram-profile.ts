// Words of the Telegram bot profile card and the share card (en, ckb, ar). Client-safe: no server imports.
// Latin bits (@BotFather, t.me/...) sit inside the text; the cards wrap them with Ltr.
import type { Lang } from "./lang";

export type ProfileWords = {
  title: string;
  intro: string;
  loading: string;
  loadFailed: string;
  fillFromShop: string;
  fillHint: string;
  fillConfirm: string;
  save: string;
  saving: string;
  saved: string;
  langTabs: { default: string; ar: string; en: string };
  defaultLangHint: string;
  fields: { name: string; short: string; description: string; commands: string; menu: string };
  counter: (used: number, max: number) => string;
  commands: {
    title: string;
    explain: string;
    commandLabel: string;
    descriptionLabel: string;
    add: string;
    remove: string;
    full: string;
    restoreDefaults: string;
  };
  menu: { label: string; hint: string; on: string };
  welcome: { title: string; hint: string; preview: string; save: string; saved: string; empty: string };
  photo: {
    title: string;
    hint: string;
    upload: string;
    uploading: string;
    pickTitle: string;
    remove: string;
    done: string;
    removed: string;
    botfather: string;
  };
  results: { ok: string; invalid: string; unsupported: string; telegram: string };
  errors: {
    off: string;
    flag_off: string;
    signIn: string;
    notAllowed: string;
    shopOnly: string;
    no_store: string;
    no_bot: string;
    too_long: string;
    bad_path: string;
    missing: string;
    not_image: string;
    too_big: string;
    failed: string;
  };
  share: {
    title: string;
    intro: string;
    botLink: string;
    copy: string;
    copied: string;
    open: string;
    products: string;
    noProducts: string;
    starts: (n: number) => string;
    startsTotal: (n: number) => string;
    qrTitle: string;
    qrHint: string;
    qrAlt: string;
    loading: string;
    loadFailed: string;
  };
};

const en: ProfileWords = {
  title: "Bot profile",
  intro: "What people see when they open your bot: name, short text, description, commands and the greeting.",
  loading: "Loading...",
  loadFailed: "Could not read the bot profile from Telegram. Try again in a minute.",
  fillFromShop: "Fill from my shop",
  fillHint: "Writes a name, texts and commands from your shop name. You can change everything after.",
  fillConfirm: "Replace the bot's name, texts, commands and greeting with suggestions from your shop?",
  save: "Save profile",
  saving: "Saving...",
  saved: "Saved",
  langTabs: { default: "Default", ar: "Arabic", en: "English" },
  defaultLangHint: "The default text is shown to everyone who has no better match, so write it in your main language.",
  fields: { name: "Name", short: "Short text", description: "Description before Start", commands: "Commands", menu: "Menu button" },
  counter: (used, max) => `${used} / ${max}`,
  commands: {
    title: "Commands",
    explain: "The list that opens when someone types a slash. Each command is answered like a normal question, for example products shows your products.",
    commandLabel: "Command",
    descriptionLabel: "What it does",
    add: "Add a command",
    remove: "Remove",
    full: "No more commands can be added.",
    restoreDefaults: "Use the five standard commands",
  },
  menu: { label: "Show the commands as the menu button", hint: "A Menu button appears next to the message box.", on: "Menu button on" },
  welcome: {
    title: "Greeting after Start",
    hint: "Sent when someone presses Start. Leave it empty to use the standard greeting.",
    preview: "Preview",
    save: "Save greeting",
    saved: "Greeting saved",
    empty: "The standard greeting is used.",
  },
  photo: {
    title: "Bot picture",
    hint: "A square picture works best. It is made square for you.",
    upload: "Upload a picture",
    uploading: "Uploading...",
    pickTitle: "Or use a product picture",
    remove: "Remove the picture",
    done: "Picture set",
    removed: "Picture removed",
    botfather: "Telegram did not accept the picture from here. Open @BotFather, send /setuserpic, pick your bot and send the picture there.",
  },
  results: {
    ok: "saved",
    invalid: "not saved, check the text",
    unsupported: "Telegram does not allow this from here",
    telegram: "Telegram refused it",
  },
  errors: {
    off: "Telegram is not available yet.",
    flag_off: "Telegram is not available yet.",
    signIn: "Sign in first.",
    notAllowed: "You are not allowed to do this.",
    shopOnly: "Telegram is only for shop workspaces.",
    no_store: "Shop not found.",
    no_bot: "Connect a bot first.",
    too_long: "The text is too long.",
    bad_path: "This picture is not one of yours.",
    missing: "The picture was not found.",
    not_image: "This file is not a picture.",
    too_big: "The picture is too big (10 MB at most).",
    failed: "It did not work. Try again in a minute.",
  },
  share: {
    title: "Share your bot",
    intro: "Put these links in your Instagram bio, your Facebook page and your posts. A product link opens the bot on that product.",
    botLink: "Bot link",
    copy: "Copy",
    copied: "Copied",
    open: "Open",
    products: "Product links",
    noProducts: "Add a product to get a link for it.",
    starts: (n) => `${n} starts in 30 days`,
    startsTotal: (n) => `${n} people pressed Start in the last 30 days`,
    qrTitle: "QR code",
    qrHint: "Print it on your shop window or a card. A phone camera opens the bot.",
    qrAlt: "QR code of the bot link",
    loading: "Loading...",
    loadFailed: "Could not load the links.",
  },
};

const ckb: ProfileWords = {
  title: "پرۆفایلی بۆت",
  intro: "ئەوەی خەڵک دەیبینن کاتێک بۆتەکەت دەکەنەوە: ناو، دەقی کورت، وەسف، فەرمانەکان و بەخێرهاتن.",
  loading: "بارکردن...",
  loadFailed: "نەتوانرا پرۆفایلی بۆت لە تێلێگرام بخوێنرێتەوە. دوای کەمێک دووبارە هەوڵبدەرەوە.",
  fillFromShop: "لە دوکانەکەمەوە پڕی بکەرەوە",
  fillHint: "ناو و دەق و فەرمانەکان لە ناوی دوکانەکەتەوە دەنووسێت. دواتر دەتوانیت هەموویان بگۆڕیت.",
  fillConfirm: "ناو و دەق و فەرمان و بەخێرهاتنی بۆتەکە بگۆڕدرێن بە پێشنیارەکانی دوکانەکەت؟",
  save: "پرۆفایل پاشەکەوت بکە",
  saving: "پاشەکەوت دەکرێت...",
  saved: "پاشەکەوت کرا",
  langTabs: { default: "بنەڕەت", ar: "عەرەبی", en: "ئینگلیزی" },
  defaultLangHint: "دەقی بنەڕەت بۆ هەموو ئەو کەسانە نیشان دەدرێت کە زمانێکی باشتریان نییە، بۆیە بە زمانی سەرەکیی خۆت بینووسە.",
  fields: { name: "ناو", short: "دەقی کورت", description: "وەسف پێش Start", commands: "فەرمانەکان", menu: "دوگمەی مینیو" },
  counter: (used, max) => `${used} / ${max}`,
  commands: {
    title: "فەرمانەکان",
    explain: "ئەو لیستەی کاتێک کەسێک سلاش دەنووسێت دەکرێتەوە. هەر فەرمانێک وەک پرسیارێکی ئاسایی وەڵام دەدرێتەوە، بۆ نموونە products کاڵاکانت نیشان دەدات.",
    commandLabel: "فەرمان",
    descriptionLabel: "چی دەکات",
    add: "فەرمانێک زیاد بکە",
    remove: "لابردن",
    full: "ناتوانرێت فەرمانی زیاتر زیاد بکرێت.",
    restoreDefaults: "پێنج فەرمانە ئاسایییەکە بەکاربێنە",
  },
  menu: { label: "فەرمانەکان وەک دوگمەی مینیو نیشان بدە", hint: "دوگمەیەکی مینیو لە تەنیشت شوێنی نووسینی نامە دەردەکەوێت.", on: "دوگمەی مینیو چالاکە" },
  welcome: {
    title: "بەخێرهاتن دوای Start",
    hint: "کاتێک کەسێک Start دادەگرێت دەنێردرێت. بەتاڵی بهێڵەرەوە بۆ بەخێرهاتنی ئاسایی.",
    preview: "پێشاندان",
    save: "بەخێرهاتن پاشەکەوت بکە",
    saved: "بەخێرهاتن پاشەکەوت کرا",
    empty: "بەخێرهاتنی ئاسایی بەکاردێت.",
  },
  photo: {
    title: "وێنەی بۆت",
    hint: "وێنەی چوارگۆشە باشترە. خۆی بۆت دەکرێت بە چوارگۆشە.",
    upload: "وێنەیەک باربکە",
    uploading: "بارکردن...",
    pickTitle: "یان وێنەی کاڵایەک بەکاربێنە",
    remove: "وێنەکە لابە",
    done: "وێنە دانرا",
    removed: "وێنە لابرا",
    botfather: "تێلێگرام وێنەکەی لێرەوە قبووڵ نەکرد. @BotFather بکەرەوە، /setuserpic بنێرە، بۆتەکەت هەڵبژێرە و وێنەکە لەوێ بنێرە.",
  },
  results: {
    ok: "پاشەکەوت کرا",
    invalid: "پاشەکەوت نەکرا، دەقەکە بپشکنە",
    unsupported: "تێلێگرام ڕێگە نادات لێرەوە ئەمە بکرێت",
    telegram: "تێلێگرام ڕەتی کردەوە",
  },
  errors: {
    off: "تێلێگرام هێشتا بەردەست نییە.",
    flag_off: "تێلێگرام هێشتا بەردەست نییە.",
    signIn: "یەکەم جار بچۆ ژوورەوە.",
    notAllowed: "ڕێگەت پێ نەدراوە ئەمە بکەیت.",
    shopOnly: "تێلێگرام تەنها بۆ شوێنی کاری دوکانە.",
    no_store: "دوکان نەدۆزرایەوە.",
    no_bot: "یەکەم جار بۆتێک ببەستەوە.",
    too_long: "دەقەکە زۆر درێژە.",
    bad_path: "ئەم وێنەیە هی تۆ نییە.",
    missing: "وێنەکە نەدۆزرایەوە.",
    not_image: "ئەم فایلە وێنە نییە.",
    too_big: "وێنەکە زۆر گەورەیە (زیاترین 10 مێگابایت).",
    failed: "نەبوو. دوای کەمێک دووبارە هەوڵبدەرەوە.",
  },
  share: {
    title: "بۆتەکەت بڵاو بکەرەوە",
    intro: "ئەم بەستەرانە لە بایۆی ئینستاگرام و پەیجی فەیسبووک و پۆستەکانت دابنێ. بەستەری کاڵا بۆتەکە لەسەر ئەو کاڵایە دەکاتەوە.",
    botLink: "بەستەری بۆت",
    copy: "کۆپی",
    copied: "کۆپی کرا",
    open: "کردنەوە",
    products: "بەستەری کاڵاکان",
    noProducts: "کاڵایەک زیاد بکە بۆ ئەوەی بەستەری بۆ دروست بکرێت.",
    starts: (n) => `${n} Start لە 30 ڕۆژدا`,
    startsTotal: (n) => `${n} کەس لە 30 ڕۆژی ڕابردوودا Start یان کرد`,
    qrTitle: "کۆدی QR",
    qrHint: "لەسەر پەنجەرەی دوکان یان کارتێک چاپی بکە. کامێرای مۆبایل بۆتەکە دەکاتەوە.",
    qrAlt: "کۆدی QRی بەستەری بۆت",
    loading: "بارکردن...",
    loadFailed: "نەتوانرا بەستەرەکان باربکرێن.",
  },
};

const ar: ProfileWords = {
  title: "ملف البوت",
  intro: "ما يراه الناس عند فتح البوت: الاسم والنص القصير والوصف والأوامر ورسالة الترحيب.",
  loading: "جارٍ التحميل...",
  loadFailed: "تعذّرت قراءة ملف البوت من تيليغرام. حاول مرة أخرى بعد قليل.",
  fillFromShop: "املأ من متجري",
  fillHint: "يكتب اسماً ونصوصاً وأوامر من اسم متجرك. يمكنك تغيير كل شيء بعد ذلك.",
  fillConfirm: "هل تريد استبدال اسم البوت ونصوصه وأوامره ورسالة الترحيب باقتراحات من متجرك؟",
  save: "حفظ الملف",
  saving: "جارٍ الحفظ...",
  saved: "تم الحفظ",
  langTabs: { default: "الافتراضي", ar: "العربية", en: "الإنجليزية" },
  defaultLangHint: "النص الافتراضي يظهر لكل من لا تتوفر له لغة أنسب، لذلك اكتبه بلغتك الرئيسية.",
  fields: { name: "الاسم", short: "النص القصير", description: "الوصف قبل Start", commands: "الأوامر", menu: "زر القائمة" },
  counter: (used, max) => `${used} / ${max}`,
  commands: {
    title: "الأوامر",
    explain: "القائمة التي تُفتح عند كتابة الشرطة المائلة. يُجاب على كل أمر كسؤال عادي، فمثلاً products يعرض منتجاتك.",
    commandLabel: "الأمر",
    descriptionLabel: "ماذا يفعل",
    add: "أضف أمراً",
    remove: "حذف",
    full: "لا يمكن إضافة أوامر أخرى.",
    restoreDefaults: "استخدم الأوامر الخمسة المعتادة",
  },
  menu: { label: "اعرض الأوامر كزر قائمة", hint: "يظهر زر القائمة بجانب مربع الكتابة.", on: "زر القائمة مفعّل" },
  welcome: {
    title: "رسالة الترحيب بعد Start",
    hint: "تُرسل عندما يضغط شخص على Start. اتركها فارغة لاستخدام الترحيب المعتاد.",
    preview: "معاينة",
    save: "حفظ الترحيب",
    saved: "تم حفظ الترحيب",
    empty: "يُستخدم الترحيب المعتاد.",
  },
  photo: {
    title: "صورة البوت",
    hint: "الصورة المربعة أفضل. تُحوَّل إلى مربعة تلقائياً.",
    upload: "ارفع صورة",
    uploading: "جارٍ الرفع...",
    pickTitle: "أو استخدم صورة منتج",
    remove: "احذف الصورة",
    done: "تم تعيين الصورة",
    removed: "تم حذف الصورة",
    botfather: "لم يقبل تيليغرام الصورة من هنا. افتح @BotFather وأرسل /setuserpic واختر بوتك وأرسل الصورة هناك.",
  },
  results: {
    ok: "تم الحفظ",
    invalid: "لم يُحفظ، راجع النص",
    unsupported: "لا يسمح تيليغرام بذلك من هنا",
    telegram: "رفضه تيليغرام",
  },
  errors: {
    off: "تيليغرام غير متاح بعد.",
    flag_off: "تيليغرام غير متاح بعد.",
    signIn: "سجّل الدخول أولاً.",
    notAllowed: "لا يُسمح لك بهذا.",
    shopOnly: "تيليغرام لمساحات المتاجر فقط.",
    no_store: "المتجر غير موجود.",
    no_bot: "اربط بوتاً أولاً.",
    too_long: "النص طويل جداً.",
    bad_path: "هذه الصورة ليست من صورك.",
    missing: "لم يتم العثور على الصورة.",
    not_image: "هذا الملف ليس صورة.",
    too_big: "الصورة كبيرة جداً (10 ميغابايت كحد أقصى).",
    failed: "لم ينجح الأمر. حاول مرة أخرى بعد قليل.",
  },
  share: {
    title: "شارك بوتك",
    intro: "ضع هذه الروابط في نبذة انستغرام وصفحة فيسبوك ومنشوراتك. رابط المنتج يفتح البوت على ذلك المنتج.",
    botLink: "رابط البوت",
    copy: "نسخ",
    copied: "تم النسخ",
    open: "فتح",
    products: "روابط المنتجات",
    noProducts: "أضف منتجاً للحصول على رابط له.",
    starts: (n) => `${n} بدء خلال 30 يوماً`,
    startsTotal: (n) => `${n} شخصاً ضغطوا Start خلال آخر 30 يوماً`,
    qrTitle: "رمز QR",
    qrHint: "اطبعه على واجهة المحل أو على بطاقة. كاميرا الهاتف تفتح البوت.",
    qrAlt: "رمز QR لرابط البوت",
    loading: "جارٍ التحميل...",
    loadFailed: "تعذّر تحميل الروابط.",
  },
};

export function telegramProfileWords(lang: Lang): ProfileWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
