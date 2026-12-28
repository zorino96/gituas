// The few words the answer-engine blocks need around their content (the blocks carry their own headings).

import { AEO_UI_ES } from "./chrome.es";
import { AEO_UI_PT } from "./chrome.pt";
import type { PublicLang } from "./langs";

export interface AeoUi {
  /** Heading of the list of answer pages a page links to. */
  relatedAnswers: string;
  /** Heading of the related links at the end of an answer page. */
  relatedTitle: string;
  guides: string;
  features: string;
  mcp: string;
}

export const AEO_UI: Record<PublicLang, AeoUi> = {
  en: { relatedAnswers: "Related answers", relatedTitle: "Related pages", guides: "Guides", features: "Features", mcp: "MCP server" },
  ku: { relatedAnswers: "وەڵامی پەیوەندیدار", relatedTitle: "پەڕەی پەیوەندیدار", guides: "ڕێنماییەکان", features: "تایبەتمەندییەکان", mcp: "سێرڤەری MCP" },
  ar: { relatedAnswers: "إجابات ذات صلة", relatedTitle: "صفحات ذات صلة", guides: "الأدلة", features: "الميزات", mcp: "خادم MCP" },
  es: AEO_UI_ES,
  pt: AEO_UI_PT,
};
