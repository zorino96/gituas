// The shapes of the answer-engine copy (src/lib/site/content/aeo/*.json and content/answers/*.json): short question-and-answer
// blocks, a one-sentence definition and a how-to, written once per language and rendered by src/app/(site)/_components/aeo-views.tsx.

import type { SitePlatform } from "./langs";
import type { Qa } from "./types";

export interface AeoList {
  ordered: boolean;
  items: string[];
}

export interface AeoTable {
  /** The visible <caption>. */
  caption: string;
  /** The header row; columns[0] is the row-header column's title (may be ""). */
  columns: string[];
  /** Rows of plain text: cells.length === columns.length - 1. */
  rows: { head: string; cells: string[] }[];
}

export interface AnswerBlock {
  /** kebab-case ASCII, unique on its page and identical in every language; it becomes the <h2 id> and the #fragment. */
  id: string;
  /** The question, rendered as the H2. */
  q: string;
  /** The direct answer, rendered first under the H2. */
  a: string;
  /** True when `a` stands alone read aloud. */
  speakable?: boolean;
  list?: AeoList;
  table?: AeoTable;
  /** An optional "read more" link; the path must be a registered page. */
  link?: { path: string; label: string };
}

export interface AeoDefinition {
  id: "definition";
  term: string;
  alternateNames?: string[];
  text: string;
}

export interface AeoHowTo {
  name: string;
  description?: string;
  steps: { name: string; text: string }[];
}

export interface AeoPageCopy {
  definition?: AeoDefinition;
  blocks: AnswerBlock[];
  howTo?: AeoHowTo;
}

export type AeoPageKey = "home" | "pricing" | "about" | "connect-ai" | "facts" | "mcp" | `mcp/${SitePlatform}` | `guides/${string}` | `features/${string}` | `compare/${string}`;

export interface AeoFile {
  page: AeoPageKey;
  /** YYYY-MM-DD of the last real edit. */
  updated: string;
  en: AeoPageCopy;
  ku: AeoPageCopy;
  ar: AeoPageCopy;
}

/** A short question-and-answer page at /<lang>/answers/<slug>. */
export interface AnswerPageCopy {
  slug: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  answer: string;
  definition?: AeoDefinition;
  blocks: AnswerBlock[];
  howTo?: AeoHowTo;
  faq: Qa[];
  related: { guides: string[]; features: string[]; mcp: SitePlatform[] };
}

export interface AnswerPageFile {
  slug: string;
  published: string;
  updated: string;
  en: AnswerPageCopy;
  ku: AnswerPageCopy;
  ar: AnswerPageCopy;
}
