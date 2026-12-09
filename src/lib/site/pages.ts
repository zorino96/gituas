// The website's registered pages (without guides, which come from the guide files). The sitemap and llms.txt read only this
// list, so a page appears there once it is registered and no address that would be a 404 is ever listed. Each `updated` is
// the date of the last real edit of that page's content (not the build date).

import type { SitePath } from "./langs";

export interface SitePage {
  path: SitePath;
  /** ISO date (YYYY-MM-DD) of the last real edit. */
  updated: string;
  priority: number;
  freq: "weekly" | "monthly";
  /** English name and one-line description for llms.txt's "Main pages". Pages without it get a plain line made from the path. */
  llms?: { title: string; description: string };
}

export const SITE_PAGES: SitePage[] = [
  { path: "", updated: "2026-12-09", priority: 1, freq: "weekly" },
  { path: "/pricing", updated: "2026-12-09", priority: 0.9, freq: "monthly" },
  { path: "/guides", updated: "2026-12-09", priority: 0.8, freq: "weekly" },
  { path: "/about", updated: "2026-10-14", priority: 0.5, freq: "monthly" },
  { path: "/connect-ai", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "Connect an AI app", description: "How to add the Gituas MCP server to Claude, ChatGPT, OpenCode or Claude Code, with the full tool list." } },
  { path: "/mcp", updated: "2026-12-09", priority: 0.8, freq: "monthly", llms: { title: "MCP server overview", description: "What the Gituas MCP server does for Facebook, Instagram, TikTok, YouTube and WhatsApp, what it costs and how it stays under your control." } },
  { path: "/mcp/facebook", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "Facebook MCP server", description: "What an AI app can do on a Facebook Page through Gituas." } },
  { path: "/mcp/instagram", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "Instagram MCP server", description: "What an AI app can do on an Instagram professional account through Gituas." } },
  { path: "/mcp/whatsapp", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "WhatsApp MCP server", description: "What an AI app can do on a WhatsApp Business number through Gituas." } },
  { path: "/mcp/tiktok", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "TikTok MCP server", description: "What an AI app can do on a TikTok account through Gituas." } },
  { path: "/mcp/youtube", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "YouTube MCP server", description: "What an AI app can do on a YouTube channel through Gituas." } },
  { path: "/facts", updated: "2026-12-09", priority: 0.6, freq: "monthly", llms: { title: "Gituas facts", description: "The verified facts about Gituas in one place: plans and prices in US dollars, platforms, the MCP server and the rules it follows." } },
  { path: "/features/comment-auto-reply", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "Automatic replies to Facebook and Instagram comments", description: "How a price comment gets a public reply and a private price message in Kurdish or Arabic." } },
  { path: "/features/inbox-auto-reply", updated: "2026-12-09", priority: 0.7, freq: "monthly", llms: { title: "AI replies to direct messages", description: "How Gituas answers Messenger, Instagram and WhatsApp messages in the buyer's language and hands hard cases to the owner." } },
  { path: "/compare/ai-replies-vs-keyword-bots", updated: "2026-12-09", priority: 0.6, freq: "monthly", llms: { title: "AI replies or keyword auto-reply bots", description: "A plain comparison for Facebook and Instagram comments and messages in Kurdish and Arabic, and when a keyword bot is enough." } },
];
