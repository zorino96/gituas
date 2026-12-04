// Whether TikTok Ads (the Marketing API app "Gituas Ads") is set up on this deployment. Both values come from the app's page in
// business-api.tiktok.com. With either missing the "Connect TikTok Ads" option is not shown anywhere and the connect route refuses.

export function tiktokAdsConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.TIKTOK_ADS_APP_ID?.trim() && !!env.TIKTOK_ADS_SECRET?.trim();
}

/** Where the person pastes the brief: TikTok Ads Manager (the same account the advertiser connected). */
export const TIKTOK_ADS_MANAGER_URL = "https://ads.tiktok.com/i18n/dashboard";
