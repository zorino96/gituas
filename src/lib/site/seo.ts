// Metadata and structured data (JSON-LD) of the public pages. Everything stated here is also visible on the page:
// search engines penalise markup for things a visitor cannot see, and answer engines quote what is written.
// Every price comes from pricingFacts() (US dollars only). There is no aggregateRating or review anywhere: Gituas has
// no verified ratings to show.

import { existsSync } from "node:fs";
import nodePath from "node:path";

import type { Metadata } from "next";

import type { AeoDefinition, AeoPageCopy } from "./aeo-types";
import { CHROME } from "./chrome";
import { CONTENT_PUBLISHED, CONTENT_UPDATED } from "./content";
import { DOC_LANG, HREFLANG, OG_LOCALE, SITE_LANGS, SITE_ORIGIN, siteUrl, type SitePath, type SiteLang } from "./langs";
import { SITE_PAGES } from "./pages";
import type { PlanRow, PricingFacts } from "./pricing";
import { SOCIAL_PROFILES } from "./profiles";
import type { Guide, Landing, Qa } from "./types";

export const SITE_NAME = "Gituas";
export const LOGO_URL = `${SITE_ORIGIN}/brand/gituas-mark-512.png`;

/** The @id of each shared node: the same in every language and on every page, so a crawler joins them into one entity. */
export const ORG_ID = `${SITE_ORIGIN}/#organization`;
export const WEBSITE_ID = `${SITE_ORIGIN}/#website`;
export const SOFTWARE_ID = `${SITE_ORIGIN}/#software`;
export const LOGO_ID = `${SITE_ORIGIN}/#logo`;

const OG_ALT: Record<SiteLang, string> = {
  en: "Gituas: AI replies, orders and video ads for creators and businesses in Kurdistan and Iraq",
  ku: "گیتواس: وەڵامی خۆکار، داواکاری و ڤیدیۆی ڕیکلام بە AI بۆ ئەکاونتەکانی کوردستان و عێراق",
  ar: "Gituas: ردود تلقائية وطلبات وإعلانات فيديو بالذكاء الاصطناعي لمتاجر كردستان والعراق",
};

/** The page types that have their own share picture (public/og/<key>-<lang>.png, made by scripts/render-og.mts). */
export type OgKey = "home" | "pricing" | "guides" | "mcp" | "connect-ai" | "facts";
const DEFAULT_OG = `${SITE_ORIGIN}/og/gituas-1200x630.png`;

/** Which share picture a page uses, by its path. */
export function ogKeyFor(p: string): OgKey {
  if (p === "/pricing") return "pricing";
  if (p === "/guides" || p.startsWith("/guides/") || p.startsWith("/answers/")) return "guides";
  if (p === "/mcp" || p.startsWith("/mcp/")) return "mcp";
  if (p === "/connect-ai") return "connect-ai";
  if (p === "/facts") return "facts";
  return "home";
}

const ogFileCache = new Map<string, boolean>();
const hasOgFile = (file: string): boolean => {
  let ok = ogFileCache.get(file);
  if (ok === undefined) {
    try {
      ok = existsSync(nodePath.join(process.cwd(), "public", "og", file));
    } catch {
      ok = false;
    }
    ogFileCache.set(file, ok);
  }
  return ok;
};

/** The share picture of a page type in a language; the general picture until that file has been rendered. */
export const ogImage = (lang: SiteLang, key: OgKey = "home") => {
  const file = `${key}-${lang}.png`;
  return { url: hasOgFile(file) ? `${SITE_ORIGIN}/og/${file}` : DEFAULT_OG, width: 1200, height: 630, alt: OG_ALT[lang] };
};

/** Canonical + hreflang alternates for one page in every language (x-default is English). */
export function alternatesFor(lang: SiteLang, path: SitePath): { canonical: string; languages: Record<string, string> } {
  return {
    canonical: siteUrl(lang, path),
    languages: {
      ...Object.fromEntries(SITE_LANGS.map((l) => [HREFLANG[l], siteUrl(l, path)])),
      "x-default": siteUrl("en", path),
    },
  };
}

