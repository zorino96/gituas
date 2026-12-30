// The Messages screen's words for reading further back: more chats, all of them, and a chat's older messages.
import type { Lang } from "./lang";

export interface InboxMoreWords {
  showMore: string;
  bringAll: string;
  stop: string;
  loading: string;
  bringing: (n: string) => string;
  loaded: (n: string) => string;
  allShown: (n: string) => string;
  /** "Bring all" stopped at its ceiling; pressed again it goes on. */
  atCeiling: (n: string) => string;
  slowDown: (platform: string) => string;
  failed: string;
  older: string;
  noOlder: (platform: string) => string;
}

export const INBOX_MORE_WORDS: Record<Lang, InboxMoreWords> = {
  ckb: {
    showMore: "زیاتر پیشان بدە",
    bringAll: "هەمووی بهێنە",
    stop: "ڕایبگرە",
    loading: "دەهێنرێت…",
    bringing: (n) => `دەهێنرێت… تا ئێستا ${n} گفتوگۆ`,
    loaded: (n) => `${n} گفتوگۆ هێنراوە.`,
    allShown: (n) => `هەموو گفتوگۆکان پیشان دراون (${n}).`,
    atCeiling: (n) => `${n} گفتوگۆ هێنرا. بۆ کۆنترەکان دووبارە «هەمووی بهێنە» دابگرە.`,
    slowDown: (platform) => `${platform} داوای کرد کەمێک لەسەرخۆ بین. ئەوەی پیشان دراوە دەمێنێتەوە، چەند خولەکێکی تر دووبارە هەوڵ بدە.`,
    failed: "ئەوانی تر نەهێنران. دووبارە هەوڵ بدە.",
    older: "نامە کۆنەکان",
    noOlder: (platform) => `${platform} لەمە کۆنتر ناداتە ئێمە.`,
  },
  ar: {
    showMore: "عرض المزيد",
    bringAll: "جلب الكل",
    stop: "إيقاف",
    loading: "جارٍ الجلب…",
    bringing: (n) => `جارٍ الجلب… ${n} محادثة حتى الآن`,
    loaded: (n) => `تم جلب ${n} محادثة.`,
    allShown: (n) => `ظهرت كل المحادثات (${n}).`,
    atCeiling: (n) => `تم جلب ${n} محادثة. للأقدم اضغط «جلب الكل» مرة أخرى.`,
    slowDown: (platform) => `طلب ${platform} التمهّل قليلاً. ما ظهر يبقى، حاول مرة أخرى بعد بضع دقائق.`,
    failed: "تعذّر جلب البقية. حاول مرة أخرى.",
    older: "رسائل أقدم",
    noOlder: (platform) => `لا يقدّم ${platform} رسائل أقدم من هذه.`,
  },
  en: {
    showMore: "Show more",
    bringAll: "Bring all",
    stop: "Stop",
    loading: "Loading…",
    bringing: (n) => `Loading… ${n} chats so far`,
    loaded: (n) => `${n} chats loaded.`,
    allShown: (n) => `All chats are shown (${n}).`,
    atCeiling: (n) => `${n} chats loaded. For older ones press "Bring all" again.`,
    slowDown: (platform) => `${platform} asked us to slow down. What is shown stays; try again in a few minutes.`,
    failed: "The rest could not be loaded. Try again.",
    older: "Older messages",
    noOlder: (platform) => `${platform} gives no messages older than these.`,
  },
};
