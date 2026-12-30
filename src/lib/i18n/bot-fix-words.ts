// Why the bot is silent and what to press: the words of the Today and Automation cards and of the two web pushes to a shop
// (a connection that stopped; buyers and orders waiting). Kurdish is Sorani.

import type { Lang } from "./lang";

const SIDE: Record<Lang, Record<string, string>> = {
  ckb: { META_FACEBOOK: "فەیسبووک", META_INSTAGRAM: "ئینستاگرام", WHATSAPP: "واتساپ", TELEGRAM: "تێلێگرام", and: " و " },
  ar: { META_FACEBOOK: "فيسبوك", META_INSTAGRAM: "إنستغرام", WHATSAPP: "واتساب", TELEGRAM: "تيليغرام", and: " و" },
  en: { META_FACEBOOK: "Facebook", META_INSTAGRAM: "Instagram", WHATSAPP: "WhatsApp", TELEGRAM: "Telegram", and: " and " },
};

export function sideNames(lang: Lang, platforms: readonly string[]): string {
  return platforms.map((p) => SIDE[lang][p] ?? p).join(SIDE[lang].and);
}

export interface BotFixWords {
  stoppedTitle: (names: string) => string;
  /** The Today card and the Automation line, for Facebook / Instagram. */
  stoppedBody: (names: string) => string;
  /** The push, for any platform. */
  stoppedPush: (names: string) => string;
  reconnect: string;
  /** The Video screen: the daily video has nowhere to go; or it goes on, without the refused side. */
  videoWaits: (names: string) => string;
  videoSkips: (names: string) => string;
  /** Under a rule that runs on a refused side. */
  ruleStopped: (names: string) => string;
  /** Beside "Meta notifications registered" while it is not ticked. */
  webhooksHint: string;
  silentTitle: string;
  aiLimit: (n: number) => string;
  aiLimitCta: string;
  noProduct: (n: number) => string;
  noProductSmart: string;
  noProductProducts: string;
  noProductPost: string;
  dailyCap: (n: number) => string;
  postSlots: (n: number) => string;
  postExpired: (n: number) => string;
  plansCta: string;
  daysCta: string;
  smartCheck: string;
  smartCheckHint: string;
  outsidePlan: string;
  /** On Messages: why this one chat got no answer. */
  chatWhy: Record<"ai_limit" | "no_product" | "daily_cap", string>;
  inboxTitle: string;
  inboxWaiting: (n: number) => string;
  inboxOrders: (n: number) => string;
}

