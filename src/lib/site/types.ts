// The shapes of the website's written content (src/lib/site/content/*.json), one object per language.

import type { SitePlatform } from "./langs";

export interface TitleBody {
  title: string;
  body: string;
}

export interface Qa {
  q: string;
  a: string;
}

export interface Landing {
  metaTitle: string;
  metaDescription: string;
  h1: string;
  lead: string;
  /** The one-sentence definition of the product, quoted by answer engines. */
  definition: string;
  /** The hero's two buttons: connect (sign up) and the /mcp page. */
  buttons: { start: string; mcp: string };
  /** What the MCP server does, short, for the structured data. */
  mcpFeatures: string[];
  /** Three steps from adding the connector to the first post. */
  steps: TitleBody[];
  /** Things to say to the AI app, with what happens then. */
  say: { title: string; items: { say: string; happens: string }[] };
  /** Standing rules and their limits. */
  rules: { title: string; intro: string; points: string[] };
  /** What works on each platform: `cells` follow `columns` after the first (the platform's name). */
  platforms: { title: string; /** What Gituas does on each platform in one paragraph, above the table. */ lead: string; caption: string; columns: string[]; rows: { id: SitePlatform; cells: string[] }[]; note: string };
  /** The two MCP plans. */
  plans: { title: string; intro: string; rulesFree: string; rulesUnlimited: string; note: string };
  /** The section about the app itself (bot, orders, video), below the MCP. */
  also: { title: string; intro: string };
  features: TitleBody[];
  audience: TitleBody[];
  market: { title: string; paragraphs: string[] };
  /** The short "Outside Iraq" section: what works anywhere and what stays local. */
  outside: { title: string; paragraphs: string[] };
  trust: { text: string; link: string };
  pricing: { title: string; intro: string; note: string };
  /** The questions about the MCP, shown before `faq`. */
  mcpFaq: Qa[];
  faq: Qa[];
  closing: { title: string; body: string };
}

export interface GuideSection {
  h2: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface Guide {
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  /** The direct answer to the page's question. */
  answer: string;
  keyPoints: string[];
  sections: GuideSection[];
  steps?: { name: string; text: string }[];
  faq: Qa[];
  related: string[];
  /** ISO dates (YYYY-MM-DD) of the first version and the last real edit; the site-wide dates are used when missing. */
  published?: string;
  updated?: string;
}

/** The text of one /mcp/<platform> page (what an AI app can do on that platform, and what it cannot). Written in src/lib/site/content/. */
export interface McpPageCopy {
  title: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  intro: string;
  /** Example things a person asks their AI app to do on this platform. */
  asks: string[];
  /** What the platform or Gituas does not allow. */
  limits: string[];
  faq: Qa[];
}

/** One /features/<slug> page: a direct answer, the steps, what it will not do. */
export interface FeaturePage {
  slug: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  /** The direct answer to the page's question, quoted by answer engines. */
  answer: string;
  steps: string[];
  wontDo: string[];
  faq: Qa[];
  /** Slug of the guide this page leads into. */
  guide: string;
}

/** The text of the /facts page: the product's verified facts in one citable place. */
export interface FactsCopy {
  metaTitle: string;
  metaDescription: string;
  h1: string;
  intro: string;
  sections: { h2: string; rows: { label: string; value: string }[] }[];
  faq: Qa[];
}
