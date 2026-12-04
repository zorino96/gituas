// Whether TikTok Ads (the Marketing API app "Gituas Ads") is set up on this deployment. Both values come from the app's page in
// business-api.tiktok.com. With either missing the "Connect TikTok Ads" option is not shown anywhere and the connect route refuses.
// Pure: no database, no network (the boost screen, a client component, imports the Ads Manager link from here).

type Env = Record<string, string | undefined>;

export function tiktokAdsConfigured(env: Env = process.env): boolean {
  return !!env.TIKTOK_ADS_APP_ID?.trim() && !!env.TIKTOK_ADS_SECRET?.trim();
}

/** Where the person pastes the brief: TikTok Ads Manager (the same account the advertiser connected). */
export const TIKTOK_ADS_MANAGER_URL = "https://ads.tiktok.com/i18n/dashboard";

/**
 * Ads Manager opened on one ad account. `aadvid` is the query Ads Manager itself puts in its links (VERIFY on the sandbox account; a
 * query it does not know only lands on the dashboard of the account last used, so the link is never worse than the plain one).
 */
export function adsManagerUrl(advertiserId?: string | null): string {
  return advertiserId && /^\d{3,30}$/.test(advertiserId) ? `${TIKTOK_ADS_MANAGER_URL}?aadvid=${advertiserId}` : TIKTOK_ADS_MANAGER_URL;
}

/** The workspace ids in TIKTOK_ADS_CREATE_TENANTS (comma separated): the ones that may create campaigns before it is on for everyone. */
export function tiktokAdsCreateTenants(env: Env = process.env): string[] {
  return (env.TIKTOK_ADS_CREATE_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Stage 2 gate: may this workspace create (paused) TikTok campaigns from Gituas? TIKTOK_ADS_CREATE=1 turns it on for everyone; else
 * only the listed workspaces. Without the Ads app configured, never. Every entry point checks it on the server.
 */
export function tiktokAdsCreateAllowed(tenantId: string, env: Env = process.env): boolean {
  if (!tiktokAdsConfigured(env)) return false;
  return env.TIKTOK_ADS_CREATE?.trim() === "1" || (!!tenantId && tiktokAdsCreateTenants(env).includes(tenantId));
}
