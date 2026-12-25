// The words of the notice that a shop's AI is nearly used up or used up (src/lib/billing/ai-room.ts): the banner inside the app
// and the e-mail, in the three languages. The owner approved them word for word. Plan names, prices and numbers are passed in
// already written the way the reader's language shows them. The buttons for topping up and renewing use RENEW_WORDS.
//
// `free` false: the same sentence without the word "free", for a workspace on an older shop plan or one that has bought AI
// credit before, whose AI is not the free one. `renew` false: the same sentence without "or renew the plan", for a workspace
// where a payment would not open a new allowance now.
import type { Lang } from "./lang";

export interface AiRoomWords {
  lowTitle: string;
  outTitle: string;
  /** How many times Gituas answered buyers in the last 30 days (e-mail only). */
  answers: (n: string) => string;
  /** No AI plan, AI replies on: smart replies stop. */
  lowFree: (plan: string, price: string, free?: boolean) => string;
  outFree: (plan: string, price: string, free?: boolean) => string;
  /** A paid AI plan. */
  lowPaid: (plan: string, renew?: boolean) => string;
  outPaid: (plan: string, renew?: boolean) => string;
  /** The older plans' monthly count of smart replies is used up. */
  countTitle: string;
  outCount: (plan: string, price: string) => string;
  /** No AI plan, AI replies off: the AI only reads buyers' messages. */
  lowRead: (plan: string, price: string, free?: boolean) => string;
  outRead: (plan: string, price: string, free?: boolean) => string;
  planButton: (plan: string) => string;
  /** The last line of the e-mail. */
  why: string;
}

