// The website's written content, by language. The JSON files are written once and reviewed (not generated at
// request time): every claim in them comes from the product's fact pack.

import g1 from "./content/guides/automatic-replies-facebook-instagram-comments.json";
import g2 from "./content/guides/sell-on-social-media-iraq-kurdistan.json";
import g3 from "./content/guides/kurdish-ai-video-ads.json";
import g4 from "./content/guides/boost-which-post-and-audience.json";
import g5 from "./content/guides/kurdish-voice-notes-and-orders.json";
import g6 from "./content/guides/ai-replies-without-inventing-prices.json";
import g7 from "./content/guides/connect-facebook-page-business-portfolio.json";
import g8 from "./content/guides/reply-to-instagram-comments-with-claude.json";
import g9 from "./content/guides/answer-facebook-page-comments-with-claude.json";
import g10 from "./content/guides/upload-to-youtube-from-claude.json";
import g11 from "./content/guides/schedule-instagram-facebook-posts-from-claude.json";
import g12 from "./content/guides/send-whatsapp-messages-from-claude.json";
import g13 from "./content/guides/kurdish-arabic-sellers-in-europe.json";
import g14 from "./content/guides/connect-telegram-bot.json";
import gInstagramDms from "./content/guides/reply-to-instagram-dms-with-claude.json";
import gMessenger from "./content/guides/reply-to-messenger-messages-with-claude.json";
import factsJson from "./content/facts.json";
import feature1 from "./content/features/comment-auto-reply.json";
import compare1 from "./content/compare/ai-replies-vs-keyword-bots.json";
import compare2 from "./content/compare/gituas-vs-manychat.json";
import compare3 from "./content/compare/gituas-vs-mangbot.json";
import compareMetricool from "./content/compare/gituas-vs-metricool-mcp.json";
import compareBuffer from "./content/compare/gituas-vs-buffer-mcp.json";
import esInstagramDms from "./content/es/guides/reply-to-instagram-dms-with-claude.json";
import esG1 from "./content/es/guides/reply-to-instagram-comments-with-claude.json";
import esG2 from "./content/es/guides/answer-facebook-page-comments-with-claude.json";
import esG3 from "./content/es/guides/upload-to-youtube-from-claude.json";
import esG4 from "./content/es/guides/schedule-instagram-facebook-posts-from-claude.json";
import esG5 from "./content/es/guides/send-whatsapp-messages-from-claude.json";
import esMessenger from "./content/es/guides/reply-to-messenger-messages-with-claude.json";
import esLanding from "./content/es/landing.json";
import esMcp from "./content/es/mcp.json";
import ptInstagramDms from "./content/pt/guides/reply-to-instagram-dms-with-claude.json";
import ptG1 from "./content/pt/guides/reply-to-instagram-comments-with-claude.json";
import ptG2 from "./content/pt/guides/answer-facebook-page-comments-with-claude.json";
import ptG3 from "./content/pt/guides/upload-to-youtube-from-claude.json";
import ptG4 from "./content/pt/guides/schedule-instagram-facebook-posts-from-claude.json";
import ptG5 from "./content/pt/guides/send-whatsapp-messages-from-claude.json";
import ptMessenger from "./content/pt/guides/reply-to-messenger-messages-with-claude.json";
import ptLanding from "./content/pt/landing.json";
import ptMcp from "./content/pt/mcp.json";
import feature2 from "./content/features/inbox-auto-reply.json";
import feature3 from "./content/features/kurdish-arabic-replies.json";
import feature4 from "./content/features/schedule-posts.json";
import answer1 from "./content/answers/messaging-windows.json";
import answer2 from "./content/answers/connect-accounts.json";
import landingJson from "./content/landing.json";
import mcpJson from "./content/mcp.json";
import type { AnswerPageCopy } from "./aeo-types";
import { isSiteLang, type PartialLang, type PublicLang, type SitePlatform, type SiteLang } from "./langs";
import { fillFacts, numberIn } from "./pricing";
import type { FactsCopy, FeaturePage, Guide, Landing, McpPageCopy, Qa } from "./types";

