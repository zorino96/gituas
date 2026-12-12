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
export const MCP_DESCRIPTION =
  "Work with your Facebook, Instagram, TikTok, YouTube and WhatsApp accounts from your AI app: read comments and messages, reply, and post, with your approval.";

/** The page that explains the server: the MCP overview once the website has it, else the connect guide (which exists today). */
export const mcpInfoUrl = (): string => siteUrl("en", SITE_PAGES.some((p) => p.path === "/mcp") ? "/mcp" : "/connect-ai");
