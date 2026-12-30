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
  inboxTitle: string;
  inboxWaiting: (n: number) => string;
  inboxOrders: (n: number) => string;
}

export const BOT_FIX: Record<Lang, BotFixWords> = {
  ckb: {
    stoppedTitle: (names) => `وەڵامی خۆکار لە ${names} وەستاوە`,
    stoppedBody: (names) => `${names} چیتر پەیوەندییەکە قبووڵ ناکات. دووبارە پەیوەستی بکەرەوە؛ دوای ئەوە نامە و کۆمێنتەکانی ٢٤ کاتژمێری ڕابردوو وەڵام دەدرێنەوە. بەشەکانی تر بەردەوام وەڵام دەدەنەوە. پۆست و ڤیدیۆی خۆکاریش چاوەڕێ دەکەن.`,
    stoppedPush: (names) => `پەیوەندیی ${names} پچڕاوە. ئەپەکە بکەرەوە و دووبارە پەیوەستی بکەرەوە.`,
    reconnect: "دووبارە پەیوەستی بکەرەوە",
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
    inboxTitle: "گیتواس: چاوەڕێی تۆن",
    inboxWaiting: (n) => `${n} کڕیار چاوەڕێی وەڵامی تۆن`,
    inboxOrders: (n) => `${n} داواکاریی نوێ`,
  },
  ar: {
    stoppedTitle: (names) => `توقفت الردود التلقائية على ${names}`,
    stoppedBody: (names) => `لم يعد ${names} يقبل الربط. أعد الربط، وبعدها يتم الرد على رسائل وتعليقات آخر 24 ساعة. بقية المنصات تواصل الرد. النشر والفيديو التلقائيان ينتظران أيضاً.`,
    stoppedPush: (names) => `انقطع ربط ${names}. افتح التطبيق وأعد الربط.`,
    reconnect: "أعد الربط",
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
    inboxTitle: "Gituas: بانتظارك",
    inboxWaiting: (n) => `مشترون ينتظرون ردك: ${n}`,
    inboxOrders: (n) => `طلبات جديدة: ${n}`,
  },
  en: {
    stoppedTitle: (names) => `Automatic replies on ${names} have stopped`,
    stoppedBody: (names) => `${names} no longer accepts the connection. Reconnect it: messages and comments from the last 24 hours are then answered. Your other platforms keep answering. Automatic posts and videos wait too.`,
    stoppedPush: (names) => `The ${names} connection has ended. Open the app and reconnect it.`,
    reconnect: "Reconnect",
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
    inboxTitle: "Gituas: waiting for you",
    inboxWaiting: (n) => `${n} ${n === 1 ? "buyer is" : "buyers are"} waiting for your answer`,
    inboxOrders: (n) => `${n} new ${n === 1 ? "order" : "orders"}`,
  },
};
