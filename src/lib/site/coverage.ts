// Which pages exist in the partial languages (es, pt). The full languages (SITE_LANGS) have every page.
// No content imports here: the language switch reads this in the browser.

import { isSiteLang, PARTIAL_LANGS, SITE_LANGS, type PartialLang, type PublicLang, type SitePath } from "./langs";

/** A path listed here is published: its page renders, and hreflang and the sitemap name it. Empty means nothing is. */
export const PARTIAL_PAGES: Record<PartialLang, ReadonlySet<SitePath>> = {
  es: new Set<SitePath>(),
  pt: new Set<SitePath>(),
};

export const hasPage = (lang: PublicLang, path: SitePath): boolean => isSiteLang(lang) || PARTIAL_PAGES[lang].has(path);

/** The languages one page exists in, the full ones first. */
export const pageLangs = (path: SitePath): PublicLang[] => [...SITE_LANGS, ...PARTIAL_LANGS.filter((l) => hasPage(l, path))];

/** The languages with at least one page. */
export const LIVE_LANGS: readonly PublicLang[] = [...SITE_LANGS, ...PARTIAL_LANGS.filter((l) => PARTIAL_PAGES[l].size > 0)];
