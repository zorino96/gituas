// The MCP server's words for one language. The keys live in mcp-words.ckb.ts; mcp-words.ar.ts and mcp-words.en.ts match them.
// Nothing here is server-only, so the consent page, Settings and the personal-link pages can all import it.

import type { Lang } from "./lang";
import { mcpAr } from "./mcp-words.ar";
import { mcpCkb } from "./mcp-words.ckb";
import { mcpEn } from "./mcp-words.en";

export type McpWords = typeof mcpCkb;

const WORDS: Record<Lang, McpWords> = { ckb: mcpCkb, ar: mcpAr, en: mcpEn };

/** The MCP words for a language (Sorani by default, as the rest of the app). */
export function mcpWords(lang: Lang): McpWords {
  return WORDS[lang];
}
