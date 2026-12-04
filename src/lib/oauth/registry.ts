// ---------------------------------------------------------------------------
//  OAuth provider registry
// ---------------------------------------------------------------------------
//
//  Each entry describes how to talk OAuth (or manual API keys) to one platform.
//  The integrations admin page reads this to render the right form / connect
//  button. The /api/oauth/[provider]/start and /callback routes read this to
//  drive the actual flow.

import type { OAuthProvider } from "@/generated/prisma/client";

export type CredMode = "oauth2" | "oauth2_pkce" | "api_key";

export interface FieldSpec {
  key: string;
  label: string;
  type: "text" | "password" | "url";
  placeholder?: string;
  helper?: string;
}

export interface ProviderConfig {
  provider: OAuthProvider;
  label: string;
  mode: CredMode;
  scopes?: string[];
  authorizationUrl?: string;
  tokenUrl?: string;
  envClientIdKey?: string;
  envClientSecretKey?: string;
  /** Facebook Login for Business passes a `config_id` (a login configuration
   *  built in the App Dashboard that bundles the assets + permissions + token
   *  type) instead of / alongside a raw `scope` string. */
  configIdEnvKey?: string;
  manualFields?: FieldSpec[];
  blocked?: { reason: string; nextStep: string }; // platform-side verification blocks
  category: "ads" | "social" | "payments" | "infra";
  docs?: string;
}

