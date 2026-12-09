import type { MetadataRoute } from "next";
import { headers } from "next/headers";

import { NEWSROOM_ORIGIN } from "@/lib/hosts";
import { CONTENT_UPDATED, guideFor, guideSlugs } from "@/lib/site/content";
import { HREFLANG, SITE_LANGS, siteUrl, type SitePath } from "@/lib/site/langs";
import { LEGAL_KEYS, LEGAL_LANGS, LEGAL_UPDATED, legalEnglishUrl, legalUrl } from "@/lib/site/legal-i18n";
import { SITE_PAGES } from "@/lib/site/pages";

/** Every public page in every language, each listing its translations (hreflang). Hawalnoos has its own short map. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = ((await headers()).get("host") ?? "").toLowerCase().split(":")[0];
  if (host.endsWith("hawalnoos.com")) return ["/", "/welcome", "/newsroom/guide", "/privacy", "/terms"].map((p) => ({ url: `${NEWSROOM_ORIGIN}${p}`, lastModified: CONTENT_UPDATED, changeFrequency: "monthly" as const, priority: p === "/" ? 1 : 0.6 }));

  // Every URL carries the date of its own last real edit (registered pages: src/lib/site/pages.ts; guides: their own file).
  const paths: { path: SitePath; lastModified: string }[] = [
    ...SITE_PAGES.map((p) => ({ path: p.path, lastModified: p.updated })),
    ...guideSlugs().map((slug) => ({ path: `/guides/${slug}` as SitePath, lastModified: guideFor("en", slug)?.updated ?? CONTENT_UPDATED })),
  ];
  const pages = paths.flatMap(({ path, lastModified }) =>
    SITE_LANGS.map((lang) => ({
      url: siteUrl(lang, path),
      lastModified,
      alternates: { languages: { ...Object.fromEntries(SITE_LANGS.map((l) => [HREFLANG[l], siteUrl(l, path)])), "x-default": siteUrl("en", path) } },
    })),
  );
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
