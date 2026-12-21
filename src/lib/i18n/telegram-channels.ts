// Words of the Telegram Channels card (en, ckb, ar). Client-safe: no server imports.
// Latin bits (@name, t.me/...) sit inside the text; the card wraps them with Ltr.
import type { Lang } from "./lang";

export type ChannelsWords = {
  title: string;
  intro: string;
  loading: string;
  loadFailed: string;
  empty: string;
  add: {
    label: string;
    placeholder: string;
    button: string;
    adding: string;
    added: string;
    hint: string;
    invite: string;
  };
  row: {
    members: (n: number) => string;
    membersUnknown: string;
    trendUp: (n: number) => string;
    trendDown: (n: number) => string;
    trendFlat: string;
    trendNone: string;
    open: string;
    kind: { channel: string; supergroup: string; group: string };
  };
  status: { ok: string; notAdmin: string };
  fix: { title: string; one: string; two: string; three: string };
  refresh: string;
  refreshing: string;
  refreshed: string;
  remove: string;
  removeConfirm: string;
  removed: string;
  autopost: { label: string; hint: string; needsAdmin: string; on: string; off: string };
  test: { button: string; sending: string; sent: string; openPost: string; text: string };
  poll: {
    title: string;
    hint: string;
    question: string;
    option: (n: number) => string;
    addOption: string;
    removeOption: string;
    send: string;
    sending: string;
    sent: string;
  };
  errors: {
    off: string;
    signIn: string;
    notAllowed: string;
    shopOnly: string;
    no_bot: string;
    bad_ref: string;
    invite_link: string;
    not_found: string;
    not_admin: string;
    no_post_right: string;
    limit: string;
    token: string;
    other: string;
    poll_question: string;
    poll_options: string;
    poll_too_long: string;
    rate: string;
    failed: string;
  };
};

const en: ChannelsWords = {
  title: "Channels",
  intro: "Channels and groups where your bot can post. Add your bot as an administrator there, then it shows up here.",
  loading: "Loading...",
  loadFailed: "Could not load your channels. Try again in a minute.",
  empty: "No channel yet. Add your bot as an administrator of a channel, or paste the channel name below.",
  add: {
    label: "Add a channel",
    placeholder: "@mychannel or t.me/mychannel",
    button: "Add",
    adding: "Checking...",
    added: "Channel added",
    hint: "Paste the @name or the t.me link of a public channel. Your bot must already be an administrator there.",
    invite: "A private invite link (t.me/+...) does not tell us which channel it is. Add your bot as an administrator and the channel appears here by itself.",
  },
  row: {
    members: (n) => `${n} members`,
    membersUnknown: "Members not known yet",
    trendUp: (n) => `+${n} in 30 days`,
    trendDown: (n) => `${n} in 30 days`,
    trendFlat: "No change in 30 days",
    trendNone: "The 30 day trend starts after the first daily count.",
    open: "Open",
    kind: { channel: "Channel", supergroup: "Group", group: "Group" },
  },
  status: { ok: "Bot can post", notAdmin: "Bot is not admin" },
  fix: {
    title: "How to fix it",
    one: "In Telegram open the channel, then Administrators, then Add administrator, and pick your bot.",
    two: "Allow Post messages, Edit messages and Delete messages, then save.",
    three: "Come back here and press Check again.",
  },
  refresh: "Check again",
  refreshing: "Checking...",
  refreshed: "Checked",
  remove: "Remove",
  removeConfirm: "Remove this channel from Gituas? Your bot stays in the channel.",
  removed: "Channel removed",
  autopost: {
    label: "Also post my autopilot posts here",
    hint: "Every post that autopilot prepares is also sent to this channel.",
    needsAdmin: "Make the bot an administrator first.",
    on: "Autopilot posts go here",
    off: "Autopilot posts do not go here",
  },
  test: {
    button: "Send a test post",
    sending: "Sending...",
    sent: "Test post sent. It was sent silently.",
    openPost: "Open the post",
    text: "Test post from Gituas. You can delete it.",
  },
  poll: {
    title: "Send a poll",
    hint: "Polls in channels are anonymous: you see the votes in Telegram, not who voted.",
    question: "Question",
    option: (n) => `Option ${n}`,
    addOption: "Add an option",
    removeOption: "Remove",
    send: "Send the poll",
    sending: "Sending...",
    sent: "Poll sent",
  },
  errors: {
    off: "Telegram is not available yet.",
    signIn: "Sign in first.",
    notAllowed: "You are not allowed to do this.",
    shopOnly: "Telegram is only for shop workspaces.",
    no_bot: "Connect a bot first.",
    bad_ref: "This does not look like a channel name or link. Use @name or t.me/name.",
    invite_link: "A private invite link cannot be used here. Add your bot as an administrator of the channel and it appears by itself.",
    not_found: "Telegram does not know this channel, or your bot cannot see it. Check the name and add the bot as administrator.",
    not_admin: "Your bot is not an administrator of this channel yet.",
    no_post_right: "Your bot is an administrator but may not post. Allow Post messages for it.",
    limit: "You can add up to 5 channels. Remove one first.",
    token: "Telegram does not accept your bot token any more. Connect the bot again.",
    other: "Something went wrong. Try again in a minute.",
    poll_question: "Write a question of up to 300 characters.",
    poll_options: "A poll needs 2 to 12 options, each up to 100 characters.",
    poll_too_long: "The question or an option is too long.",
    rate: "Telegram asks you to wait a little. Try again in a minute.",
    failed: "Telegram did not accept it. Check the channel and try again.",
  },
};

