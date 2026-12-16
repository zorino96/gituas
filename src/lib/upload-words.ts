// The two upload refusals a person can meet for a full day or month, in the person's language (upload-rules.ts throws the English keys).
import type { Lang } from "@/lib/i18n/lang";

export const DAY_FULL = "Too many uploads today";
export const MONTH_FULL = "Monthly upload space used up";

const WORDS: Record<string, Record<Lang, string>> = {
  [DAY_FULL]: {
    en: "This workspace has reached its number of uploads for today. You can continue tomorrow.",
    ckb: "ئەمڕۆ ژمارەی بارکردنی فایل تەواو بووە. سبەینێ دەتوانیت بەردەوام بیت.",
    ar: "وصلت هذه المساحة إلى عدد الملفات المسموح برفعها اليوم. يمكنك المتابعة غدًا.",
  },
  [MONTH_FULL]: {
    en: "This workspace has used its upload space for this month. It starts again on the first of next month; files already uploaded stay.",
    ckb: "قەبارەی بارکردنی فایلی ئەم مانگە تەواو بووە. لە یەکی مانگی داهاتووەوە دەست پێدەکاتەوە، و فایلە بارکراوەکانت دەمێننەوە.",
    ar: "استُخدمت مساحة الرفع لهذا الشهر في هذه المساحة. تبدأ من جديد في أول الشهر القادم، وتبقى الملفات المرفوعة.",
  },
};

/** The refusal in words, or the message itself when it is another one. */
export const uploadRefusal = (message: string, lang: Lang): string => WORDS[message]?.[lang] ?? message;
