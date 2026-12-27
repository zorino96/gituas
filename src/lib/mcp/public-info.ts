// What the MCP server says about itself in public: its name, logo, description and the page that explains it.
// Small and dependency-free on purpose: the server, the OAuth metadata, the server card and the registry file all read it.

import { SITE_ORIGIN, siteUrl } from "@/lib/site/langs";
import { SITE_PAGES } from "@/lib/site/pages";

export const MCP_TITLE = "Gituas";
export const MCP_LOGO_URL = `${SITE_ORIGIN}/brand/gituas-mark-512.png`;
export const MCP_ENDPOINT = `${SITE_ORIGIN}/mcp`;
/** Gituas's listing in the Claude connector directory (published 2026-12-12): one click to add it to Claude. */
export const CLAUDE_DIRECTORY_URL = "https://claude.ai/directory/connectors/gituas";
/** Gituas's entries in the other public MCP lists. */
export const MCP_REGISTRY_URL = "https://registry.modelcontextprotocol.io/?q=com.gituas";
export const GLAMA_URL = "https://glama.ai/mcp/connectors/com.gituas/gituas";
export const LOBEHUB_URL = "https://lobehub.com/mcp/gituas";
/** Our own page there exists from the launch week on (January 2027); a followed link to the site moves the free launch forward. */
export const MCP_HUNTER_URL = "https://mcp-hunter.com/";
/** The lists the site names in one line, in this order. */
export const MCP_LISTS = [
  { name: "Official MCP Registry", url: MCP_REGISTRY_URL },
  { name: "Glama", url: GLAMA_URL },
  { name: "LobeHub", url: LOBEHUB_URL },
  { name: "MCP Hunter", url: MCP_HUNTER_URL },
] as const;
export const MCP_DESCRIPTION =
  "Work with your Facebook, Instagram, TikTok, YouTube and WhatsApp accounts from your AI app: read comments and messages, reply, and post, with your approval.";

/** The name in the official MCP Registry, and the one line shown there (the card standard allows 100 characters). */
export const MCP_NAME = "com.gituas/gituas";
export const MCP_SHORT_DESCRIPTION = "Post, answer comments and messages on Facebook, Instagram, TikTok, YouTube, WhatsApp and Telegram.";
export const MCP_REPOSITORY_URL = "https://github.com/zorino96/gituas-mcp";
/** The standard server card (SEP-2127), which the site's AI catalog points to. */
export const MCP_CARD_URL = `${MCP_ENDPOINT}/server-card`;

/** The page that explains the server: the MCP overview once the website has it, else the connect guide (which exists today). */
export const mcpInfoUrl = (): string => siteUrl("en", SITE_PAGES.some((p) => p.path === "/mcp") ? "/mcp" : "/connect-ai");
