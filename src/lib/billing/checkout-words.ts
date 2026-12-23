// What the payment start says when it cannot go on, and the words on the line Wayl's page shows, in the buyer's language.
// Wayl's hosted page has no documented language setting, so these two are the only parts of it we can word ourselves.
import type { Lang } from "@/lib/i18n/lang";

export const CHECKOUT_WORDS: Record<Lang, { notReady: string; badPlan: string; noStore: string; unlimitedShop: string; linkFailed: string; tooMany: string; credit: string; covered: string }> = {
  ckb: {
    notReady: "پارەدان هێشتا ئامادە نییە.",
    badPlan: "پلانەکە دروست نییە.",
    noStore: "دووکانەکە نەدۆزرایەوە.",
    unlimitedShop: "ئەم دووکانە بێ سنوورە و پێویستی بە پارەدان نییە.",
    linkFailed: "دروستکردنی لینکی پارەدان سەرکەوتوو نەبوو. دواتر هەوڵ بدەرەوە.",
    tooMany: "ئەمڕۆ لینکی پارەدانی زۆر دروستکراوە. سبەی هەوڵ بدەرەوە، یان لینکێکی پێشوو بەکاربهێنە.",
    credit: "باڵانس",
    covered: "ئەم پلانە تا {date} چالاکە، کە لە مانگێکی نوێ درێژترە. ئێستا پێویست بە پارەدان ناکات. ئەگەر پێش ئەو کاتە AI ـی زیاترت پێویست بوو، باڵانسەکەت پڕ بکەرەوە.",
  },
  ar: {
    notReady: "الدفع غير جاهز بعد.",
    badPlan: "الباقة غير صالحة.",
    noStore: "لم يتم العثور على المتجر.",
    unlimitedShop: "هذا المتجر بلا حدود ولا يحتاج إلى دفع.",
    linkFailed: "تعذّر إنشاء رابط الدفع. حاول مرة أخرى لاحقاً.",
    tooMany: "تم إنشاء روابط دفع كثيرة اليوم. حاول مرة أخرى غداً، أو استخدم رابطاً سابقاً.",
    credit: "رصيد",
    covered: "هذه الباقة مفعّلة حتى {date}، أي لأكثر من شهر جديد، فلا حاجة للدفع الآن. وإن احتجت إلى المزيد من الذكاء الاصطناعي قبل ذلك، فاشحن رصيدك.",
  },
  en: {
    notReady: "Payment is not ready yet.",
    badPlan: "That plan is not valid.",
    noStore: "The shop was not found.",
    unlimitedShop: "This shop has no limits and needs no payment.",
    linkFailed: "The payment link could not be created. Please try again later.",
    tooMany: "Too many payment links were made today. Please try again tomorrow, or use a link you already have.",
    credit: "credit",
    covered: "This plan already runs until {date}, longer than a new month. There is nothing to pay now. If you need more AI before then, top up your balance.",
  },
};
