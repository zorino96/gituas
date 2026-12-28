import type { MetadataRoute } from "next";

import { aeoKeyForPath, aeoUpdated, latestDate } from "@/lib/site/aeo";
import { CONTENT_UPDATED, guideFor, guideSlugs } from "@/lib/site/content";
import { pageLangs, PARTIAL_RELEASED } from "@/lib/site/coverage";
import { HREFLANG, isSiteLang, siteUrl, type SitePath } from "@/lib/site/langs";
import { LEGAL_KEYS, LEGAL_LANGS, LEGAL_UPDATED, legalEnglishUrl, legalUrl } from "@/lib/site/legal-i18n";
import { SITE_PAGES } from "@/lib/site/pages";

/** Every public page in every language it exists in, each listing its translations (hreflang). */
export default function sitemap(): MetadataRoute.Sitemap {
  // Every URL carries the date of its own last real edit (registered pages: src/lib/site/pages.ts; guides: their own file; the newer of that and the page's answer-engine copy).
  const paths: { path: SitePath; lastModified: string }[] = [
    ...SITE_PAGES.map((p) => {
      const key = aeoKeyForPath(p.path);
      return { path: p.path, lastModified: latestDate(p.updated, key ? aeoUpdated(key) : null) };
    }),
    ...guideSlugs().map((slug) => ({ path: `/guides/${slug}` as SitePath, lastModified: latestDate(guideFor("en", slug)?.updated ?? CONTENT_UPDATED, aeoUpdated(`guides/${slug}`)) })),
  ];
  const pages = paths.flatMap(({ path, lastModified }) => {
    const langs = pageLangs(path);
    return langs.map((lang) => ({
      url: siteUrl(lang, path),
      // A Spanish or Portuguese address is as new as the day it went online, however old the page is: IndexNow sends by this date.
      lastModified: isSiteLang(lang) ? lastModified : latestDate(lastModified, PARTIAL_RELEASED[lang]),
      alternates: { languages: { ...Object.fromEntries(langs.map((l) => [HREFLANG[l], siteUrl(l, path)])), "x-default": siteUrl("en", path) } },
    }));
  });
  // The legal pages: the English originals stay at /privacy etc. (not under /en/) and list their Kurdish and Arabic translations.
  const legal = LEGAL_KEYS.flatMap((key) => {
    const languages = { en: legalEnglishUrl(key), ku: legalUrl("ku", key), ar: legalUrl("ar", key), "x-default": legalEnglishUrl(key) };
    return [
      { url: legalEnglishUrl(key), lastModified: LEGAL_UPDATED[key], alternates: { languages } },
      ...LEGAL_LANGS.map((lang) => ({ url: legalUrl(lang, key), lastModified: LEGAL_UPDATED[key], alternates: { languages } })),
    ];
  });
  return [...pages, ...legal];
}