const ckb: ChannelsWords = {
  title: "کەناڵەکان",
  intro: "ئەو کەناڵ و گرووپانەی بۆتەکەت تێیاندا بڵاو دەکاتەوە. بۆتەکەت لەوێ وەک ئەدمین زیاد بکە، ئینجا لێرە دەردەکەوێت.",
  loading: "دەهێنرێت...",
  loadFailed: "نەتوانرا کەناڵەکانت بهێنرێن. دوای کەمێک دووبارە هەوڵ بدەرەوە.",
  empty: "هێشتا هیچ کەناڵێک نییە. بۆتەکەت وەک ئەدمین بۆ کەناڵێک زیاد بکە، یان ناوی کەناڵەکە لە خوارەوە دابنێ.",
  add: {
    label: "کەناڵێک زیاد بکە",
    placeholder: "@mychannel یان t.me/mychannel",
    button: "زیادکردن",
    adding: "دەپشکنرێت...",
    added: "کەناڵ زیاد کرا",
    hint: "@name یان لینکی t.me ی کەناڵێکی گشتی دابنێ. دەبێت بۆتەکەت پێشتر لەوێ ئەدمین بێت.",
    invite: "لینکی بانگهێشتی تایبەت (t.me/+...) نایەڵێت بزانین کام کەناڵە. بۆتەکەت وەک ئەدمین زیاد بکە و کەناڵەکە خۆی لێرە دەردەکەوێت.",
  },
  row: {
    members: (n) => `${n} ئەندام`,
    membersUnknown: "ژمارەی ئەندامان هێشتا نازانرێت",
    trendUp: (n) => `+${n} لە ٣٠ ڕۆژدا`,
    trendDown: (n) => `${n} لە ٣٠ ڕۆژدا`,
    trendFlat: "لە ٣٠ ڕۆژدا هیچ گۆڕانکارییەک نییە",
    trendNone: "ڕەوتی ٣٠ ڕۆژ دوای یەکەم ژماردنی ڕۆژانە دەست پێدەکات.",
    open: "کردنەوە",
    kind: { channel: "کەناڵ", supergroup: "گرووپ", group: "گرووپ" },
  },
  status: { ok: "بۆت دەتوانێت بڵاو بکاتەوە", notAdmin: "بۆت ئەدمین نییە" },
  fix: {
    title: "چۆن چاکی بکەیت",
    one: "لە تێلێگرام کەناڵەکە بکەرەوە، پاشان Administrators، پاشان Add administrator، و بۆتەکەت هەڵبژێرە.",
    two: "Post messages و Edit messages و Delete messages ڕێگە پێبدە، پاشان پاشەکەوتی بکە.",
    three: "بگەڕێوە ئێرە و پشکنینەوە بکە.",
  },
  refresh: "دووبارە بپشکنە",
  refreshing: "دەپشکنرێت...",
  refreshed: "پشکنرا",
  remove: "لابردن",
  removeConfirm: "ئەم کەناڵە لە گیتواس لادەبەیت؟ بۆتەکەت لە کەناڵەکەدا دەمێنێتەوە.",
  removed: "کەناڵ لابرا",
  autopost: {
    label: "پۆستەکانی خۆکاریشم لێرە بڵاو بکەرەوە",
    hint: "هەر پۆستێک خۆکار ئامادەی دەکات بۆ ئەم کەناڵەش دەنێردرێت.",
    needsAdmin: "سەرەتا بۆتەکە بکە بە ئەدمین.",
    on: "پۆستی خۆکار بۆ ئێرە دەچێت",
    off: "پۆستی خۆکار بۆ ئێرە ناچێت",
  },
  test: {
    button: "پۆستێکی تاقیکردنەوە بنێرە",
    sending: "دەنێردرێت...",
    sent: "پۆستی تاقیکردنەوە نێردرا. بێ دەنگ نێردرا.",
    openPost: "پۆستەکە بکەرەوە",
    text: "پۆستی تاقیکردنەوە لە گیتواسەوە. دەتوانیت بیسڕیتەوە.",
  },
  poll: {
    title: "ڕاپرسی بنێرە",
    hint: "ڕاپرسی کەناڵ ناونهێنییە: دەنگەکان لە تێلێگرام دەبینیت، بەڵام نازانیت کێ دەنگی داوە.",
    question: "پرسیار",
    option: (n) => `بژاردەی ${n}`,
    addOption: "بژاردەیەک زیاد بکە",
    removeOption: "لابردن",
    send: "ڕاپرسی بنێرە",
    sending: "دەنێردرێت...",
    sent: "ڕاپرسی نێردرا",
  },
  errors: {
    off: "تێلێگرام هێشتا بەردەست نییە.",
    signIn: "سەرەتا بچۆ ژوورەوە.",
    notAllowed: "ڕێگەت پێنەدراوە ئەمە بکەیت.",
    shopOnly: "تێلێگرام تەنها بۆ هەژماری فرۆشگایە.",
    no_bot: "سەرەتا بۆتێک ببەستەوە.",
    bad_ref: "ئەمە لە ناو یان لینکی کەناڵ ناچێت. @name یان t.me/name بەکار بهێنە.",
    invite_link: "لینکی بانگهێشتی تایبەت لێرە کار ناکات. بۆتەکەت وەک ئەدمین بۆ کەناڵەکە زیاد بکە و خۆی دەردەکەوێت.",
    not_found: "تێلێگرام ئەم کەناڵە نازانێت، یان بۆتەکەت نایبینێت. ناوەکە بپشکنە و بۆتەکە وەک ئەدمین زیاد بکە.",
    not_admin: "بۆتەکەت هێشتا ئەدمینی ئەم کەناڵە نییە.",
    no_post_right: "بۆتەکەت ئەدمینە، بەڵام مافی بڵاوکردنەوەی نییە. Post messages بۆ ڕێگە پێبدە.",
    limit: "دەتوانیت تا ٥ کەناڵ زیاد بکەیت. سەرەتا یەکێک لاببە.",
    token: "تێلێگرام تۆکنی بۆتەکەت قبووڵ ناکات. بۆتەکە دووبارە ببەستەوە.",
    other: "هەڵەیەک ڕوویدا. دوای کەمێک دووبارە هەوڵ بدەرەوە.",
    poll_question: "پرسیارێک بنووسە تا ٣٠٠ پیت.",
    poll_options: "ڕاپرسی پێویستی بە ٢ تا ١٢ بژاردە هەیە، هەر یەکە تا ١٠٠ پیت.",
    poll_too_long: "پرسیارەکە یان بژاردەیەک زۆر درێژە.",
    rate: "تێلێگرام داوا دەکات کەمێک چاوەڕێ بیت. دوای کەمێک دووبارە هەوڵ بدەرەوە.",
    failed: "تێلێگرام قبووڵی نەکرد. کەناڵەکە بپشکنە و دووبارە هەوڵ بدەرەوە.",
  },
};