export function pageMetadata(o: { lang: SiteLang; path: SitePath; title: string; description: string; type?: "website" | "article"; og?: OgKey }): Metadata {
  const url = siteUrl(o.lang, o.path);
  const image = ogImage(o.lang, o.og ?? ogKeyFor(o.path));
  return {
    title: { absolute: o.title },
    description: o.description,
    // The llms.txt link lives here (a page's alternates replace its layout's): AI agents that read the head find the site's plain-text version.
    alternates: { ...alternatesFor(o.lang, o.path), types: { "text/plain": [{ url: `${SITE_ORIGIN}/llms.txt`, title: "llms.txt" }] } },
    openGraph: {
      type: o.type ?? "website",
      url,
      siteName: SITE_NAME,
      title: o.title,
      description: o.description,
      locale: OG_LOCALE[o.lang],
      alternateLocale: SITE_LANGS.filter((l) => l !== o.lang).map((l) => OG_LOCALE[l]),
      images: [image],
    },
    twitter: { card: "summary_large_image", title: o.title, description: o.description, images: [image.url] },
    robots: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  };
}

type Json = Record<string, unknown>;

/** A date as the full ISO time in Baghdad's offset, the form search engines read most reliably. */
export const isoDate = (d: string): string => (d.length > 10 ? d : `${d}T00:00:00+03:00`);

export const organization = (): Json => ({
  "@type": "Organization",
  "@id": ORG_ID,
  name: SITE_NAME,
  url: SITE_ORIGIN,
  logo: { "@type": "ImageObject", "@id": LOGO_ID, url: LOGO_URL, width: 512, height: 512, caption: SITE_NAME },
  image: { "@id": LOGO_ID },
  alternateName: ["گیتواس", "جيتواس"],
  description:
    "Gituas is an AI assistant for shops, creators and businesses in Kurdistan and Iraq. It answers comments and messages, collects orders and makes posts and video ads for Facebook, Instagram, TikTok, YouTube and WhatsApp. On WhatsApp it replies inside the 24-hour window.",
  email: "hello@gituas.com",
  ...(SOCIAL_PROFILES.length ? { sameAs: SOCIAL_PROFILES } : {}),
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "customer support",
    email: "hello@gituas.com",
    availableLanguage: ["Kurdish", "Arabic", "English"],
  },
  subOrganization: { "@type": "Organization", name: "Hawalnoos", alternateName: "هەواڵنووس", url: "https://hawalnoos.com" },
  areaServed: [
    { "@type": "AdministrativeArea", name: "Kurdistan Region of Iraq" },
    { "@type": "Country", name: "Iraq" },
  ],
});

export const website = (): Json => ({
  "@type": "WebSite",
  "@id": WEBSITE_ID,
  url: SITE_ORIGIN,
  name: SITE_NAME,
  alternateName: ["گیتواس", "جيتواس"],
  publisher: { "@id": ORG_ID },
  inLanguage: SITE_LANGS.map((l) => DOC_LANG[l]),
});

/** A pointer to the product's node, for pages that are about it. */
export const softwareRef = (): Json => ({ "@id": SOFTWARE_ID });

// The schema price is in US dollars, the only price shown anywhere.
const offer = (lang: SiteLang, name: string, blurb: string, price: number, extra: Json = {}): Json => ({
  "@type": "Offer",
  name,
  description: blurb,
  price: String(price),
  priceCurrency: "USD",
  priceSpecification: { "@type": "UnitPriceSpecification", price: String(price), priceCurrency: "USD", unitText: "workspace", ...(price > 0 ? { billingDuration: "P30D" } : {}) },
  availability: "https://schema.org/InStock",
  url: siteUrl(lang, "/pricing"),
  ...extra,
});

export function softwareApplication(lang: SiteLang, landing: Landing, facts: PricingFacts): Json {
  const planOffers = facts.plans.map((p) => offer(lang, CHROME[lang].pricing.plans[p.plan].name, CHROME[lang].pricing.plans[p.plan].blurb(p), p.price));
  const mcpOffers = facts.mcp.filter((m) => m.price > 0).map((m) => offer(lang, CHROME[lang].pricing.mcp.plans[m.plan].name, CHROME[lang].pricing.mcp.plans[m.plan].blurb(m), m.price, { category: "add-on" }));
  return {
    "@type": "SoftwareApplication",
    "@id": SOFTWARE_ID,
    name: SITE_NAME,
    url: SITE_ORIGIN,
    image: ogImage(lang).url,
    description: landing.definition,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    isAccessibleForFree: true,
    inLanguage: SITE_LANGS.map((l) => DOC_LANG[l]),
    featureList: landing.features.map((f) => f.title),
    publisher: { "@id": ORG_ID },
    // US dollars; a paid plan lasts 30 days, the Free plan has no time limit. MCP Unlimited is an add-on to the plans.
    offers: {
      "@type": "AggregateOffer",
      lowPrice: "0",
      highPrice: String(Math.max(...facts.plans.map((p) => p.price))),
      priceCurrency: "USD",
      offerCount: planOffers.length + mcpOffers.length,
      offers: [...planOffers, ...mcpOffers],
    },
  };
}

