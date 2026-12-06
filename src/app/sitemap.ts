import type { MetadataRoute } from "next";
import { headers } from "next/headers";

import { NEWSROOM_ORIGIN } from "@/lib/hosts";
import { CONTENT_UPDATED, guideSlugs } from "@/lib/site/content";
import { HREFLANG, SITE_LANGS, siteUrl, type SitePath } from "@/lib/site/langs";
import { LEGAL_KEYS, LEGAL_LANGS, legalEnglishUrl, legalUrl } from "@/lib/site/legal-i18n";

/** Every public page in every language, each listing its translations (hreflang). Hawalnoos has its own short map. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = ((await headers()).get("host") ?? "").toLowerCase().split(":")[0];
  if (host.endsWith("hawalnoos.com")) return ["/", "/welcome", "/newsroom/guide", "/privacy", "/terms"].map((p) => ({ url: `${NEWSROOM_ORIGIN}${p}`, lastModified: CONTENT_UPDATED, changeFrequency: "monthly" as const, priority: p === "/" ? 1 : 0.6 }));

  const paths: { path: SitePath; priority: number; freq: "weekly" | "monthly" }[] = [
    { path: "", priority: 1, freq: "weekly" },
    { path: "/pricing", priority: 0.9, freq: "monthly" },
    { path: "/guides", priority: 0.8, freq: "weekly" },
    { path: "/about", priority: 0.5, freq: "monthly" },
    { path: "/connect-ai", priority: 0.5, freq: "monthly" },
    ...guideSlugs().map((slug) => ({ path: `/guides/${slug}` as SitePath, priority: 0.7, freq: "monthly" as const })),
  ];
  const pages = paths.flatMap(({ path, priority, freq }) =>
    SITE_LANGS.map((lang) => ({
      url: siteUrl(lang, path),
      lastModified: CONTENT_UPDATED,
      changeFrequency: freq,
      priority,
      alternates: { languages: { ...Object.fromEntries(SITE_LANGS.map((l) => [HREFLANG[l], siteUrl(l, path)])), "x-default": siteUrl("en", path) } },
    })),
  );
  // The Kurdish and Arabic translations of the legal pages; the English originals stay at /privacy etc. (not under /en/).
  const legal = LEGAL_KEYS.flatMap((key) =>
    LEGAL_LANGS.map((lang) => ({
      url: legalUrl(lang, key),
      lastModified: CONTENT_UPDATED,
      changeFrequency: "monthly" as const,
      priority: 0.3,
      alternates: { languages: { en: legalEnglishUrl(key), ku: legalUrl("ku", key), ar: legalUrl("ar", key), "x-default": legalEnglishUrl(key) } },
    })),
  );
  return [...pages, ...legal];
}
