// The Telegram tutorial (create a bot, dress it, share it, test it, channel, help) in en, ckb (Sorani) and ar.
// Pure data, client-safe, no UI. The guide component, the chat card and the MCP hub read it.
// Latin bits (@BotFather, /newbot, t.me/...) sit inside the text; the component wraps them with Ltr.
import type { Lang } from "./lang";

export const TELEGRAM_GUIDE_ORDER = ["create", "dress", "share", "test", "channel", "help", "know"] as const;

export type GuidePartId = (typeof TELEGRAM_GUIDE_ORDER)[number];

export type GuideStep = {
  title: string;
  /** 1-3 short sentences. */
  body: string;
  tip?: string;
  warn?: string;
  /** A literal the person can copy with one tap, for example /newbot. */
  copy?: string;
};

export type GuidePart = {
  title: string;
  intro: string;
  steps: GuideStep[];
};

export type GuideWords = {
  title: string;
  intro: string;
  openBotFather: string;
  copy: string;
  copied: string;
  /** The callout under the token box and in step "Copy the token". */
  tokenWarning: { title: string; body: string; leak: string };
  /** The one line under the token box. */
  consent: string;
  parts: Record<GuidePartId, GuidePart>;
  /** The step "get alerts on your own Telegram" (owner alerts). Shown at the end of part `test` only while TELEGRAM_OWNER_ALERTS is on. */
  ownerAlertsStep: GuideStep;
};

export const BOTFATHER_URL = "https://t.me/BotFather";

