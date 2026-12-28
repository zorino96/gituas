// The website's registered pages (without guides, which come from the guide files). The sitemap and llms.txt read only this
// list, so a page appears there once it is registered and no address that would be a 404 is ever listed. Each `updated` is
// the date of the last real edit of that page's content (not the build date).

import { CONTENT_UPDATED } from "./content";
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
  { path: "", updated: CONTENT_UPDATED, priority: 1, freq: "weekly" },
  { path: "/pricing", updated: CONTENT_UPDATED, priority: 0.9, freq: "monthly" },
  { path: "/guides", updated: "2026-12-21", priority: 0.8, freq: "weekly" },
  { path: "/about", updated: "2026-12-21", priority: 0.5, freq: "monthly" },
  { path: "/connect-ai", updated: "2026-12-29", priority: 0.7, freq: "monthly", llms: { title: "Connect an AI app", description: "How to add the Gituas MCP server to Claude, ChatGPT, OpenCode or Claude Code, with the full tool list." } },
  { path: "/mcp", updated: CONTENT_UPDATED, priority: 0.8, freq: "monthly", llms: { title: "MCP server overview", description: "What the Gituas MCP server does for Facebook, Instagram, TikTok, YouTube, WhatsApp and Telegram, what it costs and how it stays under your control." } },
  { path: "/mcp/facebook", updated: "2026-12-29", priority: 0.7, freq: "monthly", llms: { title: "Facebook MCP server", description: "What an AI app can do on a Facebook Page through Gituas." } },
  { path: "/mcp/instagram", updated: "2026-12-29", priority: 0.7, freq: "monthly", llms: { title: "Instagram MCP server", description: "What an AI app can do on an Instagram professional account through Gituas." } },
  { path: "/mcp/whatsapp", updated: "2026-12-12", priority: 0.7, freq: "monthly", llms: { title: "WhatsApp MCP server", description: "What an AI app can do on a WhatsApp Business number through Gituas." } },
  { path: "/mcp/tiktok", updated: "2026-12-29", priority: 0.7, freq: "monthly", llms: { title: "TikTok MCP server", description: "What an AI app can do on a TikTok account through Gituas." } },
  { path: "/mcp/telegram", updated: CONTENT_UPDATED, priority: 0.7, freq: "monthly", llms: { title: "Telegram MCP server", description: "What an AI app can do on a Telegram bot through Gituas: chats, channel posts and scheduling, polls, the bot profile, links and order notices. The bot token is never given to the AI." } },
  { path: "/mcp/youtube", updated: "2026-12-29", priority: 0.7, freq: "monthly", llms: { title: "YouTube MCP server", description: "What an AI app can do on a YouTube channel through Gituas." } },
  { path: "/facts", updated: CONTENT_UPDATED, priority: 0.6, freq: "monthly", llms: { title: "Gituas facts", description: "The verified facts about Gituas in one place: plans and prices in US dollars, platforms, the MCP server and the rules it follows." } },
  { path: "/features/comment-auto-reply", updated: "2026-12-23", priority: 0.7, freq: "monthly", llms: { title: "Automatic replies to Facebook and Instagram comments", description: "How a price comment gets a public reply and a private price message in Kurdish or Arabic." } },
  { path: "/features/inbox-auto-reply", updated: "2026-12-23", priority: 0.7, freq: "monthly", llms: { title: "AI replies to direct messages", description: "How Gituas answers Messenger, Instagram, WhatsApp and Telegram messages in the buyer's language and hands hard cases to the owner." } },
  { path: "/features/kurdish-arabic-replies", updated: "2026-12-23", priority: 0.7, freq: "monthly", llms: { title: "Replies in Kurdish and Arabic", description: "How Gituas answers in Sorani, Badini, Arabic and English, and how it handles Kurdish in Latin letters." } },
  { path: "/features/schedule-posts", updated: "2026-12-29", priority: 0.7, freq: "monthly", llms: { title: "Schedule posts to Facebook, Instagram, YouTube and Telegram", description: "How to schedule Facebook and Instagram posts and Stories in Gituas, how Telegram channel posts are scheduled, and how TikTok and YouTube posts are handled." } },
  { path: "/compare/ai-replies-vs-keyword-bots", updated: "2026-12-23", priority: 0.6, freq: "monthly", llms: { title: "AI replies or keyword auto-reply bots", description: "A plain comparison for Facebook and Instagram comments and messages in Kurdish and Arabic, and when a keyword bot is enough." } },
  { path: "/compare/gituas-vs-manychat", updated: "2026-12-09", priority: 0.6, freq: "monthly", llms: { title: "Gituas vs ManyChat", description: "A neutral December 2026 comparison: what each does, the channels, how replies are set up, and where to see ManyChat's prices." } },
  { path: "/compare/gituas-vs-mangbot", updated: "2026-12-29", priority: 0.6, freq: "monthly", llms: { title: "Gituas vs MangBot", description: "A neutral December 2026 comparison: comment automation, languages, scheduling and prices, with MangBot's plans left to mangbot.com." } },
  { path: "/compare/gituas-vs-metricool-mcp", updated: "2026-12-29", priority: 0.6, freq: "monthly", llms: { title: "Metricool MCP and comment replies", description: "Metricool's MCP server does not handle comments (its help page, checked 29 December 2026). What its app does instead, what Gituas does from Claude, and both prices." } },
  { path: "/compare/gituas-vs-buffer-mcp", updated: "2026-12-29", priority: 0.6, freq: "monthly", llms: { title: "Gituas vs Buffer's MCP server", description: "Who can reply to comments from an AI app: what Buffer's MCP server lists, what its app and API do, what Buffer does better and what Gituas does, checked on 29 December 2026." } },
  { path: "/answers/messaging-windows", updated: "2026-12-09", priority: 0.6, freq: "monthly", llms: { title: "Messaging windows on Facebook, Instagram and WhatsApp", description: "When a business may message a buyer: the 24-hour window, one private reply per comment within 7 days, and what Gituas does." } },
  { path: "/answers/connect-accounts", updated: "2026-12-21", priority: 0.6, freq: "monthly", llms: { title: "Connect accounts to Gituas", description: "What each platform needs before it connects: a Facebook Page, an Instagram professional account, a WhatsApp Business number, a Telegram bot, TikTok and YouTube." } },
];
