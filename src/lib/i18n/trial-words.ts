// The words of the Free trial notes (ML-4), in the three languages. Numbers are passed in already formatted for the language.
import type { Lang } from "./lang";

export interface TrialWords {
  /** While it runs: how far the trial has come. */
  progress: (orders: string, ordersMax: string, replies: string, repliesMax: string) => string;
  /** When it is over: only the AI replies rest. */
  usedTitle: string;
  usedBody: string;
  /** When the account was already used for a trial in another workspace. */
  deniedTitle: string;
  deniedBody: string;
  upgrade: string;
  topUp: string;
}

export const TRIAL_WORDS: Record<Lang, TrialWords> = {
  ckb: {
    progress: (o, om, r, rm) => `تاقیکردنەوەی بەخۆڕایی: ${o} لە ${om} داواکاری · ${r} لە ${rm} وەڵامی AI. یەکەمیان کە تەواو بوو، تاقیکردنەوەکە تەواو دەبێت.`,
    usedTitle: "وەڵامە بەخۆڕاییەکانی AI تەواو بوون",
    usedBody: "بڵاوکردنەوە، داواکارییەکان و وەڵامە جێگیرەکانت هێشتا کار دەکەن. بۆ ئەوەی وەڵامی AI دووبارە کار بکات، پلانەکەت بەرز بکەرەوە یان باڵانس زیاد بکە.",
    deniedTitle: "تاقیکردنەوەی بەخۆڕایی بۆ ئەم هەژمارە پێشتر بەکارهاتووە",
    deniedBody: "ئەم پەیج یان ژمارەیە پێشتر لە شوێنی کاری دیکەدا تاقیکردنەوەی بەخۆڕایی بەکارهێناوە، بۆیە وەڵامی AI لێرە کار ناکات. هەموو شتێکی تر کار دەکات. بۆ کارپێکردنی وەڵامی AI، پلانەکەت بەرز بکەرەوە یان باڵانس زیاد بکە.",
    upgrade: "بەرزکردنەوەی پلان",
    topUp: "زیادکردنی باڵانس",
  },
  ar: {
    progress: (o, om, r, rm) => `التجربة المجانية: ${o} من ${om} طلبات · ${r} من ${rm} رداً بالذكاء الاصطناعي. تنتهي التجربة عند اكتمال أيٍّ منهما أولاً.`,
    usedTitle: "انتهت الردود المجانية بالذكاء الاصطناعي",
    usedBody: "النشر والطلبات وردودك الثابتة تعمل كما هي. لإعادة تشغيل الردود بالذكاء الاصطناعي، رقِّ خطتك أو اشحن رصيداً.",
    deniedTitle: "التجربة المجانية لهذا الحساب استُخدمت من قبل",
    deniedBody: "هذه الصفحة أو الرقم استُخدم سابقاً لتجربة مجانية في مساحة عمل أخرى، لذلك لا تعمل الردود بالذكاء الاصطناعي هنا. كل شيء آخر يعمل. لتشغيلها، رقِّ خطتك أو اشحن رصيداً.",
    upgrade: "ترقية الخطة",
    topUp: "شحن رصيد",
  },
  en: {
    progress: (o, om, r, rm) => `Free trial: ${o} of ${om} orders · ${r} of ${rm} AI replies. It ends when the first of the two is reached.`,
    usedTitle: "Your free AI replies are finished",
    usedBody: "Posting, orders and your fixed replies still work. Upgrade your plan or top up to turn AI replies back on.",
    deniedTitle: "The free trial for this account was already used",
    deniedBody: "This Page or number already had a free trial in another workspace, so AI replies are off here. Everything else works. Upgrade your plan or top up to turn them on.",
    upgrade: "Upgrade plan",
    topUp: "Top up",
  },
};