const en: GuideWords = {
  title: "Telegram guide",
  intro: "Everything from making your bot to posting in a channel, step by step.",
  openBotFather: "Open @BotFather",
  copy: "Copy",
  copied: "Copied",
  tokenWarning: {
    title: "Keep the token secret",
    body: "The token is a password for your bot. Whoever has it controls the bot. Never post it or send it in a chat or an e-mail. Gituas stores it encrypted and only sends what you ask.",
    leak: "If it leaks: open @BotFather, send /mybots, pick your bot, press API Token and revoke it to get a new one. The old token stops working at once, so the bot stays silent until you paste the new token here.",
  },
  consent: "This token controls your bot. Gituas stores it encrypted and only sends what you ask.",
  parts: {
    create: {
      title: "Create your bot",
      intro: "It takes about 3 minutes.",
      steps: [
        {
          title: "Open @BotFather",
          body: "Open Telegram on your phone or computer and search for @BotFather. Check the blue tick next to the name, or press the button above.",
        },
        {
          title: "Start a new bot",
          body: "Press Start, then send this message.",
          copy: "/newbot",
        },
        {
          title: "Choose a name",
          body: "BotFather asks for a name. This is what customers see. Spaces and Kurdish or Arabic letters are fine. Your shop name works well.",
        },
        {
          title: "Choose a username",
          body: "Now send a username: Latin letters, digits and underscore, 5 to 32 characters, and it must end with bot.",
          copy: "erbil_shoes_bot",
          tip: "If it is taken, try another. Your share link is built from it, so choose with care.",
        },
        {
          title: "Copy the token",
          body: "BotFather answers with a long token that looks like 123456789:AA... after the words Use this token to access the HTTP API. Tap it to copy.",
          warn: "The token is a password for your bot. Never post it or send it to anyone.",
        },
        {
          title: "Paste it here",
          body: "Paste the token in the box on this page and press Connect. Gituas checks it and sets everything up by itself.",
          tip: "The bot starts answering only when you turn Auto replies on.",
        },
      ],
    },
    dress: {
      title: "Dress your bot",
      intro: "Do it in the Bot profile card on this page, or by hand in @BotFather with the commands below.",
      steps: [
        {
          title: "Name",
          body: "Up to 64 characters. This is the name at the top of the chat.",
          copy: "/setname",
        },
        {
          title: "Short about text",
          body: "Up to 120 characters. It shows on the bot's profile and when the link is shared.",
          copy: "/setabouttext",
        },
        {
          title: "Description",
          body: "Up to 512 characters. It shows above the Start button, so say what you sell and how to order.",
          copy: "/setdescription",
        },
        {
          title: "Picture",
          body: "Your logo or a clear shop photo. A square picture looks best.",
          copy: "/setuserpic",
        },
        {
          title: "Commands menu",
          body: "The small menu next to the message box, for example price and delivery.",
          copy: "/setcommands",
          tip: "Telegram may not offer Kurdish as a menu language. The default text carries the Kurdish, and Arabic or English versions are added next to it.",
        },
      ],
    },
    share: {
      title: "Share your bot",
      intro: "People find your bot through a link, so put it where your buyers already are.",
      steps: [
        {
          title: "Your link",
          body: "Your bot link is t.me/ followed by the username you chose.",
        },
        {
          title: "Product links",
          body: "Every product can have its own link: t.me/<username>?start=p_<product>. The Bot profile card makes them for you.",
        },
        {
          title: "QR code",
          body: "The page can show a QR code to print on packaging or put in your shop window.",
        },
        {
          title: "Where to put it",
          body: "Instagram bio, Facebook page button, WhatsApp status, ads and packaging.",
        },
        {
          title: "What buyers see",
          body: "When someone presses Start, your shop's welcome text is sent to them.",
        },
      ],
    },
    test: {
      title: "Test it",
      intro: "Try it yourself before you tell your buyers.",
      steps: [
        {
          title: "Say hello to your bot",
          body: "Open your bot link, press Start, then write price.",
        },
        {
          title: "See it here",
          body: "Your message appears in the Telegram inbox on this page.",
        },
        {
          title: "Turn on Auto replies",
          body: "Auto replies are off until you turn them on. Until then the bot only keeps the messages for you.",
        },
        {
          title: "What the bot does",
          body: "It answers price, delivery and availability, takes orders, understands voice notes and sends product cards.",
        },
        {
          title: "When you answer yourself",
          body: "If you reply from the inbox, the bot rests for 30 minutes in that chat so you do not talk over each other.",
        },
        {
          title: "Needs you",
          body: "When the bot is not sure, the message goes to Needs you so you can answer it.",
        },
      ],
    },
    channel: {
      title: "Post to a Telegram channel",
      intro: "Your bot can post to a channel you own.",
      steps: [
        {
          title: "Create a channel",
          body: "In Telegram make a new channel. A public channel gets a name like @myshop. A private channel gets only an invite link.",
        },
        {
          title: "Add your bot as admin",
          body: "Open the channel settings, then Administrators, then Add administrator, and pick your bot.",
        },
        {
          title: "Give it the rights",
          body: "Allow Post messages, Edit messages and Delete messages, then save.",
        },
        {
          title: "See it here",
          body: "The channel shows in the Channels card by itself. If it does not, paste the @name or the t.me link there.",
        },
        {
          title: "Post",
          body: "Post from Publish, schedule a post for later, or let Auto posts fill the channel.",
        },
      ],
    },
    help: {
      title: "If something is wrong",
      intro: "The common problems and what to do.",
      steps: [
        {
          title: "Token invalid or revoked",
          body: "Open @BotFather, send /mybots, pick your bot, press API Token, and paste the new token on this page.",
        },
        {
          title: "The bot is silent",
          body: "Check these: Auto replies are off, the bot is resting for 30 minutes after your reply, the daily limit is reached, or your plan allowance is used up.",
        },
        {
          title: "Channel not found or bot not admin",
          body: "Add the bot as an administrator of the channel with the right to post, then try again.",
        },
        {
          title: "A buyer blocked the bot",
          body: "You cannot write to that person until they press Start again.",
        },
        {
          title: "Another service uses the same bot",
          body: "Only one app can receive a bot's messages. Stop the other service, then connect the bot here again.",
        },
        {
          title: "Too many requests",
          body: "Telegram slows a bot down when it sends too much at once. Gituas waits and tries again.",
        },
        {
          title: "The username is taken",
          body: "Ask @BotFather again with /newbot and try another username.",
        },
      ],
    },
    know: {
      title: "Good to know",
      intro: "A few things about how Telegram bots work.",
      steps: [
        {
          title: "Private chats",
          body: "The bot answers in private chats with one person.",
        },
        {
          title: "Keep it out of groups",
          body: "To stop people adding your bot to groups, send this to @BotFather and pick your bot, then Disable.",
          copy: "/setjoingroups",
        },
        {
          title: "No read counts",
          body: "Telegram never tells a bot who read a post.",
        },
        {
          title: "Buyers write first",
          body: "A bot cannot start a chat with someone who never pressed Start.",
        },
      ],
    },
  },
  ownerAlertsStep: {
    title: "Get alerts on your own Telegram",
    body: "On this page press Get alerts on my Telegram, open the link and press Start. The bot then tells you when a message is waiting for you, an order comes in or a connected account stops working. To try the bot as a buyer, write to it from another Telegram account.",
  },
};

