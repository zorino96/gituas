import type { MetadataRoute } from "next";
import { headers } from "next/headers";

import { NEWSROOM_ORIGIN, SHOP_ORIGIN } from "@/lib/hosts";

/** AI answer engines and search crawlers may read the public pages; the signed-in areas and plumbing are private. */
const PRIVATE = ["/app/", "/api/", "/m/", "/w/", "/connect/", "/dev/", "/studio-render/", "/newsroom/", "/login", "/signup", "/forgot", "/choose-language"];

/**
 * Named crawlers get their own group: a crawler that finds a group for its own name ignores the "*" group, so each group
 * repeats the same disallow list. Search and answer-engine bots (they fetch a page to answer a question or to list it) and
 * the training crawlers (they may use the text to train a model) are both allowed today; the owner can remove the
 * training ones (GPTBot, Google-Extended, Applebot-Extended, CCBot, ClaudeBot) to opt out of training without leaving search.
 */
export const AI_AND_SEARCH_BOTS = [
  // OpenAI: search, a person's request, training
  "OAI-SearchBot", "ChatGPT-User", "GPTBot",
  // Anthropic: search, a person's request, training
  "Claude-SearchBot", "Claude-User", "ClaudeBot",
  // Perplexity: search, a person's request
  "PerplexityBot", "Perplexity-User",
  // Search engines, and Google's and Apple's AI-training controls
  "Bingbot", "Googlebot", "Google-Extended", "Applebot", "Applebot-Extended",
  // Common Crawl
  "CCBot",
];

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = ((await headers()).get("host") ?? "").toLowerCase().split(":")[0];
  const news = host.endsWith("hawalnoos.com");
  if (news) {
    return { rules: [{ userAgent: "*", allow: ["/", "/newsroom/guide"], disallow: PRIVATE }], sitemap: `${NEWSROOM_ORIGIN}/sitemap.xml`, host: NEWSROOM_ORIGIN };
  }
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: PRIVATE }, ...AI_AND_SEARCH_BOTS.map((userAgent) => ({ userAgent, allow: "/", disallow: PRIVATE }))],
    sitemap: `${SHOP_ORIGIN}/sitemap.xml`,
  };
}