export const AI_ROOM_WORDS: Record<Lang, AiRoomWords> = {
  ckb: {
    lowTitle: "AI ـەکەت نزیکە تەواو بێت",
    outTitle: "AI ـەکەت تەواو بوو",
    answers: (n) => `لە ٣٠ ڕۆژی ڕابردوودا گیتواس ${n} جار لەجیاتی تۆ وەڵامی کڕیارانی داوەتەوە.`,
    lowFree: (plan, price, free = true) =>
      `${free ? "AI ـی بەخۆڕایی" : "AI"} نزیکە تەواو بێت. کە تەواو بوو، وەڵامە زیرەکەکان دەوەستن. وەڵامە جێگیرەکانت، بڵاوکردنەوە و داواکارییەکان هەر کار دەکەن. بە پلانی ${plan} (${price} بۆ مانگێک) وەڵامە زیرەکەکان بێ پچڕان بەردەوام دەبن.`,
    outFree: (plan, price, free = true) =>
      `${free ? "AI ـی بەخۆڕایی" : "AI"} تەواو بوو، بۆیە وەڵامە زیرەکەکان وەستان. وەڵامە جێگیرەکانت، بڵاوکردنەوە و داواکارییەکان هەر کار دەکەن. بە پلانی ${plan} (${price} بۆ مانگێک) وەڵامە زیرەکەکان یەکسەر دەست پێ دەکەنەوە.`,
    lowPaid: (plan, renew = true) => `AI ـی پلانی ${plan} نزیکە تەواو بێت. کە تەواو بوو، وەڵامە زیرەکەکان و ڤیدیۆکان دەوەستن. بۆ ئەوەی بەردەوام بیت، باڵانس زیاد بکە${renew ? " یان پلانەکە نوێ بکەرەوە" : ""}.`,
    outPaid: (plan, renew = true) => `AI ـی پلانی ${plan} تەواو بوو، بۆیە وەڵامە زیرەکەکان و ڤیدیۆکان وەستان. وەڵامە جێگیرەکانت، بڵاوکردنەوە و داواکارییەکان هەر کار دەکەن. بۆ ئەوەی ئێستا بەردەوام بیت، باڵانس زیاد بکە${renew ? " یان پلانەکە نوێ بکەرەوە" : ""}.`,
    countTitle: "وەڵامە زیرەکەکانی ئەم مانگە تەواو بوون",
    outCount: (plan, price) =>
      `وەڵامە زیرەکەکانی ئەم مانگە تەواو بوون، بۆیە وەستان. وەڵامە جێگیرەکانت، بڵاوکردنەوە و داواکارییەکان هەر کار دەکەن. بە پلانی ${plan} (${price} بۆ مانگێک) وەڵامە زیرەکەکان یەکسەر دەست پێ دەکەنەوە.`,
    lowRead: (plan, price, free = true) =>
      `${free ? "AI ـی بەخۆڕایی" : "AI"} نزیکە تەواو بێت. کە تەواو بوو، گیتواس ناتوانێت نامەی کڕیاران بە AI بخوێنێتەوە و تەنها وەڵامی پرسیارە سادەکانی نرخ دەداتەوە. بە پلانی ${plan} (${price} بۆ مانگێک) بێ پچڕان بەردەوام دەبێت.`,
    outRead: (plan, price, free = true) =>
      `${free ? "AI ـی بەخۆڕایی" : "AI"} تەواو بوو، بۆیە گیتواس ناتوانێت نامەی کڕیاران بە AI بخوێنێتەوە و تەنها وەڵامی پرسیارە سادەکانی نرخ دەداتەوە. بە پلانی ${plan} (${price} بۆ مانگێک) یەکسەر دەست پێ دەکاتەوە.`,
    planButton: (plan) => `پلانی ${plan} بکڕە`,
    why: "ئەمە ئاگادارکردنەوەی خزمەتگوزارییە دەربارەی AI ـی هەژمارەکەت لە گیتواس. جارێک دەنێردرێت کاتێک AI نزیکە تەواو بێت، و جارێک کە تەواو دەبێت.",
  },
  ar: {
    lowTitle: "رصيد الذكاء الاصطناعي يوشك على النفاد",
    outTitle: "نفد رصيد الذكاء الاصطناعي",
    answers: (n) => `عدد مرات رد Gituas على زبائنك خلال آخر ٣٠ يوماً: ${n}.`,
    lowFree: (plan, price, free = true) =>
      `الذكاء الاصطناعي${free ? " المجاني" : ""} يوشك على النفاد. وعند نفاده تتوقف الردود الذكية، وتستمر ردودك الثابتة والنشر والطلبات. مع باقة ${plan} (${price} شهرياً) تستمر الردود الذكية دون انقطاع.`,
    outFree: (plan, price, free = true) =>
      `نفد الذكاء الاصطناعي${free ? " المجاني" : ""}، فتوقفت الردود الذكية، وتستمر ردودك الثابتة والنشر والطلبات. مع باقة ${plan} (${price} شهرياً) تعود الردود الذكية فوراً.`,
    lowPaid: (plan, renew = true) => `الذكاء الاصطناعي في باقة ${plan} يوشك على النفاد. وعند نفاده تتوقف الردود الذكية والفيديوهات. للمتابعة اشحن رصيدك${renew ? " أو جدّد الباقة" : ""}.`,
    outPaid: (plan, renew = true) => `نفد الذكاء الاصطناعي في باقة ${plan}، فتوقفت الردود الذكية والفيديوهات، وتستمر ردودك الثابتة والنشر والطلبات. للمتابعة الآن اشحن رصيدك${renew ? " أو جدّد الباقة" : ""}.`,
    countTitle: "انتهت الردود الذكية لهذا الشهر",
    outCount: (plan, price) =>
      `انتهت الردود الذكية لهذا الشهر فتوقفت، وتستمر ردودك الثابتة والنشر والطلبات. مع باقة ${plan} (${price} شهرياً) تعود الردود الذكية فوراً.`,
    lowRead: (plan, price, free = true) =>
      `الذكاء الاصطناعي${free ? " المجاني" : ""} يوشك على النفاد. وعند نفاده لن يستطيع Gituas قراءة رسائل الزبائن بالذكاء الاصطناعي، وسيجيب فقط عن أسئلة السعر البسيطة. مع باقة ${plan} (${price} شهرياً) يستمر دون انقطاع.`,
    outRead: (plan, price, free = true) =>
      `نفد الذكاء الاصطناعي${free ? " المجاني" : ""}، فلم يعد Gituas يقرأ رسائل الزبائن بالذكاء الاصطناعي، ويجيب فقط عن أسئلة السعر البسيطة. مع باقة ${plan} (${price} شهرياً) يعود فوراً.`,
    planButton: (plan) => `اشترك في باقة ${plan}`,
    why: "هذه رسالة خدمة عن الذكاء الاصطناعي في حسابك على Gituas. تُرسل مرة عندما يوشك على النفاد ومرة عند نفاده.",
  },
  en: {
    lowTitle: "Your AI is nearly used up",
    outTitle: "Your AI is used up",
    answers: (n) => `In the last 30 days Gituas answered buyers ${n} times for you.`,
    lowFree: (plan, price, free = true) =>
      `The ${free ? "free " : ""}AI is nearly used up. When it ends, smart replies stop. Your fixed replies, posts and orders keep working. With the ${plan} plan (${price} a month) smart replies go on without a break.`,
    outFree: (plan, price, free = true) =>
      `The ${free ? "free " : ""}AI is used up, so smart replies have stopped. Your fixed replies, posts and orders keep working. With the ${plan} plan (${price} a month) smart replies start again at once.`,
    lowPaid: (plan, renew = true) => `The AI of your ${plan} plan is nearly used up. When it ends, smart replies and videos stop. To go on, top up your balance${renew ? " or renew the plan" : ""}.`,
    outPaid: (plan, renew = true) => `The AI of your ${plan} plan is used up, so smart replies and videos have stopped. Your fixed replies, posts and orders keep working. To go on now, top up your balance${renew ? " or renew the plan" : ""}.`,
    countTitle: "This month's smart replies are used up",
    outCount: (plan, price) =>
      `This month's smart replies are used up, so smart replies have stopped. Your fixed replies, posts and orders keep working. With the ${plan} plan (${price} a month) smart replies start again at once.`,
    lowRead: (plan, price, free = true) =>
      `The ${free ? "free " : ""}AI is nearly used up. When it ends, Gituas can no longer read buyers' messages with AI and answers only simple price questions. With the ${plan} plan (${price} a month) it goes on without a break.`,
    outRead: (plan, price, free = true) =>
      `The ${free ? "free " : ""}AI is used up, so Gituas can no longer read buyers' messages with AI and answers only simple price questions. With the ${plan} plan (${price} a month) it starts again at once.`,
    planButton: (plan) => `Get the ${plan} plan`,
    why: "This is a service notice about the AI in your Gituas account. It is sent once when the AI is nearly used up and once when it ends.",
  },
};