const ar: ChannelsWords = {
  title: "القنوات",
  intro: "القنوات والمجموعات التي ينشر فيها البوت. أضف البوت هناك كمشرف فتظهر هنا.",
  loading: "جارٍ التحميل...",
  loadFailed: "تعذّر تحميل قنواتك. حاول بعد قليل.",
  empty: "لا توجد قناة بعد. أضف البوت كمشرف في قناة، أو الصق اسم القناة أدناه.",
  add: {
    label: "إضافة قناة",
    placeholder: "@mychannel أو t.me/mychannel",
    button: "إضافة",
    adding: "جارٍ الفحص...",
    added: "تمت إضافة القناة",
    hint: "الصق @name أو رابط t.me لقناة عامة. يجب أن يكون البوت مشرفاً هناك مسبقاً.",
    invite: "رابط الدعوة الخاص (t.me/+...) لا يخبرنا أي قناة هي. أضف البوت كمشرف وستظهر القناة هنا تلقائياً.",
  },
  row: {
    members: (n) => `${n} عضواً`,
    membersUnknown: "عدد الأعضاء غير معروف بعد",
    trendUp: (n) => `+${n} خلال 30 يوماً`,
    trendDown: (n) => `${n} خلال 30 يوماً`,
    trendFlat: "لا تغيير خلال 30 يوماً",
    trendNone: "يبدأ اتجاه 30 يوماً بعد أول عدّ يومي.",
    open: "فتح",
    kind: { channel: "قناة", supergroup: "مجموعة", group: "مجموعة" },
  },
  status: { ok: "البوت يستطيع النشر", notAdmin: "البوت ليس مشرفاً" },
  fix: {
    title: "كيف تصلحها",
    one: "في تيليجرام افتح القناة، ثم Administrators، ثم Add administrator، واختر البوت.",
    two: "اسمح بـ Post messages و Edit messages و Delete messages ثم احفظ.",
    three: "عد إلى هنا واضغط فحص مرة أخرى.",
  },
  refresh: "فحص مرة أخرى",
  refreshing: "جارٍ الفحص...",
  refreshed: "تم الفحص",
  remove: "إزالة",
  removeConfirm: "إزالة هذه القناة من Gituas؟ يبقى البوت في القناة.",
  removed: "تمت إزالة القناة",
  autopost: {
    label: "انشر منشورات الطيار الآلي هنا أيضاً",
    hint: "كل منشور يجهزه الطيار الآلي يُرسل إلى هذه القناة أيضاً.",
    needsAdmin: "اجعل البوت مشرفاً أولاً.",
    on: "منشورات الطيار الآلي تذهب إلى هنا",
    off: "منشورات الطيار الآلي لا تذهب إلى هنا",
  },
  test: {
    button: "إرسال منشور تجريبي",
    sending: "جارٍ الإرسال...",
    sent: "تم إرسال المنشور التجريبي بصمت.",
    openPost: "فتح المنشور",
    text: "منشور تجريبي من Gituas. يمكنك حذفه.",
  },
  poll: {
    title: "إرسال استطلاع",
    hint: "استطلاعات القنوات مجهولة: ترى الأصوات في تيليجرام ولا ترى من صوّت.",
    question: "السؤال",
    option: (n) => `الخيار ${n}`,
    addOption: "إضافة خيار",
    removeOption: "إزالة",
    send: "إرسال الاستطلاع",
    sending: "جارٍ الإرسال...",
    sent: "تم إرسال الاستطلاع",
  },
  errors: {
    off: "تيليجرام غير متاح بعد.",
    signIn: "سجّل الدخول أولاً.",
    notAllowed: "غير مسموح لك بهذا.",
    shopOnly: "تيليجرام لمساحات المتاجر فقط.",
    no_bot: "اربط بوتاً أولاً.",
    bad_ref: "هذا لا يشبه اسم قناة أو رابطها. استخدم @name أو t.me/name.",
    invite_link: "رابط الدعوة الخاص لا يصلح هنا. أضف البوت كمشرف في القناة وستظهر تلقائياً.",
    not_found: "تيليجرام لا يعرف هذه القناة أو لا يستطيع البوت رؤيتها. افحص الاسم وأضف البوت كمشرف.",
    not_admin: "البوت ليس مشرفاً في هذه القناة بعد.",
    no_post_right: "البوت مشرف لكن لا يحق له النشر. اسمح له بـ Post messages.",
    limit: "يمكنك إضافة حتى 5 قنوات. أزل واحدة أولاً.",
    token: "تيليجرام لم يعد يقبل رمز البوت. اربط البوت من جديد.",
    other: "حدث خطأ. حاول بعد قليل.",
    poll_question: "اكتب سؤالاً بحد أقصى 300 حرف.",
    poll_options: "الاستطلاع يحتاج من 2 إلى 12 خياراً، كل خيار حتى 100 حرف.",
    poll_too_long: "السؤال أو أحد الخيارات طويل جداً.",
    rate: "يطلب تيليجرام الانتظار قليلاً. حاول بعد دقيقة.",
    failed: "لم يقبله تيليجرام. افحص القناة وحاول مرة أخرى.",
  },
};

export function telegramChannelsWords(lang: Lang): ChannelsWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
