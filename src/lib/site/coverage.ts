// Which pages exist in the partial languages (es, pt). The full languages (SITE_LANGS) have every page.
// No content imports here: the language switch reads this in the browser.

import { isSiteLang, PARTIAL_LANGS, SITE_LANGS, SITE_PLATFORMS, type PartialLang, type PublicLang, type SitePath } from "./langs";

/**
 * The pages Spanish and Portuguese have (the same set in both): everything that leads to the MCP server, and the guides
 * written in both. Legal, facts, feature, comparison and answer pages exist only in the full languages.
 */
const PAGES: SitePath[] = [
  "",
  "/pricing",
  "/mcp",
  ...SITE_PLATFORMS.map((p): SitePath => `/mcp/${p}`),
  "/connect-ai",
  "/guides",
  "/about",
  "/guides/reply-to-instagram-comments-with-claude",
  "/guides/answer-facebook-page-comments-with-claude",
  "/guides/upload-to-youtube-from-claude",
  "/guides/schedule-instagram-facebook-posts-from-claude",
  "/guides/send-whatsapp-messages-from-claude",
  "/guides/reply-to-messenger-messages-with-claude",
  "/guides/reply-to-instagram-dms-with-claude",
];

/** A path listed here is published: its page renders, and hreflang and the sitemap name it. Empty means nothing is. */
export const PARTIAL_PAGES: Record<PartialLang, ReadonlySet<SitePath>> = {
  es: new Set<SitePath>(PAGES),
  pt: new Set<SitePath>(PAGES),
};

/** The day each partial language went online (ISO): no sitemap entry of it is dated earlier. Set it on the day of release. */
export const PARTIAL_RELEASED: Record<PartialLang, string> = { es: "2026-12-29", pt: "2026-12-29" };

export const hasPage = (lang: PublicLang, path: SitePath): boolean => isSiteLang(lang) || PARTIAL_PAGES[lang].has(path);

/** The languages one page exists in, the full ones first. */
export const pageLangs = (path: SitePath): PublicLang[] => [...SITE_LANGS, ...PARTIAL_LANGS.filter((l) => hasPage(l, path))];

/** The languages with at least one page. */
export const LIVE_LANGS: readonly PublicLang[] = [...SITE_LANGS, ...PARTIAL_LANGS.filter((l) => PARTIAL_PAGES[l].size > 0)];