const landing = landingJson as unknown as Record<SiteLang, Landing>;
const guides = [g1, g2, g3, g4, g5, g6, g7, g8, g9, g10, g11, g12, g13, g14, gMessenger, gInstagramDms] as unknown as { slug: string; en: Guide; ku: Guide; ar: Guide }[];

// Spanish and Portuguese have only some pages (coverage.ts), so their copy is in its own files, in one language each.
const partial = {
  es: { landing: esLanding, mcp: esMcp, guides: [esG1, esG2, esG3, esG4, esG5, esMessenger, esInstagramDms] },
  pt: { landing: ptLanding, mcp: ptMcp, guides: [ptG1, ptG2, ptG3, ptG4, ptG5, ptMessenger, ptInstagramDms] },
} as unknown as Record<PartialLang, { landing: Landing; mcp: { hub: McpHubCopy; ui: McpUi; platforms: Record<SitePlatform, McpPlatformCopy> }; guides: Guide[] }>;

/** The date the content was last reviewed (ISO), shown on guides and given to search engines. */
export const CONTENT_UPDATED = "2026-12-29";
/** The date the first version went live (kept when the content is reviewed again). */
export const CONTENT_PUBLISHED = "2026-10-14";

// The landing copy carries {tokens} for every price and limit (see fillFacts), filled once per language from the product's own constants.
export const fillDeep = <T,>(v: T, lang: PublicLang): T => {
  if (typeof v === "string") return fillFacts(v, lang) as T;
  if (Array.isArray(v)) return v.map((x) => fillDeep(x, lang)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillDeep(x, lang)])) as T;
  return v;
};
const filled: Partial<Record<PublicLang, Landing>> = {};
export const landingFor = (lang: PublicLang): Landing => (filled[lang] ??= fillDeep(isSiteLang(lang) ? landing[lang] : partial[lang].landing, lang));

export const guideSlugs = (): string[] => guides.map((g) => g.slug);
/** The guides one language has, in the same order as guidesFor. */
export const guideSlugsFor = (lang: PublicLang): string[] => (isSiteLang(lang) ? guideSlugs() : partial[lang].guides.map((g) => g.slug));

// The guides carry the same {tokens} as the landing copy, so no price or limit is typed into a sentence.
const filledGuides: Partial<Record<PublicLang, Guide[]>> = {};
export const guidesFor = (lang: PublicLang): Guide[] => (filledGuides[lang] ??= fillDeep(isSiteLang(lang) ? guides.map((g) => g[lang]) : partial[lang].guides, lang));

export const guideFor = (lang: PublicLang, slug: string): Guide | null => {
  const i = guideSlugsFor(lang).indexOf(slug);
  return i < 0 ? null : (guidesFor(lang)[i] ?? null);
};

// ---- The /mcp pages: the hub and one page per platform (content/mcp.json), filled with the same {tokens} as the guides. ----

/** The words around the MCP pages' lists and links; {n} and {platform} are filled by the page. */
export interface McpUi {
  asksTitle: string;
  limitsTitle: string;
  confirmTitle: string;
  stepsTitle: string;
  toolsTitle: string;
  toolsIntro: string;
  toolsIntroGeneral: string;
  readOnly: string;
  writes: string;
  destructive: string;
  faqTitle: string;
  platformsTitle: string;
  platformLink: string;
  hubLink: string;
  connectLink: string;
  connectLead: string;
  guidesTitle: string;
  updated: string;
  start: string;
  onThisPage: string;
  moreTitle: string;
}

/** One platform page: McpPageCopy plus the steps and the note on what needs a confirm. */
export interface McpPlatformCopy extends McpPageCopy {
  confirmNote: string;
  steps: string[];
}

export interface McpHubCopy {
  title: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  answer: string;
  sections: { h2: string; paragraphs: string[] }[];
  platformCards: Record<SitePlatform, string>;
  generalTitle: string;
  generalText: string;
  faq: Qa[];
}

const mcp = mcpJson as unknown as {
  hub: Record<SiteLang, McpHubCopy>;
  ui: Record<SiteLang, McpUi>;
  platforms: Record<SitePlatform, Record<SiteLang, McpPlatformCopy>>;
};

/** The date the /mcp pages were last edited (ISO). */
export const MCP_UPDATED = CONTENT_UPDATED;

