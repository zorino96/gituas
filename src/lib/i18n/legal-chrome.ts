// The frame around the legal pages (/privacy, /terms, /data-deletion): the back link and footer links in the visitor's
// saved language. The pages' own text stays English at these addresses (platform reviews read them) and links to /ku and /ar.
import type { Lang } from "./lang";

export const LEGAL_CHROME: Record<Lang, { back: string; privacy: string; terms: string; deletion: string }> = {
  ckb: { back: "گەڕانەوە بۆ ماڵپەڕ", privacy: "تایبەتمەندی", terms: "مەرجەکان", deletion: "سڕینەوەی داتا" },
  ar: { back: "العودة إلى الموقع", privacy: "الخصوصية", terms: "الشروط", deletion: "حذف البيانات" },
  en: { back: "back to site", privacy: "privacy", terms: "terms", deletion: "data deletion" },
};
