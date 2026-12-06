// The words of the renewal reminders (ML-5): the banner inside the app and the e-mail, in the three languages.
// Numbers and dates are passed in already formatted for the language; plan and shop names are passed in as they are.
import type { Lang } from "./lang";

export interface RenewWords {
  /** The product's name as a sentence part: "AI plan (Pro)". */
  nameAi: (plan: string) => string;
  /** A shop plan; the shop's name is user text (may be empty). */
  nameShop: (plan: string, shop: string) => string;
  nameMcp: string;
  /** When it ends: "today", "tomorrow", "in 3 days". */
  today: string;
  tomorrow: string;
  inDays: (n: string) => string;

  /** The banner. */
  bannerEnds: (name: string, when: string) => string;
  bannerEnded: (name: string) => string;
  bannerHint: string;
  bannerEndedHint: string;
  renew: string;
  dismiss: string;

  /** The e-mail. */
  brand: string;
  subjectEnds: (name: string, when: string) => string;
  subjectLow: string;
  endsOn: (name: string, date: string) => string;
  renewLine: string;
  lowLine: string;
  lowHint: string;
  topUp: string;
  safe: string;
  why: string;
}

export const RENEW_WORDS: Record<Lang, RenewWords> = {
  ckb: {
    nameAi: (p) => `پلانی AI (${p})`,
    nameShop: (p, s) => (s ? `پلانی ${p} بۆ «${s}»` : `پلانی ${p}`),
    nameMcp: "پلانی MCP بێ سنوور",
    today: "ئەمڕۆ",
    tomorrow: "سبەینێ",
    inDays: (n) => `دوای ${n} ڕۆژ`,

    bannerEnds: (name, when) => `${name} ${when} تەواو دەبێت.`,
    bannerEnded: (name) => `${name} تەواو بوو و هەژمارەکەت گەڕایەوە بۆ پلانی بەخۆڕایی.`,
    bannerHint: "نوێی بکەرەوە بۆ ئەوەی بەردەوام بێت. مانگێک لەسەر ئەوەی ماوەتەوە زیاد دەکرێت.",
    bannerEndedHint: "هەر کاتێک نوێی بکەیتەوە، دووبارە کار دەکات.",
    renew: "نوێکردنەوە",
    dismiss: "داخستن",

    brand: "گیتواس",
    subjectEnds: (name, when) => `${name} ${when} تەواو دەبێت — گیتواس`,
    subjectLow: "باڵانسی AIی گیتواست نزیکە تەواو بێت",
    endsOn: (name, date) => `${name} لە ${date} تەواو دەبێت.`,
    renewLine: "بۆ ئەوەی بەردەوام بێت، بە یەک کرتە نوێی بکەرەوە. مانگێک لەسەر ئەوەی ماوەتەوە زیاد دەکرێت.",
    lowLine: "کەمتر لە ١٥٪ی باڵانسی AIی ئەم مانگەت ماوە.",
    lowHint: "کە تەواو بوو، کارەکانی AI دەوەستن تا مانگی داهاتوو یان تا باڵانس زیاد دەکەیت. بڵاوکردنەوە و داواکارییەکان هەر کار دەکەن.",
    topUp: "زیادکردنی باڵانس",
    safe: "ئەم بەستەرە تەنها لاپەڕەی پشتڕاستکردنەوە دەکاتەوە. هیچ پارەیەک وەرناگیرێت تا خۆت لەوێ پارەدان پشتڕاست بکەیتەوە.",
    why: "ئەمە ئاگادارکردنەوەی خزمەتگوزارییە بۆ پلانێک کە پارەت بۆ داوە، و بۆ هەر ماوەیەک تەنها جارێک دەنێردرێت.",
  },
  ar: {
    nameAi: (p) => `باقة الذكاء الاصطناعي (${p})`,
    nameShop: (p, s) => (s ? `باقة ${p} لـ«${s}»` : `باقة ${p}`),
    nameMcp: "باقة MCP بلا حدود",
    today: "اليوم",
    tomorrow: "غداً",
    inDays: (n) => `بعد ${n} أيام`,

    bannerEnds: (name, when) => `تنتهي ${name} ${when}.`,
    bannerEnded: (name) => `انتهت ${name} وعاد حسابك إلى الخطة المجانية.`,
    bannerHint: "جدّدها لتستمر دون انقطاع. يُضاف شهر جديد فوق المتبقي.",
    bannerEndedHint: "جدّدها في أي وقت لتعمل من جديد.",
    renew: "تجديد",
    dismiss: "إغلاق",

    brand: "Gituas",
    subjectEnds: (name, when) => `تنتهي ${name} ${when} — Gituas`,
    subjectLow: "رصيد الذكاء الاصطناعي في Gituas يوشك على النفاد",
    endsOn: (name, date) => `تنتهي ${name} بتاريخ ${date}.`,
    renewLine: "لتستمر دون انقطاع، جدّدها بنقرة واحدة. يُضاف شهر جديد فوق المتبقي.",
    lowLine: "تبقّى أقل من ١٥٪ من رصيد الذكاء الاصطناعي لهذا الشهر.",
    lowHint: "عند نفاده تتوقف أعمال الذكاء الاصطناعي حتى الشهر القادم أو حتى تشحن رصيداً. النشر والطلبات تعمل كما هي.",
    topUp: "شحن رصيد",
    safe: "يفتح هذا الرابط صفحة التأكيد فقط. لن يُخصم أي مبلغ حتى تؤكد الدفع بنفسك هناك.",
    why: "هذه رسالة خدمة عن خطة دفعت ثمنها، وتُرسل مرة واحدة لكل فترة.",
  },
  en: {
    nameAi: (p) => `AI plan (${p})`,
    nameShop: (p, s) => (s ? `${p} plan for “${s}”` : `${p} plan`),
    nameMcp: "MCP Unlimited plan",
    today: "today",
    tomorrow: "tomorrow",
    inDays: (n) => `in ${n} days`,

    bannerEnds: (name, when) => `Your ${name} ends ${when}.`,
    bannerEnded: (name) => `Your ${name} has ended and you are back on the Free plan.`,
    bannerHint: "Renew to keep it running. A month is added on top of what is left.",
    bannerEndedHint: "Renew any time to turn it back on.",
    renew: "Renew",
    dismiss: "Dismiss",

    brand: "Gituas",
    subjectEnds: (name, when) => `Your ${name} ends ${when} — Gituas`,
    subjectLow: "Your Gituas AI credit is running low",
    endsOn: (name, date) => `Your ${name} ends on ${date}.`,
    renewLine: "To keep it running, renew with one tap. A month is added on top of what is left.",
    lowLine: "Less than 15% of this month's AI credit is left.",
    lowHint: "When it is used up, AI work pauses until next month or until you top up. Posting and orders keep working.",
    topUp: "Top up",
    safe: "This link only opens the confirmation page. Nothing is charged until you confirm the payment there.",
    why: "This is a service notice about a plan you paid for. It is sent once for each period.",
  },
};