export const PROVIDERS: ProviderConfig[] = [
  {
    provider: "X_TWITTER",
    label: "x (twitter)",
    mode: "oauth2_pkce",
    scopes: ["tweet.read", "tweet.write", "users.read", "offline.access"],
    authorizationUrl: "https://twitter.com/i/oauth2/authorize",
    tokenUrl: "https://api.twitter.com/2/oauth2/token",
    envClientIdKey: "X_CLIENT_ID",
    envClientSecretKey: "X_CLIENT_SECRET",
    category: "social",
    docs: "https://developer.x.com/en/docs/authentication/oauth-2-0",
  },
  {
    provider: "LINKEDIN",
    label: "linkedin",
    mode: "oauth2",
    scopes: ["openid", "profile", "email", "w_member_social"],
    authorizationUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    envClientIdKey: "LINKEDIN_CLIENT_ID",
    envClientSecretKey: "LINKEDIN_CLIENT_SECRET",
    category: "social",
    docs: "https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow",
  },
  {
    provider: "REDDIT",
    label: "reddit",
    mode: "oauth2",
    scopes: ["identity", "submit", "edit", "read", "history"],
    authorizationUrl: "https://www.reddit.com/api/v1/authorize",
    tokenUrl: "https://www.reddit.com/api/v1/access_token",
    envClientIdKey: "REDDIT_CLIENT_ID",
    envClientSecretKey: "REDDIT_CLIENT_SECRET",
    category: "social",
    docs: "https://github.com/reddit-archive/reddit/wiki/OAuth2",
  },
  {
    provider: "META_INSTAGRAM",
    label: "instagram",
    mode: "oauth2",
    // Instagram API with Instagram Login (business login) — no Facebook Page needed.
    // Three hosts: www.instagram.com (authorize) → api.instagram.com (code exchange)
    // → graph.instagram.com (long-lived token + all publish/engage/insight calls).
    // As of the 24 Mar 2025 launch this one product covers the full organic
    // surface: publish + comments/@mentions + DMs + user/media insights. Each
    // scope still needs Advanced Access via App Review to act on customer
    // accounts (see META-SUBMISSION.md, Phase 1). See flow.ts.
    scopes: [
      "instagram_business_basic",
      "instagram_business_content_publish",
      "instagram_business_manage_comments",
      "instagram_business_manage_insights",
      "instagram_business_manage_messages",
    ],
    authorizationUrl: "https://www.instagram.com/oauth/authorize",
    tokenUrl: "https://api.instagram.com/oauth/access_token",
    envClientIdKey: "INSTAGRAM_APP_ID",
    envClientSecretKey: "INSTAGRAM_APP_SECRET",
    category: "social",
    docs: "https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/",
  },
  {
    provider: "META_FACEBOOK",
    label: "facebook pages",
    mode: "oauth2",
    // Facebook Login for Business. The connect flow (flow.ts) exchanges the code
    // for a long-lived user token, then mints a non-expiring PAGE access token
    // via /me/accounts and stores that (keyed by page id). Ads use the same
    // provider with a System-User token (keyed by act_<adAccountId>).
    // Each scope needs Advanced Access via App Review — see META-SUBMISSION.md
    // Phase 2A (pages) / 2B (ads).
    scopes: [
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
      "pages_manage_engagement",
      "pages_manage_metadata",
      "pages_messaging",
      // read_insights is left out here on purpose: it has not passed App Review, and requesting it shows every
      // non-admin "Feature unavailable". Review and allowlisted workspaces connect through a second login
      // config that adds it (src/lib/oauth/facebook-config.ts); followers come from the Page node.
    ],
    authorizationUrl: "https://www.facebook.com/v25.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    envClientIdKey: "FACEBOOK_APP_ID",
    envClientSecretKey: "FACEBOOK_APP_SECRET",
    configIdEnvKey: "FACEBOOK_LOGIN_CONFIG_ID",
    category: "social",
    docs: "https://developers.facebook.com/docs/facebook-login/facebook-login-for-business",
  },
  {
    provider: "TIKTOK",
    label: "tiktok",
    mode: "oauth2_pkce", // TikTok requires PKCE for web apps
    // Only the scopes the product actually exercises. video.upload — sending a
    // video to TikTok as a draft via post/publish/inbox/video/init — has never
    // been built, and TikTok's audit guidelines require every requested scope
    // to be demonstrated in the demo video or removed before review. Asking
    // for it while the app only Direct Posts is what a reviewer sees as an
    // over-broad request. Add it back the same day the draft path ships.
    scopes: ["user.info.basic", "video.publish"],
    authorizationUrl: "https://www.tiktok.com/v2/auth/authorize/",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    // TikTok calls it client_key, not client_id. TIKTOK_SANDBOX=1 (set only while recording a review
    // video) sends new connections through the sandbox app, whose redirect is already gituas.com; token
    // refresh for existing accounts keeps the production key (src/lib/publishers/tiktok.ts).
    envClientIdKey: process.env.TIKTOK_SANDBOX === "1" ? "TIKTOK_SANDBOX_CLIENT_KEY" : "TIKTOK_CLIENT_KEY",
    envClientSecretKey: process.env.TIKTOK_SANDBOX === "1" ? "TIKTOK_SANDBOX_CLIENT_SECRET" : "TIKTOK_CLIENT_SECRET",
    category: "social",
    docs: "https://developers.tiktok.com/doc/content-posting-api-get-started/",
  },
  {
    provider: "TIKTOK_ADS",
    label: "tiktok ads",
    mode: "oauth2",
    // The Marketing API is a different portal, app and OAuth dialect from the organic TIKTOK entry above, so it is its own provider:
    //   - the identifier param is `app_id`, not client_key
    //   - the authorize URL takes ONLY app_id + state + redirect_uri; response_type or scope is rejected
    //   - the callback carries `auth_code`, not `code`
    //   - the token exchange is a JSON POST, the reply is wrapped in `data`, and a failure is still HTTP 200 (`code: 0` is success)
    //   - the access token never expires, so there is no refresh
    // These scopes are for display only: the real grant is whatever the app was approved for in the portal.
    scopes: ["ad_account_management", "ads_management", "reporting", "creative_management", "ad_comments"],
    authorizationUrl: "https://business-api.tiktok.com/portal/auth",
    tokenUrl: "https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/",
    envClientIdKey: "TIKTOK_ADS_APP_ID",
    envClientSecretKey: "TIKTOK_ADS_SECRET",
    category: "ads",
    docs: "https://business-api.tiktok.com/portal/docs?id=1738373141733378",
  },
  {
    provider: "YOUTUBE",
    label: "youtube",
    mode: "oauth2",
    // Google OAuth. buildAuthorizeUrl adds access_type=offline + prompt=consent
    // (YouTube branch) so the exchange returns a refresh_token — YouTube access
    // tokens live only 1h, so the publisher (publishers/youtube.ts) refreshes.
    // youtube.upload (videos.insert) + youtube.readonly (channel lookup) are both
    // "sensitive" scopes, verified by Google per project. The client is the same
    // "Gituas web" client as Google sign-in (project gituas-sign-in), so one
    // project carries the branding and the verification for both.
    scopes: [
      "https://www.googleapis.com/auth/youtube.upload",
      "https://www.googleapis.com/auth/youtube.readonly",
    ],
    authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    envClientIdKey: "AUTH_GOOGLE_ID",
    envClientSecretKey: "AUTH_GOOGLE_SECRET",
    category: "social",
    docs: "https://developers.google.com/youtube/v3/guides/uploading_a_video",
  },
  {
    provider: "GOOGLE_ADS",
    label: "google ads",
    mode: "api_key",
    manualFields: [
      { key: "developerToken", label: "developer token", type: "password" },
      { key: "customerId", label: "customer id", type: "text", placeholder: "123-456-7890" },
      { key: "refreshToken", label: "refresh token", type: "password" },
    ],
    category: "ads",
    docs: "https://developers.google.com/google-ads/api/docs/oauth/overview",
  },
  {
    provider: "STRIPE",
    label: "stripe",
    mode: "api_key",
    manualFields: [
      { key: "secretKey", label: "secret key", type: "password", placeholder: "sk_live_..." },
      { key: "publishableKey", label: "publishable key", type: "text", placeholder: "pk_live_..." },
      { key: "webhookSecret", label: "webhook secret", type: "password", placeholder: "whsec_..." },
    ],
    category: "payments",
    docs: "https://stripe.com/docs/keys",
  },
  {
    provider: "VERCEL",
    label: "vercel",
    mode: "api_key",
    manualFields: [
      { key: "token", label: "personal access token", type: "password", placeholder: "vercel_..." },
      { key: "teamId", label: "team id (optional)", type: "text" },
    ],
    category: "infra",
    docs: "https://vercel.com/docs/rest-api",
  },
  {
    provider: "CLOUDFLARE",
    label: "cloudflare",
    mode: "api_key",
    manualFields: [
      { key: "apiToken", label: "api token", type: "password" },
      { key: "accountId", label: "account id", type: "text" },
    ],
    category: "infra",
    docs: "https://developers.cloudflare.com/api/",
  },
];

export function findProvider(p: OAuthProvider): ProviderConfig | undefined {
  return PROVIDERS.find((x) => x.provider === p);
}

export function isProviderEnvConfigured(cfg: ProviderConfig): boolean {
  if (cfg.mode === "api_key") return true; // always show manual form
  if (!cfg.envClientIdKey || !cfg.envClientSecretKey) return false;
  return !!process.env[cfg.envClientIdKey] && !!process.env[cfg.envClientSecretKey];
}
