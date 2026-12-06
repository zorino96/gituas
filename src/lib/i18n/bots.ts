// Search, link-preview and AI crawlers. They never choose a language, so the language gate (./gate.ts) lets them straight
// through and they read the page in the language the visitor rules would give them. Headless-browser reviewers cannot be
// told apart by their user agent: that is why the review addresses (/privacy, /terms, /data-deletion, /en /ku /ar) are
// exempt by path and never depend on this list.

const CRAWLERS = new RegExp(
  [
    "googlebot", "google-extended", "googleother", "google-inspectiontool", "storebot-google", "adsbot-google", "mediapartners-google", "apis-google", "feedfetcher",
    "bingbot", "bingpreview", "msnbot", "duckduckbot", "duckassistbot", "baiduspider", "yandex", "applebot", "slurp", "sogou", "seznambot", "petalbot", "naver", "yeti/",
    "facebookexternalhit", "facebookcatalog", "facebot", "meta-externalagent", "meta-externalfetcher", "meta-webindexer",
    "twitterbot", "linkedinbot", "slackbot", "slack-imgproxy", "discordbot", "whatsapp", "telegrambot", "skypeuripreview", "pinterestbot", "redditbot", "embedly", "vkshare",
    "tiktokspider", "bytespider", "bytedance",
    "gptbot", "oai-searchbot", "chatgpt-user", "claudebot", "claude-user", "claude-searchbot", "anthropic-ai", "perplexitybot", "perplexity-user", "cohere-ai", "ccbot", "amazonbot", "youbot", "mistralai-user",
    "lighthouse", "chrome-lighthouse", "headlesschrome", "playwright", "puppeteer", "pagespeed", "gtmetrix", "pingdom", "uptimerobot", "statuscake", "betterstack", "headlesschrome/.*lighthouse",
    "ahrefsbot", "semrushbot", "mj12bot", "dotbot", "screaming frog", "curl/", "wget/", "python-requests", "go-http-client",
  ].join("|"),
  "i",
);

/** True for a crawler or a script, and for a request that sends no user agent at all. */
export function isCrawler(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  if (!ua) return true;
  return CRAWLERS.test(ua) || /\b(bot|crawler|spider)\b/i.test(ua);
}
