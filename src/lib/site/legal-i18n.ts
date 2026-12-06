// The Kurdish and Arabic translations of the three legal pages live at /ku/<page> and /ar/<page>.
// The English originals stay at /privacy, /terms and /data-deletion (platform reviewers have registered those URLs
// and the English text is the legally binding one), so the English alternate is NOT under /en/.

import type { Metadata } from "next";

import { pageMetadata } from "./seo";
import { HREFLANG, SITE_ORIGIN, siteUrl, type SiteLang, type SitePath } from "./langs";

export type LegalKey = "privacy" | "terms" | "data-deletion";
/** The languages that have a translation (English is the original). */
export type LegalLang = Exclude<SiteLang, "en">;
export const LEGAL_LANGS: readonly LegalLang[] = ["ku", "ar"];
export const LEGAL_KEYS: readonly LegalKey[] = ["privacy", "terms", "data-deletion"];

export const isLegalLang = (v: unknown): v is LegalLang => typeof v === "string" && (LEGAL_LANGS as readonly string[]).includes(v);

const META: Record<LegalKey, Record<LegalLang, { title: string; description: string }>> = {
  privacy: {
    ku: { title: "سیاسەتی تایبەتمەندی | Gituas", description: "چۆن Gituas و Hawalnoos داتاکانت کۆدەکەنەوە، بەکاری دەهێنن، هەڵیدەگرن و دەیسڕنەوە. وەرگێڕانی کوردی؛ وەشانی ئینگلیزی پابەندکەرە." },
    ar: { title: "سياسة الخصوصية | Gituas", description: "كيف تجمع Gituas وHawalnoos بياناتك وتستخدمها وتخزنها وتحذفها. ترجمة عربية؛ النسخة الإنجليزية هي الملزمة." },
  },
  terms: {
    ku: { title: "مەرجەکانی خزمەتگوزاری | Gituas", description: "مەرجەکانی بەکارهێنانی Gituas و Hawalnoos. وەرگێڕانی کوردی؛ وەشانی ئینگلیزی پابەندکەرە." },
    ar: { title: "شروط الخدمة | Gituas", description: "شروط استخدام Gituas وHawalnoos. ترجمة عربية؛ النسخة الإنجليزية هي الملزمة." },
  },
  "data-deletion": {
    ku: { title: "سڕینەوەی داتا | Gituas", description: "چۆن داتاکانی Gituas یان Hawalnoos بسڕیتەوە: هەژمارێک بپچڕێنە یان داوا بکە هەموو شتێک بسڕدرێتەوە. وەرگێڕانی کوردی؛ وەشانی ئینگلیزی پابەندکەرە." },
    ar: { title: "حذف البيانات | Gituas", description: "كيف تحذف بياناتك في Gituas أو Hawalnoos: افصل حسابًا أو اطلب حذف كل شيء. ترجمة عربية؛ النسخة الإنجليزية هي الملزمة." },
  },
};

/** Canonical to the translation itself; hreflang lists ku and ar, and en and x-default point at the English original. */
export function legalMetadata(lang: LegalLang, key: LegalKey): Metadata {
  const path = `/${key}` as SitePath;
  const m = META[key][lang];
  const base = pageMetadata({ lang, path, title: m.title, description: m.description });
  return {
    ...base,
    alternates: {
      canonical: siteUrl(lang, path),
      languages: {
        en: `${SITE_ORIGIN}${path}`,
        [HREFLANG.ku]: siteUrl("ku", path),
        [HREFLANG.ar]: siteUrl("ar", path),
        "x-default": `${SITE_ORIGIN}${path}`,
      },
    },
  };
}

/** The six translated URLs for the sitemap, each with its alternates. */
export const legalUrl = (lang: LegalLang, key: LegalKey): string => siteUrl(lang, `/${key}` as SitePath);
export const legalEnglishUrl = (key: LegalKey): string => `${SITE_ORIGIN}/${key}`;