const ckb: GuideWords = {
  title: "ڕێنمایی تێلێگرام",
  intro: "هەموو شتێک، لە دروستکردنی بۆتەوە تا بڵاوکردنەوە لە کەناڵ، هەنگاو بە هەنگاو.",
  openBotFather: "کردنەوەی @BotFather",
  copy: "کۆپی",
  copied: "کۆپی کرا",
  tokenWarning: {
    title: "تۆکنەکە بشارەوە",
    body: "تۆکن وەک پاسوۆردی بۆتەکەتە. هەرکەسێک هەیبێت بۆتەکە کۆنترۆڵ دەکات. هەرگیز بڵاوی مەکەرەوە و لە چات یان ئیمەیڵدا مەینێرە. گیتواس بە شاراوەیی پاشەکەوتی دەکات و تەنها ئەوە دەنێرێت کە تۆ داوا دەکەیت.",
    leak: "ئەگەر دەرچوو: @BotFather بکەرەوە، /mybots بنێرە، بۆتەکەت هەڵبژێرە، API Token دابگرە و ڕەتی بکەرەوە تا تۆکنێکی نوێ وەربگریت. تۆکنە کۆنەکە یەکسەر کار ناکات، بۆیە بۆتەکە بێدەنگ دەبێت تا تۆکنە نوێیەکە لێرە دابنێیت.",
  },
  consent: "ئەم تۆکنە بۆتەکەت کۆنترۆڵ دەکات. گیتواس بە شاراوەیی پاشەکەوتی دەکات و تەنها ئەوە دەنێرێت کە تۆ داوا دەکەیت.",
  parts: {
    create: {
      title: "دروستکردنی بۆت",
      intro: "نزیکەی ٣ خولەک دەخایەنێت.",
      steps: [
        {
          title: "@BotFather بکەرەوە",
          body: "تێلێگرام لە مۆبایل یان کۆمپیوتەرەکەت بکەرەوە و بەدوای @BotFather بگەڕێ. تیکە شینەکەی تەنیشت ناوەکەی بپشکنە، یان دوگمەی سەرەوە دابگرە.",
        },
        {
          title: "بۆتێکی نوێ دەست پێ بکە",
          body: "Start دابگرە، پاشان ئەم نامەیە بنێرە.",
          copy: "/newbot",
        },
        {
          title: "ناوێک هەڵبژێرە",
          body: "BotFather ناوێکت لێدەپرسێت. ئەمە ئەو ناوەیە کە کڕیار دەیبینێت. بۆشایی و پیتی کوردی یان عەرەبی کێشە نییە. ناوی فرۆشگاکەت باشە.",
        },
        {
          title: "ناوی بەکارهێنەر هەڵبژێرە",
          body: "ئێستا ناوی بەکارهێنەرێک بنێرە: پیتی لاتینی، ژمارە و هێڵی ژێرەوە، لە ٥ تا ٣٢ پیت، و دەبێت بە bot کۆتایی بێت.",
          copy: "erbil_shoes_bot",
          tip: "ئەگەر گیرابوو، یەکێکی تر تاقی بکەرەوە. لینکی هاوبەشکردنەکەت لەسەری دروست دەبێت، بۆیە بە وردی هەڵیبژێرە.",
        },
        {
          title: "تۆکنەکە کۆپی بکە",
          body: "BotFather تۆکنێکی درێژ دەنێرێت وەک 123456789:AA... دوای ئەو دێڕەی Use this token to access the HTTP API. لەسەری دابگرە تا کۆپی ببێت.",
          warn: "تۆکن وەک پاسوۆردی بۆتەکەتە. هەرگیز بڵاوی مەکەرەوە و بۆ کەسی مەنێرە.",
        },
        {
          title: "لێرە دایبنێ",
          body: "تۆکنەکە لە خانەی ئەم لاپەڕەیە دابنێ و بەستنەوە دابگرە. گیتواس دەیپشکنێت و هەموو شتێک خۆی ڕێک دەخات.",
          tip: "بۆتەکە تەنها کاتێک وەڵام دەداتەوە کە وەڵامی خۆکار داگیرسێنیت.",
        },
      ],
    },
    dress: {
      title: "جوانکردنی بۆت",
      intro: "لە کارتی پرۆفایلی بۆتی ئەم لاپەڕەیە بیکە، یان بە دەست لە @BotFather بە فەرمانەکانی خوارەوە.",
      steps: [
        {
          title: "ناو",
          body: "تا ٦٤ پیت. ئەمە ئەو ناوەیە لە سەرەوەی چاتەکە.",
          copy: "/setname",
        },
        {
          title: "دەربارەی کورت",
          body: "تا ١٢٠ پیت. لە پرۆفایلی بۆتەکە و کاتی هاوبەشکردنی لینکەکە پیشان دەدرێت.",
          copy: "/setabouttext",
        },
        {
          title: "وەسف",
          body: "تا ٥١٢ پیت. لە سەرووی دوگمەی Start پیشان دەدرێت، بۆیە بنووسە چی دەفرۆشیت و چۆن داوا دەکرێت.",
          copy: "/setdescription",
        },
        {
          title: "وێنە",
          body: "لۆگۆکەت یان وێنەیەکی ڕوونی فرۆشگاکەت. وێنەی چوارگۆشە باشترە.",
          copy: "/setuserpic",
        },
        {
          title: "لیستی فەرمانەکان",
          body: "لیستە بچووکەکەی تەنیشت خانەی نامە، بۆ نموونە نرخ و گەیاندن.",
          copy: "/setcommands",
          tip: "لەوانەیە تێلێگرام کوردی وەک زمانی لیست پێشکەش نەکات. دەقە بنەڕەتییەکە کوردییەکەی تێدایە و وەشانی عەرەبی یان ئینگلیزی لەتەنیشتی زیاد دەکرێت.",
        },
      ],
    },
    share: {
      title: "هاوبەشکردنی بۆت",
      intro: "خەڵک بە لینک بۆتەکەت دەدۆزنەوە، بۆیە لەو شوێنە دایبنێ کە کڕیارەکانت لێیە.",
      steps: [
        {
          title: "لینکی تۆ",
          body: "لینکی بۆتەکەت لەم شێوەیەیە: t.me/ و دوای ئەوە ناوی بەکارهێنەرەکەت کە هەڵتبژاردووە.",
        },
        {
          title: "لینکی بەرهەم",
          body: "هەر بەرهەمێک دەتوانێت لینکی تایبەتی خۆی هەبێت: t.me/<username>?start=p_<product>. ئەو کارتە بۆت دروستیان دەکات.",
        },
        {
          title: "کۆدی QR",
          body: "لاپەڕەکە دەتوانێت کۆدی QR پیشان بدات بۆ چاپکردن لەسەر پاکێت یان دانان لە پەنجەرەی دووکان.",
        },
        {
          title: "لە کوێ دایبنێیت",
          body: "بایۆی ئینستاگرام، دوگمەی پەیجی فەیسبووک، ستۆری واتساپ، ڕیکلام و پاکێت.",
        },
        {
          title: "کڕیار چی دەبینێت",
          body: "کاتێک کەسێک Start دادەگرێت، دەقی بەخێرهاتنی فرۆشگاکەت بۆی دەنێردرێت.",
        },
      ],
    },
    test: {
      title: "تاقیکردنەوە",
      intro: "پێش ئەوەی بە کڕیارەکانت بڵێیت، خۆت تاقی بکەرەوە.",
      steps: [
        {
          title: "سڵاو لە بۆتەکەت بکە",
          body: "لینکی بۆتەکەت بکەرەوە، Start دابگرە، پاشان بنووسە نرخ.",
        },
        {
          title: "لێرە ببینە",
          body: "نامەکەت لە سندوقی نامەی تێلێگرامی ئەم لاپەڕەیە دەردەکەوێت.",
        },
        {
          title: "وەڵامی خۆکار بکەرەوە",
          body: "وەڵامی خۆکار کوژاوەیە تا خۆت دایدەگیرسێنیت. تا ئەو کاتە بۆتەکە تەنها نامەکان بۆ تۆ دەهێڵێتەوە.",
        },
        {
          title: "بۆتەکە چی دەکات",
          body: "وەڵامی نرخ و گەیاندن و بەردەستبوون دەداتەوە، داواکاری وەردەگرێت، نامەی دەنگی دەزانێت و کارتی بەرهەم دەنێرێت.",
        },
        {
          title: "کاتێک خۆت وەڵام دەدەیتەوە",
          body: "ئەگەر لە سندوقی نامەوە وەڵام بدەیتەوە، بۆتەکە ٣٠ خولەک لەو چاتە پشوو دەدات تا بەسەر یەکدا قسە نەکەن.",
        },
        {
          title: "پێویستی بە تۆ هەیە",
          body: "کاتێک بۆتەکە دڵنیا نییە، نامەکە دەچێتە بەشی پێویستی بە تۆ هەیە تا تۆ وەڵامی بدەیتەوە.",
        },
      ],
    },
    channel: {
      title: "بڵاوکردنەوە لە کەناڵی تێلێگرام",
      intro: "بۆتەکەت دەتوانێت لە کەناڵێکی خۆت بڵاو بکاتەوە.",
      steps: [
        {
          title: "کەناڵێک دروست بکە",
          body: "لە تێلێگرام کەناڵێکی نوێ دروست بکە. کەناڵی گشتی ناوێکی وەک @myshop وەردەگرێت. کەناڵی تایبەت تەنها لینکی بانگهێشتی هەیە.",
        },
        {
          title: "بۆتەکە وەک ئەدمین زیاد بکە",
          body: "ڕێکخستنەکانی کەناڵ بکەرەوە، پاشان Administrators، پاشان Add administrator، و بۆتەکەت هەڵبژێرە.",
        },
        {
          title: "مافەکانی بدەرێ",
          body: "Post messages و Edit messages و Delete messages ڕێگە پێبدە، پاشان پاشەکەوتی بکە.",
        },
        {
          title: "لێرە ببینە",
          body: "کەناڵەکە خۆی لە کارتی کەناڵەکان دەردەکەوێت. ئەگەر دەرنەکەوت، @name یان لینکی t.me لەوێ دابنێ.",
        },
        {
          title: "بڵاوکردنەوە",
          body: "لە بەشی بڵاوکردنەوە بڵاوی بکەرەوە، بۆ دواتر کاتی بۆ دابنێ، یان با پۆستی خۆکار کەناڵەکە پڕ بکات.",
        },
      ],
    },
    help: {
      title: "ئەگەر شتێک هەڵەیە",
      intro: "کێشە باوەکان و ئەوەی دەیکەیت.",
      steps: [
        {
          title: "تۆکن نادروستە یان هەڵوەشێنراوەتەوە",
          body: "@BotFather بکەرەوە، /mybots بنێرە، بۆتەکەت هەڵبژێرە، API Token دابگرە و تۆکنە نوێیەکە لەم لاپەڕەیە دابنێ.",
        },
        {
          title: "بۆتەکە بێدەنگە",
          body: "ئەمانە بپشکنە: وەڵامی خۆکار کوژاوەیە، بۆتەکە دوای وەڵامی تۆ ٣٠ خولەک پشوو دەدات، سنووری ڕۆژانە گەیشتووە، یان بڕی پلانەکەت تەواو بووە.",
        },
        {
          title: "کەناڵ نەدۆزرایەوە یان بۆت ئەدمین نییە",
          body: "بۆتەکە وەک ئەدمینی کەناڵەکە زیاد بکە لەگەڵ مافی بڵاوکردنەوە، پاشان دووبارە هەوڵ بدەرەوە.",
        },
        {
          title: "کڕیارێک بۆتەکەی بلۆک کردووە",
          body: "ناتوانیت نامە بۆ ئەو کەسە بنێریت تا دووبارە Start دابگرێت.",
        },
        {
          title: "خزمەتگوزارییەکی تر هەمان بۆت بەکاردەهێنێت",
          body: "تەنها یەک ئەپ دەتوانێت نامەکانی بۆتێک وەربگرێت. خزمەتگوزارییەکەی تر بوەستێنە، پاشان بۆتەکە لێرە دووبارە ببەستەوە.",
        },
        {
          title: "داواکاری زۆرە",
          body: "کاتێک بۆتێک لە یەک کاتدا زۆر دەنێرێت تێلێگرام خاوی دەکاتەوە. گیتواس چاوەڕێ دەکات و دووبارە هەوڵ دەداتەوە.",
        },
        {
          title: "ناوی بەکارهێنەر گیراوە",
          body: "دووبارە لە @BotFather بە /newbot بنووسە و ناوی بەکارهێنەرێکی تر تاقی بکەرەوە.",
        },
      ],
    },
    know: {
      title: "باشە بیزانیت",
      intro: "چەند شتێک دەربارەی چۆنیەتی کارکردنی بۆتی تێلێگرام.",
      steps: [
        {
          title: "چاتی تایبەت",
          body: "بۆتەکە لە چاتی تایبەتی لەگەڵ یەک کەس وەڵام دەداتەوە.",
        },
        {
          title: "لە گروپ دووری بخەرەوە",
          body: "بۆ ئەوەی خەڵک بۆتەکەت نەخەنە ناو گروپ، ئەمە بۆ @BotFather بنێرە و بۆتەکەت هەڵبژێرە، پاشان Disable.",
          copy: "/setjoingroups",
        },
        {
          title: "ژمارەی خوێندنەوە نییە",
          body: "تێلێگرام هەرگیز بە بۆت ناڵێت کێ پۆستێکی خوێندووەتەوە.",
        },
        {
          title: "کڕیار یەکەم دەنووسێت",
          body: "بۆت ناتوانێت چات لەگەڵ کەسێک دەست پێ بکات کە هەرگیز Start دانەگرتووە.",
        },
      ],
    },
  },
  ownerAlertsStep: {
    title: "ئاگاداری لە تێلێگرامی خۆتەوە وەربگرە",
    body: "لەم لاپەڕەیە دوگمەی «ئاگاداری لە تێلێگرامەکەم وەربگرە» دابگرە، لینکەکە بکەرەوە و Start دابگرە. ئینجا بۆتەکە پێت دەڵێت کاتێک نامەیەک چاوەڕێی تۆیە، داواکارییەک دێت، یان ئەکاونتێکی بەستراو ڕادەوەستێت. بۆ تاقیکردنەوەی بۆتەکە وەک کڕیار، لە ئەکاونتێکی تری تێلێگرامەوە بۆی بنووسە.",
  },
};