export const mcpHubFor = (lang: PublicLang): McpHubCopy => fillDeep(isSiteLang(lang) ? mcp.hub[lang] : partial[lang].mcp.hub, lang);
export const mcpUiFor = (lang: PublicLang): McpUi => (isSiteLang(lang) ? mcp.ui[lang] : partial[lang].mcp.ui);
export const mcpPlatformFor = (lang: PublicLang, platform: SitePlatform): McpPlatformCopy => fillDeep(isSiteLang(lang) ? mcp.platforms[platform][lang] : partial[lang].mcp.platforms[platform], lang);

// ---- The /facts page (content/facts.json): the product's verified facts, with the prices and limits read from the product's own settings. ----

const facts = factsJson as unknown as Record<SiteLang, FactsCopy>;

/** The date the /facts page was last edited (ISO). */
export const FACTS_UPDATED = CONTENT_UPDATED;

/** The facts page in one language. `tools` is the number of MCP tools the server registers (the page passes it, so the text never states a stale count). */
export const factsFor = (lang: SiteLang, tools: number): FactsCopy => {
  const filledFacts = fillDeep(facts[lang], lang);
  return JSON.parse(JSON.stringify(filledFacts).replaceAll("{tools}", numberIn(lang, tools))) as FactsCopy;
};

// ---- The /features pages (content/features/*.json): one direct answer, the steps and what it will not do, each leading into a guide. ----

export interface FeatureCopy extends FeaturePage {
  details: { h2: string; paragraphs: string[] }[];
  published: string;
  updated: string;
}

const features = [feature1, feature2, feature3, feature4] as unknown as ({ slug: string; published: string; updated: string } & Record<SiteLang, FeaturePage & { details: FeatureCopy["details"] }>)[];

export const featureSlugs = (): string[] => features.map((f) => f.slug);

export const featureFor = (lang: SiteLang, slug: string): FeatureCopy | null => {
  const f = features.find((x) => x.slug === slug);
  return f ? { ...fillDeep(f[lang], lang), published: f.published, updated: f.updated } : null;
};

// ---- The /compare pages (content/compare/*.json): a plain comparison of two ways to do one job. ----

export interface CompareCopy {
  slug: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  answer: string;
  columns: { aspect: string; bot: string; gituas: string };
  rows: { aspect: string; bot: string; gituas: string }[];
  details: { h2: string; paragraphs: string[] }[];
  whenBot: string[];
  /** Heading of the "when the other tool fits" list; the other tool's column title when absent. */
  whenTitle?: string;
  faq: Qa[];
  /** Slug of the guide this page leads into. */
  guide: string;
  published: string;
  updated: string;
}

const compares = [compare1, compare2, compare3, compareMetricool, compareBuffer] as unknown as ({ slug: string; published: string; updated: string } & Record<SiteLang, Omit<CompareCopy, "published" | "updated">>)[];

export const compareSlugs = (): string[] => compares.map((c) => c.slug);

export const compareFor = (lang: SiteLang, slug: string): CompareCopy | null => {
  const c = compares.find((x) => x.slug === slug);
  return c ? { ...fillDeep(c[lang], lang), published: c.published, updated: c.updated } : null;
};

// ---- The /answers pages (content/answers/*.json): one short question, a direct answer, answer blocks and an FAQ. ----

export type AnswerCopy = AnswerPageCopy & { published: string; updated: string };

const answers = [answer1, answer2] as unknown as { slug: string; published: string; updated: string; en: AnswerPageCopy; ku: AnswerPageCopy; ar: AnswerPageCopy }[];

export const answerSlugs = (): string[] => answers.map((a) => a.slug);

/** `tools` is the number of MCP tools the server registers (the page passes it, so a text with {tools} never states a stale count). */
export const answerFor = (lang: SiteLang, slug: string, tools?: number): AnswerCopy | null => {
  const a = answers.find((x) => x.slug === slug);
  if (!a) return null;
  const filledAnswer = fillDeep(a[lang], lang);
  const body = tools === undefined ? filledAnswer : (JSON.parse(JSON.stringify(filledAnswer).replaceAll("{tools}", numberIn(lang, tools))) as AnswerPageCopy);
  return { ...body, published: a.published, updated: a.updated };
};