const planSlug = (plan: PlanRow["plan"]): string => plan.toLowerCase();

/** One Product per plan (Free, Basic, Pro, Max) and one for MCP Unlimited: what a search result's product snippet reads. */
export function planProducts(lang: SiteLang, facts: PricingFacts): Json[] {
  const url = siteUrl(lang, "/pricing");
  const image = ogImage(lang, "pricing").url;
  const product = (id: string, name: string, description: string, price: number): Json => ({
    "@type": "Product",
    "@id": `${url}#plan-${id}`,
    name: name.startsWith(SITE_NAME) ? name : `${SITE_NAME} ${name}`,
    description,
    image,
    brand: { "@type": "Brand", name: SITE_NAME },
    category: "Software subscription",
    isRelatedTo: softwareRef(),
    offers: {
      "@type": "Offer",
      price: String(price),
      priceCurrency: "USD",
      priceSpecification: { "@type": "UnitPriceSpecification", price: String(price), priceCurrency: "USD", ...(price > 0 ? { billingDuration: "P30D" } : {}) },
      availability: "https://schema.org/InStock",
      url,
      seller: { "@id": ORG_ID },
    },
  });
  const c = CHROME[lang].pricing;
  return [
    ...facts.plans.map((p) => product(planSlug(p.plan), c.plans[p.plan].name, c.plans[p.plan].blurb(p), p.price)),
    ...facts.mcp.filter((m) => m.price > 0).map((m) => product(`mcp-${m.plan.toLowerCase()}`, c.mcp.plans[m.plan].name, c.mcp.plans[m.plan].blurb(m), m.price)),
  ];
}

/** A question-and-answer block. Pass the page's @id when other nodes point at it (`<url>#faq`). */
export const faqPage = (faq: Qa[], id?: string): Json => ({
  "@type": "FAQPage",
  ...(id ? { "@id": id } : {}),
  mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
});

/** Numbered breadcrumbs. The @id defaults to `<last item url>#breadcrumb`. */
export const breadcrumbs = (items: { name: string; url: string }[], id?: string): Json => ({
  "@type": "BreadcrumbList",
  "@id": id ?? `${items[items.length - 1]?.url ?? SITE_ORIGIN}#breadcrumb`,
  itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: it.url })),
});

/**
 * The WebPage node of a page: it joins the page to the website, the product, its breadcrumb and (when it has one) its
 * FAQ by @id. Its name and description are the page's own, in the page's language.
 */
export function webPage(o: {
  lang: SiteLang;
  path: SitePath;
  name: string;
  description: string;
  type?: "WebPage" | "CollectionPage" | "AboutPage" | "FAQPage";
  /** The @id of the node that is the main thing on the page (for example `<url>#faq`). */
  mainEntityId?: string;
  /** The @id of the page's BreadcrumbList; defaults to `<url>#breadcrumb`. `false` for a page with no breadcrumb (the home page). */
  breadcrumbId?: string | false;
  /** The page's address when it is not under /<lang>/ (the English legal pages). */
  url?: string;
  /** ISO date of the last real edit. */
  dateModified?: string;
  /** CSS selectors of the parts of the page worth reading aloud (see aeoSpeakable); only selectors that exist on the page. */
  speakable?: string[];
}): Json {
  const url = o.url ?? siteUrl(o.lang, o.path);
  return {
    "@type": o.type ?? "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: o.name,
    description: o.description,
    inLanguage: DOC_LANG[o.lang],
    isPartOf: { "@id": WEBSITE_ID },
    about: softwareRef(),
    primaryImageOfPage: { "@id": LOGO_ID },
    ...(o.breadcrumbId === false ? {} : { breadcrumb: { "@id": o.breadcrumbId ?? `${url}#breadcrumb` } }),
    ...(o.mainEntityId ? { mainEntity: { "@id": o.mainEntityId } } : {}),
    dateModified: isoDate(o.dateModified ?? SITE_PAGES.find((p) => p.path === o.path)?.updated ?? CONTENT_UPDATED),
    ...(speakable(o.speakable ?? []) ? { speakable: speakable(o.speakable ?? []) } : {}),
  };
}

/** A SpeakableSpecification for the given CSS selectors, or null when there are none. */
export const speakable = (selectors: string[]): Json | null => (selectors.length ? { "@type": "SpeakableSpecification", cssSelector: selectors } : null);

/** The selectors of a page's parts that read well aloud: its definition, its speakable blocks and (when short enough) its direct answer. */
export function aeoSpeakable(aeo: AeoPageCopy | null | undefined, o: { answerWords?: number } = {}): string[] {
  const out: string[] = [];
  if (o.answerWords !== undefined && o.answerWords <= 70) out.push(".site-answer");
  if (aeo?.definition) out.push(".site-definition");
  if (aeo?.blocks.some((b) => b.speakable)) out.push(".site-aeo-speak");
  return out;
}