export const BOT_FIX: Record<Lang, BotFixWords> = {
  ckb: {
    stoppedTitle: (names) => `وەڵامی خۆکار لە ${names} وەستاوە`,
    stoppedBody: (names) => `${names} چیتر پەیوەندییەکە قبووڵ ناکات. دووبارە پەیوەستی بکەرەوە؛ دوای ئەوە نامە و کۆمێنتەکانی ٢٤ کاتژمێری ڕابردوو وەڵام دەدرێنەوە. بەشەکانی تر بەردەوام وەڵام دەدەنەوە. تا ئەو کاتە پۆست و ڤیدیۆی خۆکار لە ${names} بڵاو نابنەوە.`,
    stoppedPush: (names) => `پەیوەندیی ${names} پچڕاوە. ئەپەکە بکەرەوە و دووبارە پەیوەستی بکەرەوە.`,
    reconnect: "دووبارە پەیوەستی بکەرەوە",
    videoWaits: (names) => `ڤیدیۆی ڕۆژانە چاوەڕێیە: ${names} چیتر پەیوەندییەکە قبووڵ ناکات. دووبارە پەیوەستی بکەرەوە، دوای ئەوە بەردەوام دەبێت.`,
    videoSkips: (names) => `ڤیدیۆکان لە ${names} بڵاو نابنەوە تا دووبارە پەیوەستی نەکەیتەوە. ئەوانی تر بەردەوامن.`,
    ruleStopped: (names) => `ئەم یاسایە لە ${names} هیچ نانێرێت تا دووبارە پەیوەستی نەکەیتەوە.`,
    webhooksHint: "ئەگەر کۆمێنت و نامەکان ناگەن، لە ڕێکخستنەکان هەژمارەکە دووبارە پەیوەست بکەرەوە.",
    silentTitle: "بۆچی هەندێک کڕیار وەڵامیان وەرنەگرت (٧ ڕۆژی ڕابردوو)",
    aiLimit: (n) => `${n} وەڵام نەدرانەوە: بڕی AI ـەکەت تەواو بووبوو.`,
    aiLimitCta: "زیادکردنی بڕی AI",
    noProduct: (n) => `${n} وەڵام نەدرانەوە: بۆتەکە نەیزانی کڕیار مەبەستی کام بەرهەمە.`,
    noProductSmart: "وەڵامی زیرەک بکەرەوە",
    noProductProducts: "بەرهەمەکانت زیاد بکە",
    noProductPost: "بەرهەم بۆ پۆستەکە دیاری بکە",
    dailyCap: (n) => `${n} وەڵام نەدرانەوە: ژمارەی وەڵامی ڕۆژانەی پلانەکەت پڕ بووبوو.`,
    postSlots: (n) => `${n} کۆمێنت وەڵام نەدرانەوە: لەسەر پۆستێک بوون کە دەرەوەی ژمارەی پۆستەکانی پلانەکەتە.`,
    postExpired: (n) => `${n} کۆمێنت وەڵام نەدرانەوە: پۆستەکە لە ماوەی وەڵامدانەوەکەت کۆنتر بوو.`,
    plansCta: "پلانەکان ببینە",
    daysCta: "ماوەکە بگۆڕە",
    smartCheck: "وەڵامی زیرەک کراوەیە",
    smartCheckHint: "بەبێ ئەوە، نامەیەک کە بەرهەمێک دیاری ناکات بێ وەڵام دەمێنێتەوە.",
    outsidePlan: "وەڵام نادرێتەوە: دەرەوەی ژمارەی پۆستەکانی پلانەکەتە",
    chatWhy: {
      ai_limit: "وەڵام نەدرایەوە: بڕی AI ـەکەت تەواو بووبوو.",
      no_product: "وەڵام نەدرایەوە: بۆتەکە نەیزانی کڕیار مەبەستی کام بەرهەمە.",
      daily_cap: "وەڵام نەدرایەوە: ژمارەی وەڵامی ڕۆژانەی پلانەکەت پڕ بووبوو.",
    },
    inboxTitle: "گیتواس: چاوەڕێی تۆن",
    inboxWaiting: (n) => `${n} کڕیار چاوەڕێی وەڵامی تۆن`,
    inboxOrders: (n) => `${n} داواکاریی نوێ`,
  },
  ar: {
    stoppedTitle: (names) => `توقفت الردود التلقائية على ${names}`,
    stoppedBody: (names) => `لم يعد ${names} يقبل الربط. أعد الربط، وبعدها يتم الرد على رسائل وتعليقات آخر 24 ساعة. بقية المنصات تواصل الرد. وإلى ذلك الحين لا تُنشر المنشورات والفيديوهات التلقائية على ${names}.`,
    stoppedPush: (names) => `انقطع ربط ${names}. افتح التطبيق وأعد الربط.`,
    reconnect: "أعد الربط",
    videoWaits: (names) => `الفيديو اليومي ينتظر: لم يعد ${names} يقبل الربط. أعد الربط فيستمر.`,
    videoSkips: (names) => `لا يُنشر الفيديو على ${names} إلى أن تعيد الربط. البقية مستمرة.`,
    ruleStopped: (names) => `لا ترسل هذه القاعدة شيئاً على ${names} إلى أن تعيد الربط.`,
    webhooksHint: "إذا لم تصل التعليقات والرسائل فأعد ربط الحساب من الإعدادات.",
    silentTitle: "لماذا لم يصل رد لبعض المشترين (آخر 7 أيام)",
    aiLimit: (n) => `${n} بلا رد: انتهت حصة الذكاء الاصطناعي.`,
    aiLimitCta: "إضافة رصيد للذكاء الاصطناعي",
    noProduct: (n) => `${n} بلا رد: لم يعرف البوت أي منتج يقصد المشتري.`,
    noProductSmart: "فعّل الردود الذكية",
    noProductProducts: "أضف منتجاتك",
    noProductPost: "اربط منتجاً بالمنشور",
    dailyCap: (n) => `${n} بلا رد: اكتمل عدد الردود اليومي في خطتك.`,
    postSlots: (n) => `${n} تعليق بلا رد: كان على منشور خارج عدد المنشورات في خطتك.`,
    postExpired: (n) => `${n} تعليق بلا رد: المنشور أقدم من مدة الرد التي حددتها.`,
    plansCta: "عرض الخطط",
    daysCta: "تغيير المدة",
    smartCheck: "الردود الذكية مفعّلة",
    smartCheckHint: "من دونها تبقى الرسالة التي لا تحدد منتجاً بلا رد.",
    outsidePlan: "لا يتم الرد: خارج عدد المنشورات في خطتك",
    chatWhy: {
      ai_limit: "بلا رد: انتهت حصة الذكاء الاصطناعي.",
      no_product: "بلا رد: لم يعرف البوت أي منتج يقصد المشتري.",
      daily_cap: "بلا رد: اكتمل عدد الردود اليومي في خطتك.",
    },
    inboxTitle: "Gituas: بانتظارك",
    inboxWaiting: (n) => `مشترون ينتظرون ردك: ${n}`,
    inboxOrders: (n) => `طلبات جديدة: ${n}`,
  },
  en: {
    stoppedTitle: (names) => `Automatic replies on ${names} have stopped`,
    stoppedBody: (names) => `${names} no longer accepts the connection. Reconnect it: messages and comments from the last 24 hours are then answered. Your other platforms keep answering. Until then, automatic posts and videos are not posted to ${names}.`,
    stoppedPush: (names) => `The ${names} connection has ended. Open the app and reconnect it.`,
    reconnect: "Reconnect",
    videoWaits: (names) => `The daily video is waiting: ${names} no longer accepts the connection. Reconnect it and it carries on.`,
    videoSkips: (names) => `Videos are not posted to ${names} until you reconnect it. The rest goes on.`,
    ruleStopped: (names) => `This rule sends nothing on ${names} until you reconnect it.`,
    webhooksHint: "If comments or messages do not arrive, connect the account again in Settings.",
    silentTitle: "Why some buyers got no answer (last 7 days)",
    aiLimit: (n) => `${n} not answered: the AI allowance was used up.`,
    aiLimitCta: "Add AI credit",
    noProduct: (n) => `${n} not answered: the bot did not know which product the buyer meant.`,
    noProductSmart: "Turn on Smart replies",
    noProductProducts: "Add your products",
    noProductPost: "Tie a product to the post",
    dailyCap: (n) => `${n} not answered: your plan's replies for the day were used up.`,
    postSlots: (n) => `${n} comments not answered: they were on a post outside the number of posts your plan answers.`,
    postExpired: (n) => `${n} comments not answered: the post was older than your reply days.`,
    plansCta: "See the plans",
    daysCta: "Change the days",
    smartCheck: "Smart replies are on",
    smartCheckHint: "Without them a message that names no product gets no answer.",
    outsidePlan: "Not answered: outside the number of posts your plan answers",
    chatWhy: {
      ai_limit: "Not answered: the AI allowance was used up.",
      no_product: "Not answered: the bot did not know which product the buyer meant.",
      daily_cap: "Not answered: your plan's replies for the day were used up.",
    },
    inboxTitle: "Gituas: waiting for you",
    inboxWaiting: (n) => `${n} ${n === 1 ? "buyer is" : "buyers are"} waiting for your answer`,
    inboxOrders: (n) => `${n} new ${n === 1 ? "order" : "orders"}`,
  },
};
