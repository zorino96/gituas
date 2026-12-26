export type InAppPlatform = "android" | "ios" | "other";

export function platformOf(ua: string): InAppPlatform {
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

/** The page's query with the campaign tags added. A query that has a campaign tag of its own is kept as it is. */
export function withCampaign(search: string, campaign: string): string {
  if (!campaign || /[?&]utm_/.test(search)) return search;
  return search.length > 1 ? `${search}&${campaign}` : `?${campaign}`;
}

/** Android: an intent link that opens the same page in Chrome (falls back to the https page). */
export function chromeIntentUrl(loc: { host: string; pathname: string; search: string }): string {
  const path = `${loc.pathname}${loc.search}`;
  return `intent://${loc.host}${path}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(`https://${loc.host}${path}`)};end`;
}

/** iPhone/iPad (iOS 17+): the x-safari-https scheme opens the page in Safari. */
export function safariUrl(loc: { host: string; pathname: string; search: string }): string {
  return `x-safari-https://${loc.host}${loc.pathname}${loc.search}`;
}