/** The words in a text, split on spaces. */
export const wordCount = (t: string): number => t.split(/\s+/).filter(Boolean).length;

/** The definition of a term on a page: a DefinedTerm that is the page's `#definition`. */
export function definedTerm(o: { lang: SiteLang; url: string; def: AeoDefinition }): Json {
  return {
    "@type": "DefinedTerm",
    "@id": `${o.url}#definition`,
    name: o.def.term,
    ...(o.def.alternateNames?.length ? { alternateName: o.def.alternateNames } : {}),
    description: o.def.text,
    inLanguage: DOC_LANG[o.lang],
    url: `${o.url}#definition`,
    subjectOf: { "@id": `${o.url}#webpage` },
  };
}

/** A HowTo with named steps (the answer-engine how-tos and the home page's "How it works"). */
export function howToFrom(o: { id: string; name: string; description?: string; steps: { name: string; text: string }[]; lang: SiteLang; og?: OgKey }): Json {
  return {
    "@type": "HowTo",
    "@id": o.id,
    name: o.name,
    ...(o.description ? { description: o.description } : {}),
    inLanguage: DOC_LANG[o.lang],
    image: ogImage(o.lang, o.og).url,
    step: o.steps.map((s, i) => ({ "@type": "HowToStep", position: i + 1, name: s.name, text: s.text })),
  };
}

/** The extra nodes of a page's answer-engine copy: its DefinedTerm and, where the page has no HowTo of its own, its HowTo. */
export function aeoNodes(o: { lang: SiteLang; url: string; aeo: AeoPageCopy; allowHowTo: boolean }): Json[] {
  const nodes: Json[] = [];
  if (o.aeo.definition) nodes.push(definedTerm({ lang: o.lang, url: o.url, def: o.aeo.definition }));
  if (o.allowHowTo && o.aeo.howTo) nodes.push(howToFrom({ id: `${o.url}#howto`, lang: o.lang, ...o.aeo.howTo }));
  return nodes;
}

/** A HowTo made of plain sentences (the feature pages). The @id is the caller's, for example `<url>#howto`. */
export function howToSteps(o: { id: string; name: string; steps: string[]; lang: SiteLang }): Json {
  return {
    "@type": "HowTo",
    "@id": o.id,
    name: o.name,
    inLanguage: DOC_LANG[o.lang],
    image: ogImage(o.lang).url,
    step: o.steps.map((s, i) => ({ "@type": "HowToStep", position: i + 1, name: s.split(/[.:;،؛]/)[0].trim().slice(0, 90) || s, text: s })),
  };
}

export function article(lang: SiteLang, g: Guide): Json {
  const url = siteUrl(lang, `/guides/${g.slug}`);
  return {
    "@type": "Article",
    "@id": `${url}#article`,
    headline: g.title,
    description: g.metaDescription,
    inLanguage: DOC_LANG[lang],
    image: [ogImage(lang, "guides").url],
    datePublished: isoDate(g.published ?? CONTENT_PUBLISHED),
    dateModified: isoDate(g.updated ?? CONTENT_UPDATED),
    mainEntityOfPage: { "@id": `${url}#webpage` },
    isPartOf: { "@id": `${siteUrl(lang, "/guides")}#webpage` },
    author: { "@type": "Organization", "@id": ORG_ID, name: SITE_NAME, url: SITE_ORIGIN },
    publisher: { "@id": ORG_ID },
  };
}

export const howTo = (lang: SiteLang, g: Guide): Json | null =>
  g.steps?.length
    ? {
        "@type": "HowTo",
        "@id": `${siteUrl(lang, `/guides/${g.slug}`)}#howto`,
        name: g.title,
        inLanguage: DOC_LANG[lang],
        image: ogImage(lang, "guides").url,
        step: g.steps.map((s, i) => ({ "@type": "HowToStep", position: i + 1, name: s.name, text: s.text })),
      }
    : null;

/** One <script type="application/ld+json"> payload for a page: a @graph of the given nodes. */
export const graph = (...nodes: (Json | null)[]): string =>
  JSON.stringify({ "@context": "https://schema.org", "@graph": nodes.filter(Boolean) }).replace(/</g, String.fromCharCode(92) + "u003c");

/** The payload of a page: the organization and the website always come first, then the page's own nodes. */
export const pageGraph = (...nodes: (Json | null)[]): string => graph(organization(), website(), ...nodes);