const ar: GuideWords = {
  title: "دليل تيليغرام",
  intro: "كل شيء من إنشاء البوت إلى النشر في قناة، خطوة بخطوة.",
  openBotFather: "افتح @BotFather",
  copy: "نسخ",
  copied: "تم النسخ",
  tokenWarning: {
    title: "أبقِ الرمز سرًّا",
    body: "الرمز هو كلمة مرور بوتك. من يملكه يتحكم بالبوت. لا تنشره ولا ترسله في محادثة أو بريد إلكتروني. يحفظه غيتواس مشفرًا ولا يرسل إلا ما تطلبه.",
    leak: "إذا تسرب: افتح @BotFather وأرسل /mybots واختر بوتك ثم اضغط API Token وألغِ الرمز لتحصل على رمز جديد. يتوقف الرمز القديم فورًا، فيبقى البوت صامتًا حتى تلصق الرمز الجديد هنا.",
  },
  consent: "هذا الرمز يتحكم ببوتك. يحفظه غيتواس مشفرًا ولا يرسل إلا ما تطلبه.",
  parts: {
    create: {
      title: "إنشاء البوت",
      intro: "يستغرق نحو 3 دقائق.",
      steps: [
        {
          title: "افتح @BotFather",
          body: "افتح تيليغرام على هاتفك أو حاسوبك وابحث عن @BotFather. تأكد من العلامة الزرقاء بجانب الاسم، أو اضغط الزر أعلاه.",
        },
        {
          title: "ابدأ بوتًا جديدًا",
          body: "اضغط Start ثم أرسل هذه الرسالة.",
          copy: "/newbot",
        },
        {
          title: "اختر اسمًا",
          body: "يسألك BotFather عن اسم. هذا ما يراه العملاء. المسافات والحروف الكردية أو العربية مقبولة. اسم متجرك مناسب.",
        },
        {
          title: "اختر اسم مستخدم",
          body: "أرسل الآن اسم مستخدم: حروف لاتينية وأرقام وشرطة سفلية، من 5 إلى 32 حرفًا، ويجب أن ينتهي بـ bot.",
          copy: "erbil_shoes_bot",
          tip: "إذا كان محجوزًا جرّب اسمًا آخر. رابط المشاركة مبني عليه، فاختره بعناية.",
        },
        {
          title: "انسخ الرمز",
          body: "يرد BotFather برمز طويل يشبه 123456789:AA... بعد عبارة Use this token to access the HTTP API. المس الرمز لنسخه.",
          warn: "الرمز هو كلمة مرور بوتك. لا تنشره ولا ترسله لأحد.",
        },
        {
          title: "الصقه هنا",
          body: "الصق الرمز في الخانة الموجودة في هذه الصفحة واضغط ربط. يتحقق غيتواس منه ويجهز كل شيء بنفسه.",
          tip: "يبدأ البوت بالرد فقط عندما تشغّل الردود التلقائية.",
        },
      ],
    },
    dress: {
      title: "تجهيز البوت",
      intro: "افعل ذلك من بطاقة ملف البوت في هذه الصفحة، أو يدويًا في @BotFather بالأوامر أدناه.",
      steps: [
        {
          title: "الاسم",
          body: "حتى 64 حرفًا. هذا هو الاسم في أعلى المحادثة.",
          copy: "/setname",
        },
        {
          title: "نبذة قصيرة",
          body: "حتى 120 حرفًا. تظهر في ملف البوت وعند مشاركة الرابط.",
          copy: "/setabouttext",
        },
        {
          title: "الوصف",
          body: "حتى 512 حرفًا. يظهر فوق زر Start، فاكتب ما تبيعه وطريقة الطلب.",
          copy: "/setdescription",
        },
        {
          title: "الصورة",
          body: "شعارك أو صورة واضحة لمتجرك. الصورة المربعة تبدو أفضل.",
          copy: "/setuserpic",
        },
        {
          title: "قائمة الأوامر",
          body: "القائمة الصغيرة بجانب خانة الرسالة، مثل السعر والتوصيل.",
          copy: "/setcommands",
          tip: "قد لا يعرض تيليغرام الكردية كلغة للقائمة. النص الافتراضي يحمل الكردية، وتُضاف بجانبه نسخ بالعربية أو الإنجليزية.",
        },
      ],
    },
    share: {
      title: "مشاركة البوت",
      intro: "يجد الناس بوتك عبر رابط، فضعه حيث يوجد مشترون.",
      steps: [
        {
          title: "رابطك",
          body: "رابط بوتك هو t.me/ يتبعه اسم المستخدم الذي اخترته.",
        },
        {
          title: "روابط المنتجات",
          body: "يمكن لكل منتج رابطه الخاص: t.me/<username>?start=p_<product>. تنشئها لك بطاقة ملف البوت.",
        },
        {
          title: "رمز QR",
          body: "يمكن للصفحة عرض رمز QR لطباعته على العبوات أو وضعه في واجهة المتجر.",
        },
        {
          title: "أين تضعه",
          body: "نبذة حسابك في إنستغرام، زر صفحة فيسبوك، حالة واتساب، الإعلانات والعبوات.",
        },
        {
          title: "ما يراه المشتري",
          body: "عندما يضغط أحدهم Start يصله نص الترحيب الخاص بمتجرك.",
        },
      ],
    },
    test: {
      title: "جرّبه",
      intro: "جرّبه بنفسك قبل أن تخبر مشتريك.",
      steps: [
        {
          title: "ألقِ التحية على بوتك",
          body: "افتح رابط بوتك واضغط Start ثم اكتب السعر.",
        },
        {
          title: "شاهدها هنا",
          body: "تظهر رسالتك في صندوق رسائل تيليغرام في هذه الصفحة.",
        },
        {
          title: "شغّل الردود التلقائية",
          body: "الردود التلقائية متوقفة حتى تشغّلها. إلى ذلك الحين يحفظ البوت الرسائل لك فقط.",
        },
        {
          title: "ماذا يفعل البوت",
          body: "يجيب عن السعر والتوصيل والتوفر، ويستقبل الطلبات، ويفهم الرسائل الصوتية، ويرسل بطاقات المنتجات.",
        },
        {
          title: "عندما تجيب بنفسك",
          body: "إذا رددت من صندوق الرسائل، يرتاح البوت 30 دقيقة في تلك المحادثة حتى لا تتحدثا معًا.",
        },
        {
          title: "يحتاجك",
          body: "عندما لا يكون البوت متأكدًا، تذهب الرسالة إلى قسم يحتاجك لتجيب عنها.",
        },
      ],
    },
    channel: {
      title: "النشر في قناة تيليغرام",
      intro: "يستطيع بوتك النشر في قناة تملكها.",
      steps: [
        {
          title: "أنشئ قناة",
          body: "أنشئ قناة جديدة في تيليغرام. القناة العامة تحصل على اسم مثل @myshop. القناة الخاصة لها رابط دعوة فقط.",
        },
        {
          title: "أضف بوتك مشرفًا",
          body: "افتح إعدادات القناة ثم Administrators ثم Add administrator واختر بوتك.",
        },
        {
          title: "امنحه الصلاحيات",
          body: "اسمح بـ Post messages و Edit messages و Delete messages ثم احفظ.",
        },
        {
          title: "شاهدها هنا",
          body: "تظهر القناة تلقائيًا في بطاقة القنوات. إن لم تظهر فالصق الاسم @name أو رابط t.me هناك.",
        },
        {
          title: "انشر",
          body: "انشر من قسم النشر، أو جدول منشورًا لوقت لاحق، أو دع النشر التلقائي يملأ القناة.",
        },
      ],
    },
    help: {
      title: "إذا حدث خطأ",
      intro: "المشكلات الشائعة وما تفعله.",
      steps: [
        {
          title: "الرمز غير صالح أو ملغى",
          body: "افتح @BotFather وأرسل /mybots واختر بوتك واضغط API Token ثم الصق الرمز الجديد في هذه الصفحة.",
        },
        {
          title: "البوت صامت",
          body: "افحص ما يلي: الردود التلقائية متوقفة، أو البوت يرتاح 30 دقيقة بعد ردك، أو بلغت الحد اليومي، أو انتهى رصيد باقتك.",
        },
        {
          title: "القناة غير موجودة أو البوت ليس مشرفًا",
          body: "أضف البوت مشرفًا في القناة مع صلاحية النشر ثم حاول مرة أخرى.",
        },
        {
          title: "مشترٍ حظر البوت",
          body: "لا يمكنك مراسلة هذا الشخص حتى يضغط Start من جديد.",
        },
        {
          title: "خدمة أخرى تستخدم البوت نفسه",
          body: "تطبيق واحد فقط يستطيع استقبال رسائل البوت. أوقف الخدمة الأخرى ثم اربط البوت هنا من جديد.",
        },
        {
          title: "طلبات كثيرة",
          body: "يبطئ تيليغرام البوت عندما يرسل الكثير دفعة واحدة. ينتظر غيتواس ثم يعيد المحاولة.",
        },
        {
          title: "اسم المستخدم محجوز",
          body: "اطلب من @BotFather من جديد بالأمر /newbot وجرّب اسم مستخدم آخر.",
        },
      ],
    },
    know: {
      title: "معلومات مفيدة",
      intro: "بعض الأمور عن طريقة عمل بوتات تيليغرام.",
      steps: [
        {
          title: "المحادثات الخاصة",
          body: "يجيب البوت في المحادثات الخاصة مع شخص واحد.",
        },
        {
          title: "أبقه خارج المجموعات",
          body: "لمنع إضافة بوتك إلى المجموعات أرسل هذا إلى @BotFather واختر بوتك ثم Disable.",
          copy: "/setjoingroups",
        },
        {
          title: "لا عدّاد للقراءة",
          body: "لا يخبر تيليغرام البوت أبدًا من قرأ منشورًا.",
        },
        {
          title: "المشتري يكتب أولًا",
          body: "لا يستطيع البوت بدء محادثة مع من لم يضغط Start قط.",
        },
      ],
    },
  },
  ownerAlertsStep: {
    title: "استلم التنبيهات على تيليغرام الخاص بك",
    body: "في هذه الصفحة اضغط زر «استلم التنبيهات على تيليغرام الخاص بي» وافتح الرابط واضغط Start. بعدها يخبرك البوت عندما تنتظرك رسالة أو يصل طلب أو يتوقف حساب مرتبط. لتجربة البوت كمشترٍ اكتب له من حساب تيليغرام آخر.",
  },
};

const ALL: Record<Lang, GuideWords> = { en, ckb, ar };

export function telegramGuideWords(lang: Lang): GuideWords {
  return ALL[lang] ?? ckb;
}

export function stepsOf(words: GuideWords, part: GuidePartId, ownerAlerts = false): GuideStep[] {
  const steps = words.parts[part].steps;
  // Owner alerts (PLAN-3): the step is added at the end of the test part only when the caller says the flag is on.
  return ownerAlerts && part === "test" ? [...steps, words.ownerAlertsStep] : steps;
}
