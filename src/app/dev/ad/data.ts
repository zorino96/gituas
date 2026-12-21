// Sample data for /dev/ad: a made-up shoe shop ("پێڵاوی ئاسۆ") with made-up buyers, so the real screens can be
// filmed for an ad without any real customer's name, message or number. sample(lang) gives the same shop in the
// app's language: Sorani (the default, exactly as first filmed), Arabic (Iraqi buyers in Baghdad and Basra, one
// Sorani chat kept) or English.
import type { ComponentProps } from "react";

import type { CommentsClient } from "@/app/app/comments/comments-client";
import type { MessagesClient } from "@/app/app/messages/messages-client";
import type { OrdersClient } from "@/app/app/orders/orders-client";
import type { VideoClient } from "@/app/app/video/video-client";
import type { PublishClient } from "@/app/app/publish/publish-client";
import type { BoostClient } from "@/app/app/boost/boost-client";
import type { Lang } from "@/lib/i18n";
import { targetingFor } from "@/lib/orders/targeting";
import { cityHashtags } from "@/lib/orders/hashtags";

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();

/** A square product picture drawn as SVG (an emoji on the shop's colours). */
export function thumb(emoji: string, a: string, b: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs><radialGradient id="g" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs><rect width="600" height="600" fill="url(#g)"/><text x="300" y="370" font-size="300" text-anchor="middle">${emoji}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
/** A product photo made with the shop's own AI picture feature (public/demo/ai-shoe.jpg). */
const SHOE = "/demo/ai-shoe.jpg";
const SHOE2 = SHOE;
const BOOT = thumb("🥾", "#e8b48a", "#5a2d12");

type Msg = [string, string, boolean, number]; // id, text, fromUs, minutes ago
type Chat = { platform: "FB" | "IG"; id: string; who: string; name: string; at: number; msgs: Msg[] };
type Comment = [string, string, string, number, string]; // id, author, text, minutes ago, reply name
type OrderRow = [string, string, string, string, string, string, string, string]; // id, name, city, variant, status, source, collect, phone

/** Every word of the sample shop, per language. */
type Text = {
  shop: string;
  product: string;
  reply: (name: string) => string;
  postCaption: string;
  comments: Comment[];
  spam: Comment[];
  spamHidden: [string, string][]; // the two hidden spam comments (author, text)
  chats: Chat[];
  orders: OrderRow[];
  variants: string[];
  cityCards: [string, number, number][];
  videoCaption: string;
  videoWhy: string;
  scheduled: [string, string];
  readyCaption: string;
  audienceCities: string[];
  languages: string[];
  interests: string[];
  angles: string[];
  questions: string[];
  targetCities: string[];
  worked: string[];
  postShort: string;
  hoursPost: string;
  advice: { reason: string; platformWhy: string; interests: string[]; locations: string[]; creativeNotes: string[]; observations: string[] };
  insightsTop: [string, string, string];
};

const CKB: Text = {
  shop: "پێڵاوی ئاسۆ",
  product: "پێڵاوی وەرزشی ئێیر",
  reply: (name) => `سڵاو ${name} گیان 🌙 وردەکارییەکانمان لە نامەدا بۆت نارد`,
  postCaption: "پێڵاوی وەرزشی نوێ 🔥 قەبارە ٣٩ تا ٤٤ · گەیاندن بۆ هەموو شارەکان",
  comments: [
    ["c1", "hevi.erbil", "نرخی چەندە؟", 3, "هێڤی"],
    ["c2", "aso_duhok", "گەیاندن هەیە بۆ دهۆک؟", 5, "ئاسۆ"],
    ["c3", "shno.k", "نرخ؟ 😍", 8, "شنۆ"],
    ["c4", "dana_slemani", "قەبارەی ٤٢ ماوە؟", 11, "دانا"],
  ],
  spam: [
    ["s1", "lava.k", "زۆر جوانە، چۆن داوای بکەم؟ ❤️", 2, "لاڤا"],
    ["s3", "karwan_kirkuk", "گەیاندن بۆ کەرکوک هەیە؟", 6, "کاروان"],
  ],
  spamHidden: [
    ["win.money.now", "💰 پارە ببەرەوە، کلیک لە لینکی بایۆ بکە"],
    ["follow4follow.iq", "فۆڵۆم بکە فۆڵۆت دەکەم 🔁🔁🔁"],
  ],
  chats: [
    {
      platform: "FB",
      id: "m1",
      who: "u1",
      name: "ڕێژنە ئەحمەد",
      at: 1,
      msgs: [
        ["a1", "سڵاو، ئەم پێڵاوە قەبارەی ٤٠ هەیە؟ نرخی چەندە؟", false, 4],
        ["a2", "سڵاو ڕێژنە گیان 🌸 بەڵێ قەبارەی ٤٠ هەیە. نرخی ٢٧،٠٠٠ دینارە، گەیاندن بۆ هەموو شارەکان ١-٢ ڕۆژ 🚚", true, 4],
        ["a3", "زۆر باشە، دەمەوێت 👍", false, 2],
        ["a4", "دەستت خۆش 🌙 تکایە ناو و ژمارەی مۆبایل و شارەکەت بنووسە بۆ تۆمارکردنی داواکارییەکە", true, 1],
      ],
    },
    {
      platform: "IG",
      id: "m2",
      who: "u2",
      name: "karwan.slemani",
      at: 6,
      msgs: [
        ["b1", "🎤 دوو دانەم دەوێت، دەتوانن بینێرن بۆ سلێمانی؟", false, 7],
        ["b2", "بەڵێ کاروان گیان، دوو دانە بۆ سلێمانی دەنێرین 🚚 ناو و ژمارەکەت بنووسە تکایە", true, 6],
      ],
    },
    {
      platform: "IG",
      id: "m3",
      who: "u3",
      name: "shno.k",
      at: 12,
      msgs: [
        ["c1", "قەبارەی ٣٨ هەیە؟", false, 13],
        ["c2", "سڵاو شنۆ گیان، قەبارەکان ٣٩ تا ٤٤ن 🌸 دەتەوێت ٣٩ بۆت بپارێزین؟", true, 12],
      ],
    },
  ],
  orders: [
    ["o1", "ڕێژنە ئەحمەد", "erbil", "٤٠", "NEW", "DM", "done", "9647501112233"],
    ["o2", "کاروان عومەر", "sulaymaniyah", "٤٢ × ٢", "CONFIRMED", "DM", "done", "9647702223344"],
    ["o3", "هێڤی", "duhok", "٣٩", "NEW", "COMMENT", "confirm", "9647513334455"],
    ["o4", "دانا", "kirkuk", "٤٢", "SENT", "COMMENT", "done", "9647714445566"],
    ["o5", "لاڤا", "erbil", "٤١", "DELIVERED", "DM", "done", "9647505556677"],
  ],
  variants: ["٣٩", "٤٠", "٤١", "٤٢"],
  cityCards: [
    ["هەولێر", 14, 378000],
    ["سلێمانی", 9, 243000],
    ["دهۆک", 5, 135000],
    ["کەرکوک", 3, 81000],
  ],
  videoCaption: "پێڵاوی هاوینە 🔥 سووک و جوان · گەیاندن بۆ هەموو شارەکان",
  videoWhy: "ئەم هەفتەیە زۆرترین پرسیار لەسەر پێڵاوی وەرزشی بووە، و لە هەولێر و سلێمانی زۆرترین داواکاری هاتووە.",
  scheduled: ["کۆلێکشنی نوێی هاوین 🔥", "داشکاندنی کۆتایی هەفتە"],
  readyCaption: "پێڵاوی وەرزشی نوێ 🔥 سووک و جوان، قەبارە ٣٩ تا ٤٤\nگەیاندن بۆ هەموو شارەکان 🚚 بۆ داواکردن نامە بنێرە",
  audienceCities: ["erbil", "sulaymaniyah", "duhok", "kirkuk"],
  languages: ["ckb", "ar"],
  interests: ["پێڵاوی وەرزشی", "مۆدە", "وەرزش و ڕاکردن"],
  angles: ["سووک و گونجاو بۆ هەموو ڕۆژێک", "گەیاندن بۆ هەموو شارەکان"],
  questions: ["نرخی چەندە؟", "قەبارەی ٤٢ هەیە؟"],
  targetCities: ["erbil", "sulaymaniyah", "duhok", "kirkuk", "halabja"],
  worked: ["#پێڵاو", "#هەولێر_سلێمانی_دهۆک", "#sneakers"],
  postShort: "پێڵاوی وەرزشی نوێ 🔥 قەبارە ٣٩ تا ٤٤",
  hoursPost: "کاتی کارکردنمان: ١٠ی بەیانی تا ١٠ی شەو",
  advice: {
    reason: "ئەم پۆستە زۆرترین نامە و داواکاری هێناوە؛ پرسیارەکان زیاتر لەسەر نرخ و قەبارەن.",
    platformWhy: "کڕیارەکانت زیاتر لە ئینستاگرام نامە دەنێرن.",
    interests: ["پێڵاوی وەرزشی", "مۆدە"],
    locations: ["erbil", "sulaymaniyah", "duhok"],
    creativeNotes: ["وێنەکە ڕوون و ڕووناکە", "نرخ لە ناو نامەدا بنێرە"],
    observations: ["٥٨ کۆمێنت، زۆربەیان «نرخی چەندە؟»", "١٢ داواکاری لەم پۆستەوە"],
  },
  insightsTop: ["پێڵاوی وەرزشی نوێ 🔥 قەبارە ٣٩ تا ٤٤", "کۆلێکشنی هاوین گەیشت", "پێڵاوی چیا بۆ زستان"],
};

// Iraqi Arabic buyers (Baghdad, Basra, Mosul); one Sorani chat stays, as the shop answers both.
const AR: Text = {
  shop: "أحذية الأفق",
  product: "حذاء رياضي إير",
  reply: (name) => `هلا ${name} 🌙 دزّينالك التفاصيل والسعر على الخاص`,
  postCaption: "حذاء رياضي جديد 🔥 قياسات ٣٩ إلى ٤٤ · توصيل لكل المحافظات",
  comments: [
    ["c1", "zahraa.bgd", "بيش؟", 3, "زهراء"],
    ["c2", "ali_basra", "يوصل للبصرة؟", 5, "علي"],
    ["c3", "noor.k", "شكد سعره؟ 😍", 8, "نور"],
    ["c4", "hussein_mosul", "قياس ٤٢ موجود؟", 11, "حسين"],
  ],
  spam: [
    ["s1", "maryam.iq", "يجنن، شلون أطلبه؟ ❤️", 2, "مريم"],
    ["s3", "ahmed_najaf", "توصلون للنجف؟", 6, "أحمد"],
  ],
  spamHidden: [
    ["win.money.now", "💰 اربح فلوس، اضغط الرابط بالبايو"],
    ["follow4follow.iq", "تابعني أتابعك 🔁🔁🔁"],
  ],
  chats: [
    {
      platform: "FB",
      id: "m1",
      who: "u1",
      name: "زهراء أحمد",
      at: 1,
      msgs: [
        ["a1", "هلا، هذا الحذاء بيه قياس ٤٠؟ بيش؟", false, 4],
        ["a2", "هلا بيج زهراء 🌸 إي، قياس ٤٠ موجود. سعره ٢٧ ألف دينار، والتوصيل لكل المحافظات خلال ١-٢ يوم 🚚", true, 4],
        ["a3", "تمام، أريده 👍", false, 2],
        ["a4", "تدللين 🌙 اكتبيلي اسمج ورقم الموبايل والمدينة حتى نسجل الطلب", true, 1],
      ],
    },
    {
      platform: "IG",
      id: "m2",
      who: "u2",
      name: "ali.basra",
      at: 6,
      msgs: [
        ["b1", "🎤 أريد زوجين، تكدرون تدزوهم للبصرة؟", false, 7],
        ["b2", "أكيد علي، نوصل الزوجين للبصرة 🚚 اكتبلي اسمك ورقمك رجاءً", true, 6],
      ],
    },
    CKB.chats[2],
  ],
  orders: [
    ["o1", "زهراء أحمد", "baghdad", "٤٠", "NEW", "DM", "done", "9647701112233"],
    ["o2", "علي حسن", "basra", "٤٢ × ٢", "CONFIRMED", "DM", "done", "9647802223344"],
    ["o3", "نور", "baghdad", "٣٩", "NEW", "COMMENT", "confirm", "9647813334455"],
    ["o4", "حسين", "nineveh", "٤٢", "SENT", "COMMENT", "done", "9647714445566"],
    ["o5", "مريم", "erbil", "٤١", "DELIVERED", "DM", "done", "9647505556677"],
  ],
  variants: ["٣٩", "٤٠", "٤١", "٤٢"],
  cityCards: [
    ["بغداد", 14, 378000],
    ["البصرة", 9, 243000],
    ["أربيل", 5, 135000],
    ["الموصل", 3, 81000],
  ],
  videoCaption: "حذاء الصيف 🔥 خفيف وأنيق · توصيل لكل المحافظات",
  videoWhy: "هذا الأسبوع أكثر الأسئلة كانت عن الحذاء الرياضي، وأكثر الطلبات جاءت من بغداد والبصرة.",
  scheduled: ["تشكيلة الصيف الجديدة 🔥", "تخفيضات نهاية الأسبوع"],
  readyCaption: "حذاء رياضي جديد 🔥 خفيف وأنيق، قياسات ٣٩ إلى ٤٤\nتوصيل لكل المحافظات 🚚 للطلب راسلنا",
  audienceCities: ["baghdad", "basra", "erbil", "nineveh"],
  languages: ["ar", "ckb"],
  interests: ["أحذية رياضية", "موضة", "رياضة وركض"],
  angles: ["خفيف ومريح لكل يوم", "توصيل لكل المحافظات"],
  questions: ["بيش؟", "قياس ٤٢ موجود؟"],
  targetCities: ["baghdad", "basra", "erbil", "nineveh", "najaf"],
  worked: ["#أحذية", "#بغداد_البصرة", "#sneakers"],
  postShort: "حذاء رياضي جديد 🔥 قياسات ٣٩ إلى ٤٤",
  hoursPost: "أوقات الدوام: من ١٠ الصبح لـ ١٠ بالليل",
  advice: {
    reason: "هذا المنشور جاب أكثر رسائل وطلبات؛ أغلب الأسئلة عن السعر والقياس.",
    platformWhy: "زبائنك يراسلون أكثر على إنستغرام.",
    interests: ["أحذية رياضية", "موضة"],
    locations: ["baghdad", "basra", "erbil"],
    creativeNotes: ["الصورة واضحة ومضيئة", "أرسل السعر بالرسائل الخاصة"],
    observations: ["٥٨ تعليقاً، أغلبها «بيش؟»", "١٢ طلباً من هذا المنشور"],
  },
  insightsTop: ["حذاء رياضي جديد 🔥 قياسات ٣٩ إلى ٤٤", "وصلت تشكيلة الصيف", "حذاء جبلي للشتاء"],
};

// English: the same Kurdistan shop, written in English (one Sorani chat stays).
const EN: Text = {
  shop: "Aso Shoes",
  product: "Air sports shoe",
  reply: (name) => `Hi ${name} 🌙 we've sent you the details and price in a message`,
  postCaption: "New sports shoes 🔥 sizes 39 to 44 · delivery to every city",
  comments: [
    ["c1", "hevi.erbil", "How much?", 3, "Hevi"],
    ["c2", "aso_duhok", "Do you deliver to Duhok?", 5, "Aso"],
    ["c3", "shno.k", "Price? 😍", 8, "Shno"],
    ["c4", "dana_slemani", "Is size 42 still available?", 11, "Dana"],
  ],
  spam: [
    ["s1", "lava.k", "So nice, how do I order? ❤️", 2, "Lava"],
    ["s3", "karwan_kirkuk", "Do you deliver to Kirkuk?", 6, "Karwan"],
  ],
  spamHidden: [
    ["win.money.now", "💰 Win money, click the link in bio"],
    ["follow4follow.iq", "Follow me, I follow back 🔁🔁🔁"],
  ],
  chats: [
    {
      platform: "FB",
      id: "m1",
      who: "u1",
      name: "Rezhna Ahmed",
      at: 1,
      msgs: [
        ["a1", "Hi, do you have this shoe in size 40? How much is it?", false, 4],
        ["a2", "Hi Rezhna 🌸 Yes, size 40 is in stock. It's 27,000 IQD, with delivery to every city in 1-2 days 🚚", true, 4],
        ["a3", "Great, I'll take it 👍", false, 2],
        ["a4", "Thank you 🌙 Please send your name, phone number and city so we can place the order", true, 1],
      ],
    },
    {
      platform: "IG",
      id: "m2",
      who: "u2",
      name: "karwan.slemani",
      at: 6,
      msgs: [
        ["b1", "🎤 I'd like two pairs, can you send them to Sulaymaniyah?", false, 7],
        ["b2", "Sure Karwan, two pairs to Sulaymaniyah 🚚 Please send your name and number", true, 6],
      ],
    },
    CKB.chats[2],
  ],
  orders: [
    ["o1", "Rezhna Ahmed", "erbil", "40", "NEW", "DM", "done", "9647501112233"],
    ["o2", "Karwan Omar", "sulaymaniyah", "42 × 2", "CONFIRMED", "DM", "done", "9647702223344"],
    ["o3", "Hevi", "duhok", "39", "NEW", "COMMENT", "confirm", "9647513334455"],
    ["o4", "Dana", "kirkuk", "42", "SENT", "COMMENT", "done", "9647714445566"],
    ["o5", "Lava", "erbil", "41", "DELIVERED", "DM", "done", "9647505556677"],
  ],
  variants: ["39", "40", "41", "42"],
  cityCards: [
    ["Erbil", 14, 378000],
    ["Sulaymaniyah", 9, 243000],
    ["Duhok", 5, 135000],
    ["Kirkuk", 3, 81000],
  ],
  videoCaption: "Summer shoes 🔥 light and stylish · delivery to every city",
  videoWhy: "This week most questions were about the sports shoe, and most orders came from Erbil and Sulaymaniyah.",
  scheduled: ["New summer collection 🔥", "Weekend sale"],
  readyCaption: "New sports shoes 🔥 light and stylish, sizes 39 to 44\nDelivery to every city 🚚 message us to order",
  audienceCities: ["erbil", "sulaymaniyah", "duhok", "kirkuk"],
  languages: ["ckb", "ar", "en"],
  interests: ["Sports shoes", "Fashion", "Running"],
  angles: ["Light and comfy for every day", "Delivery to every city"],
  questions: ["How much?", "Is size 42 available?"],
  targetCities: ["erbil", "sulaymaniyah", "duhok", "kirkuk", "halabja"],
  worked: ["#shoes", "#erbil_sulaymaniyah_duhok", "#sneakers"],
  postShort: "New sports shoes 🔥 sizes 39 to 44",
  hoursPost: "Open from 10 am to 10 pm",
  advice: {
    reason: "This post brought the most messages and orders; most questions are about price and size.",
    platformWhy: "Your buyers message you more on Instagram.",
    interests: ["Sports shoes", "Fashion"],
    locations: ["erbil", "sulaymaniyah", "duhok"],
    creativeNotes: ["The photo is clear and bright", "Send the price in a message"],
    observations: ["58 comments, most of them \"How much?\"", "12 orders from this post"],
  },
  insightsTop: ["New sports shoes 🔥 sizes 39 to 44", "The summer collection is here", "Hiking boots for winter"],
};

const TEXT: Record<Lang, Text> = { ckb: CKB, ar: AR, en: EN } as Record<Lang, Text>;

type CommentsProps = ComponentProps<typeof CommentsClient>;
type MessagesProps = ComponentProps<typeof MessagesClient>;
type OrdersProps = ComponentProps<typeof OrdersClient>;
type VideoProps = ComponentProps<typeof VideoClient>;
type PublishProps = ComponentProps<typeof PublishClient>;
type BoostProps = ComponentProps<typeof BoostClient>;

/** The sample shop in one language. */
export function sample(lang: Lang) {
  const x = TEXT[lang] ?? CKB;
  const SHOP = x.shop;

  // ── comments ──
  const reply = (id: string, name: string) => ({ id, author: SHOP, text: x.reply(name), createdAt: ago(1), fromUs: true });
  const asComment = ([id, author, text, min, name]: Comment, r: string) => ({ platform: "IG" as const, id, postId: "p1", author, text, createdAt: ago(min), hidden: false, fromUs: false, replies: [reply(r, name)] });
  const comments: CommentsProps = {
    initialPosts: [
      {
        platform: "IG",
        id: "p1",
        caption: x.postCaption,
        thumbUrl: SHOE,
        createdAt: ago(95),
        commentCount: 5,
        comments: x.comments.map((c, i) => asComment(c, `r${i + 1}`)),
      },
    ],
    errors: [],
    outcomes: { c1: { outcome: "AUTO_REPLIED", reason: null }, c2: { outcome: "AUTO_REPLIED", reason: null }, c3: { outcome: "AUTO_REPLIED", reason: null }, c4: { outcome: "AUTO_REPLIED", reason: null } },
    whatsappPath: "/w/aso",
    connected: { FB: true, IG: true },
  };

  const spam: CommentsProps = {
    ...comments,
    initialPosts: [
      {
        ...comments.initialPosts[0],
        commentCount: 6,
        comments: [
          asComment(x.spam[0], "sr1"),
          { platform: "IG", id: "s2", postId: "p1", author: x.spamHidden[0][0], text: x.spamHidden[0][1], createdAt: ago(4), hidden: true, fromUs: false, replies: [] },
          asComment(x.spam[1], "sr3"),
          { platform: "IG", id: "s4", postId: "p1", author: x.spamHidden[1][0], text: x.spamHidden[1][1], createdAt: ago(7), hidden: true, fromUs: false, replies: [] },
        ],
      },
    ],
    outcomes: { s1: { outcome: "AUTO_REPLIED", reason: null }, s3: { outcome: "AUTO_REPLIED", reason: null } },
  };

  // ── messages ──
  const messages: MessagesProps = {
    initial: x.chats.map((c) => ({
      platform: c.platform,
      id: c.id,
      participantId: c.who,
      participantName: c.name,
      withinWindow: true,
      updatedAt: ago(c.at),
      messages: c.msgs.map(([id, text, fromUs, min]) => ({ id, text, fromUs, createdAt: ago(min) })),
    })),
    flags: {},
    orderBuyers: ["u1"],
    unreadable: 0,
    errors: [],
    whatsappPath: "/w/aso",
    connected: { FB: true, IG: true },
  };

  // ── orders ──
  const order = ([id, name, city, variant, status, source, collect, phone]: OrderRow) => ({
    id,
    customerName: name,
    phone,
    city,
    address: null,
    productId: "pr1",
    productName: x.product,
    variantLabel: variant,
    amountMinor: 27000,
    currency: "IQD",
    deliveryFeeMinor: 5000,
    cod: true,
    status,
    source,
    note: null,
    collect,
    codOutcome: null,
    priorBadCod: 0,
  });
  const orders: OrdersProps = {
    orders: x.orders.map(order),
    cityCards: [{ currency: "IQD", rows: x.cityCards.map(([city, count, totalMinor]) => ({ city, count, totalMinor })) }],
    products: [{ id: "pr1", name: x.product, variants: x.variants.map((label) => ({ label, amountMinor: 27000, currency: "IQD", inStock: true })) }],
    week: { orders: 31, prevOrders: 19, totals: { IQD: 837000 }, topProduct: x.product, cancelled: 1 },
  };

  // ── AI video ──
  const video: VideoProps = {
    storeId: "s1",
    stores: [{ id: "s1", name: SHOP }],
    canFb: true,
    canIg: true,
    products: [{ id: "pr1", name: x.product, hasPhoto: true }],
    allowances: { LITE: { limit: 30, used: 6, left: 24 }, PRO: { limit: 4, used: 1, left: 3 } },
    auto: { mode: "PUBLISH", tier: "LITE", hour: 19 },
    jobs: [
      { id: "j1", tier: "LITE", status: "RENDERING", source: "AUTO", topic: null, productName: x.product, caption: null, videoUrl: null, error: null, createdAt: ago(2), postedAt: null, objective: "new_arrival", why: null, look: null, comments: null, orders: null },
      { id: "j2", tier: "LITE", status: "POSTED", source: "AUTO", topic: null, productName: x.product, caption: x.videoCaption, videoUrl: "/demo/sample.webm", error: null, createdAt: ago(1440), postedAt: ago(1400), objective: "sell_product", why: null, look: null, comments: 23, orders: 4 },
    ],
    configure: true,
    workspaceId: "dev-ad",
    today: { used: 0, max: 1 },
    aiPercent: 22,
    refs: [],
    refLimits: { images: 8, videos: 3, imageMb: 10, videoMb: 60 },
    plan: {
      objective: "new_arrival",
      why: x.videoWhy,
      format: "showcase",
      priceMode: "conversion",
      cta: "dm",
      urgent: false,
      product: x.product,
      boost: { worth: true, cities: x.advice.locations.slice(0, 2), note: "" },
      source: "model",
    },
    notes: "",
  };

  // ── publish ──
  const publish: PublishProps = {
    workspaceId: "dev-ad",
    accounts: { FB: SHOP, IG: "@aso.shoes", TT: "@aso.shoes", YT: SHOP, TG: null },
    accountLists: { FB: [{ id: "f1", name: SHOP, avatarUrl: null }], IG: [{ id: "i1", name: "@aso.shoes", avatarUrl: null }], TT: [], YT: [], TG: [] },
    products: [{ id: "pr1", name: x.product }],
    scheduled: [
      { id: "sc1", runAt: new Date(now + 15 * 3_600_000).toISOString(), caption: x.scheduled[0], targets: ["FB", "IG"], status: "PENDING", lastError: null },
      { id: "sc2", runAt: new Date(now + 39 * 3_600_000).toISOString(), caption: x.scheduled[1], targets: ["FB", "IG"], status: "PENDING", lastError: null },
    ],
    ai: { storeId: "s1", paid: true, image: { on: true, configured: true, month: 6 }, video: null, productStores: { pr1: "s1" } },
  };
  const publishReady: PublishProps = {
    ...publish,
    initial: {
      productId: "pr1",
      caption: x.readyCaption,
      media: { url: SHOE2, pathname: "dev/shoe.png", type: "IMAGE" },
      targets: ["FB", "IG"],
    },
  };

  // ── boost ──
  const audience = { cities: x.audienceCities, hours: [21, 20, 22, 14], languages: x.languages, products: [x.product], messages: 312, orders: 64 };
  const ai = { interests: x.interests, angles: x.angles, questions: x.questions, note: "", genderLean: "mixed" as const };
  const boost: BoostProps = {
    business: SHOP,
    igElsewhere: null,
    audience,
    boost: {
      targeting: targetingFor(audience, null, x.targetCities, ai),
      ig: null,
      ai: { ...ai, basedOn: 312, updatedAt: ago(600) },
      worked: x.worked,
      cityTags: cityHashtags(audience.cities),
    },
    posts: [
      { platform: "IG", account: "i1", id: "p1", caption: x.postShort, thumbUrl: SHOE, permalink: null, createdAt: ago(1500), mediaType: "IMAGE", likes: 412, comments: 58, messages: 41, orders: 12, productName: x.product },
      { platform: "FB", account: "f1", id: "p2", caption: x.hoursPost, thumbUrl: BOOT, permalink: null, createdAt: ago(4000), mediaType: "IMAGE", likes: 31, comments: 2, messages: 0, orders: 0, productName: null },
    ],
    saved: {
      "IG:p1": {
        at: ago(30),
        basedOn: { likes: 412, comments: 58, messages: 41, orders: 12 },
        advice: {
          worthBoosting: true,
          reason: x.advice.reason,
          bestPlatform: "IG",
          platformWhy: x.advice.platformWhy,
          objective: "messages",
          ageMin: 18,
          ageMax: 34,
          gender: "all",
          interests: x.advice.interests,
          locations: x.advice.locations,
          dailyIqd: [7000, 15000],
          creativeScore: 9,
          creativeNotes: x.advice.creativeNotes,
          observations: x.advice.observations,
        },
      },
    },
    errors: [],
    left: 28,
    accounts: { fb: SHOP, ig: "@aso.shoes" },
  };

  const insightsTop = [
    { id: "p1", platform: "IG" as const, caption: x.insightsTop[0], n: 58, img: SHOE },
    { id: "p2", platform: "FB" as const, caption: x.insightsTop[1], n: 34, img: thumb("👟", "#9fd3ff", "#1d3f7a") },
    { id: "p3", platform: "IG" as const, caption: x.insightsTop[2], n: 21, img: thumb("🥾", "#e8b48a", "#5a2d12") },
  ];

  return { SHOP, comments, spam, messages, orders, video, publish, publishReady, boost, insightsTop };
}
