// The Kurdish and Arabic translations of the three legal pages live at /ku/<page> and /ar/<page>.
// The English originals stay at /privacy, /terms and /data-deletion (platform reviewers have registered those URLs
// and the English text is the legally binding one), so the English alternate is NOT under /en/.

import type { Metadata } from "next";

import { CHROME } from "./chrome";
import { breadcrumbs, pageMetadata, pageGraph, webPage } from "./seo";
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

/** The English originals' address (they stay at /privacy etc.) and the date their text was last changed. */
export const LEGAL_UPDATED: Record<LegalKey, string> = { privacy: "2026-12-07", terms: "2026-12-07", "data-deletion": "2026-10-10" };

const META_EN: Record<LegalKey, { title: string; description: string; name: string }> = {
  privacy: {
    title: "Privacy Policy · Gituas",
    name: "Privacy Policy",
    description: "How Gituas and Hawalnoos collect, use, store and delete your data, which providers process it, and how to send us a privacy request.",
  },
  terms: {
    title: "Terms of Service · Gituas",
    name: "Terms of Service",
    description: "The terms that govern your use of Gituas and Hawalnoos: accounts, connected social accounts, fees, acceptable use, AI output and liability.",
  },
  "data-deletion": {
    title: "Data Deletion · Gituas",
    name: "Data Deletion",
    description: "How to delete your Gituas or Hawalnoos data: disconnect a social account yourself, or ask us to delete everything. What we remove and keep.",
  },
};

/** Metadata of an English original: canonical to itself, hreflang for en, ku, ar and x-default (the English page). */
export function legalEnglishMetadata(key: LegalKey): Metadata {
  const m = META_EN[key];
  const url = legalEnglishUrl(key);
  return {
    title: m.title,
    description: m.description,
    alternates: {
      canonical: url,
      languages: { en: url, [HREFLANG.ku]: legalUrl("ku", key), [HREFLANG.ar]: legalUrl("ar", key), "x-default": url },
    },
  };
}

/** The structured data of a legal page in any language: a WebPage and its breadcrumb (the English original is not under /en/). */
export function legalGraph(lang: SiteLang, key: LegalKey): string {
  const url = lang === "en" ? legalEnglishUrl(key) : legalUrl(lang, key);
  const name = lang === "en" ? META_EN[key].name : META[key][lang as LegalLang].title.split(" | ")[0];
  const description = lang === "en" ? META_EN[key].description : META[key][lang as LegalLang].description;
  return pageGraph(
    webPage({ lang, path: `/${key}` as SitePath, url, name, description, dateModified: LEGAL_UPDATED[key] }),
    breadcrumbs([{ name: lang === "en" ? "Gituas" : CHROME[lang].home, url: lang === "en" ? siteUrl("en") : siteUrl(lang) }, { name, url }]),
  );
}
