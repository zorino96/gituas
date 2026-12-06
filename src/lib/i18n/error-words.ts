// The words of the error and not-found screens, in the three languages. Kept apart from the big dictionaries
// because global-error.tsx replaces the whole page and must work without any provider.
import type { Lang } from "./lang";

export interface ErrorWords {
  errorTitle: string;
  errorBody: string;
  retry: string;
  notFoundTitle: string;
  notFoundBody: string;
  home: string;
}

export const ERROR_WORDS: Record<Lang, ErrorWords> = {
  ckb: {
    errorTitle: "کێشەیەک ڕوویدا",
    errorBody: "ئەم لاپەڕەیە بار نەبوو. دووبارە هەوڵ بدەرەوە، ئەگەر نەچووەسەر دواتر بگەڕێوە.",
    retry: "دووبارە هەوڵ بدەرەوە",
    notFoundTitle: "ئەم لاپەڕەیە نەدۆزرایەوە",
    notFoundBody: "بەستەرەکە هەڵەیە یان لاپەڕەکە نەماوە.",
    home: "گەڕانەوە بۆ سەرەتا",
  },
  ar: {
    errorTitle: "حدثت مشكلة",
    errorBody: "تعذّر تحميل هذه الصفحة. حاول مرة أخرى، وإن استمرت المشكلة فعد لاحقاً.",
    retry: "حاول مرة أخرى",
    notFoundTitle: "لم يتم العثور على الصفحة",
    notFoundBody: "الرابط غير صحيح أو أن الصفحة لم تعد موجودة.",
    home: "العودة إلى الرئيسية",
  },
  en: {
    errorTitle: "Something went wrong",
    errorBody: "This page could not load. Try again, and if it keeps happening come back later.",
    retry: "Try again",
    notFoundTitle: "Page not found",
    notFoundBody: "The link is wrong or the page no longer exists.",
    home: "Back to the start",
  },
};
