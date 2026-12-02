// The website's written content, by language. The JSON files are written once and reviewed (not generated at
// request time): every claim in them comes from the product's fact pack.

import g1 from "./content/guides/automatic-replies-facebook-instagram-comments.json";
import g2 from "./content/guides/sell-on-social-media-iraq-kurdistan.json";
import g3 from "./content/guides/kurdish-ai-video-ads.json";
import g4 from "./content/guides/boost-which-post-and-audience.json";
import g5 from "./content/guides/kurdish-voice-notes-and-orders.json";
import g6 from "./content/guides/ai-replies-without-inventing-prices.json";
import landingJson from "./content/landing.json";
import type { SiteLang } from "./langs";
import { fillFacts } from "./pricing";
import type { Guide, Landing } from "./types";

const landing = landingJson as unknown as Record<SiteLang, Landing>;
const guides = [g1, g2, g3, g4, g5, g6] as unknown as { slug: string; en: Guide; ku: Guide; ar: Guide }[];

/** The date the content was last reviewed (ISO), shown on guides and given to search engines. */
export const CONTENT_UPDATED = "2026-12-03";
/** The date the first version went live (kept when the content is reviewed again). */
export const CONTENT_PUBLISHED = "2026-10-14";

// The landing copy carries {tokens} for every price and limit (see fillFacts), filled once per language from the product's own constants.
const fillDeep = <T,>(v: T, lang: SiteLang): T => {
  if (typeof v === "string") return fillFacts(v, lang) as T;
  if (Array.isArray(v)) return v.map((x) => fillDeep(x, lang)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillDeep(x, lang)])) as T;
  return v;
};
const filled: Partial<Record<SiteLang, Landing>> = {};
export const landingFor = (lang: SiteLang): Landing => (filled[lang] ??= fillDeep(landing[lang], lang));

export const guideSlugs = (): string[] => guides.map((g) => g.slug);

// The guides carry the same {tokens} as the landing copy, so no price or limit is typed into a sentence.
const filledGuides: Partial<Record<SiteLang, Guide[]>> = {};
export const guidesFor = (lang: SiteLang): Guide[] => (filledGuides[lang] ??= guides.map((g) => fillDeep(g[lang], lang)));

export const guideFor = (lang: SiteLang, slug: string): Guide | null => {
  const i = guides.findIndex((g) => g.slug === slug);
  return i < 0 ? null : (guidesFor(lang)[i] ?? null);
};
