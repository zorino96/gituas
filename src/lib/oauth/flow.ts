import { randomBytes, createHash } from "node:crypto";

import { db } from "@/lib/db";
import { accountRoom, accountUsage, AccountLimitError } from "@/lib/oauth/account-limit";
import { noteNotSubscribed } from "@/lib/oauth/gaps";
import { ConnectRefusedError } from "@/lib/oauth/callback-error";
import { mcpFlowNext } from "@/lib/i18n/mcp-default";
import { vaultDecrypt, vaultEncrypt } from "@/lib/vault";
import { can } from "@/lib/workspace/roles";
import { findProvider, type ProviderConfig } from "@/lib/oauth/registry";
import { activeTikTokApp, withTikTokAppMarker } from "@/lib/oauth/tiktok-app";
import { redirectUriFor } from "@/lib/oauth/redirect-uri";
import { facebookLoginChoice, insightsConfigPossible } from "@/lib/oauth/facebook-config";
import { connectStore } from "@/lib/shop/store";
import type { TrialClaimant } from "@/lib/billing/free-trial";
import type { OAuthProvider } from "@/generated/prisma/client";

/** TikTok for Business let the person in, but there is no ad account: nothing is saved, and the callback sends them back with its own words. */
export class NoAdAccountError extends Error {
  constructor() {
    super("no_ad_account");
  }
}

/** YouTube needs both permissions (upload, and reading which channel it is) and a channel; anything less never works. */
function refuseUnusableYouTube(token: TokenResult, account: { id: string; noChannel?: boolean }): void {
  const granted = token.scope?.split(/[\s,]+/);
  if (granted && !["youtube.upload", "youtube.readonly"].every((s) => granted.includes(`https://www.googleapis.com/auth/${s}`))) {
    throw new ConnectRefusedError("youtube_permission");
  }
  if (account.id === "unknown") throw new ConnectRefusedError(account.noChannel ? "youtube_no_channel" : "youtube_failed");
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export async function buildAuthorizeUrl(provider: OAuthProvider, tenantId: string, redirectTo?: string, userId?: string, opts: { reask?: boolean; switchAccount?: boolean } = {}): Promise<string> {
  const cfg = findProvider(provider);
  if (!cfg) throw new Error("Unknown provider");
  if (!cfg.authorizationUrl) throw new Error("Provider has no authorization URL");

  const state = base64url(randomBytes(24));
  const codeVerifier = base64url(randomBytes(32));
  const codeChallenge = cfg.mode === "oauth2_pkce"
    ? base64url(createHash("sha256").update(codeVerifier).digest())
    : null;

  // The state lives 30 minutes; the callback validates it. A forgotten password or a code sent by e-mail takes longer than 10, and two
  // people came back too late on 30 and 31 December 2026.
  await db.oAuthState.create({
    data: {
      state,
      codeVerifier,
      tenantId,
      userId: userId ?? null,
      provider,
      redirectTo,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    },
  });

  const clientId = process.env[cfg.envClientIdKey ?? ""];
  if (!clientId) throw new Error(`${cfg.envClientIdKey} not set`);

  // TikTok's Marketing API portal accepts only these three params. Adding response_type or scope makes it reject the
  // request, and the granted scopes are fixed by what the app was approved for: they are not chosen per connect.
  if (provider === "TIKTOK_ADS") {
    return `${cfg.authorizationUrl}?${new URLSearchParams({ app_id: clientId, state, redirect_uri: redirectUriFor(provider) }).toString()}`;
  }

  // TikTok deviates from the OAuth norm: the identifier param is `client_key`.
  // TikTok and Instagram both want comma-separated scopes.
  const isTikTok = provider === "TIKTOK";
  const commaScopes = isTikTok || provider === "META_INSTAGRAM" || provider === "META_FACEBOOK";
  // Facebook Login for Business drives permissions from the login config; the
  // scope param is kept as a fallback for classic Login.
  let configId = cfg.configIdEnvKey ? process.env[cfg.configIdEnvKey] : undefined;
  let scopes = cfg.scopes;
  if (provider === "META_FACEBOOK") {
    // Review and allowlisted workspaces connect through a login config that also asks for read_insights (or for that and
    // business_management); everybody else keeps today's one (so nobody sees "Feature unavailable").
    const facts = insightsConfigPossible(tenantId)
      ? await db.tenant.findUnique({ where: { id: tenantId }, select: { unlimited: true } }).catch(() => null)
      : null;
    const pick = facebookLoginChoice({ tenantId, unlimited: !!facts?.unlimited });
    configId = pick.configId;
    if (pick.extraScopes.length) scopes = [...(cfg.scopes ?? []), ...pick.extraScopes];
  }
  // Instagram's force_reauth asks for the password even of somebody already signed in to Instagram in this browser, which is where first
  // connects stopped. It is needed only to pick another account, or where this workspace already has one (Instagram would silently hand
  // the same account back). A count that cannot be read asks, as before.
  const askInstagramSignIn =
    provider === "META_INSTAGRAM" &&
    (opts.switchAccount || (await db.oAuthCredential.count({ where: { tenantId, provider } }).then((n) => n > 0, () => true)));
  const params = new URLSearchParams({
    [isTikTok ? "client_key" : "client_id"]: clientId,
    redirect_uri: redirectUriFor(provider),
    response_type: "code",
    state,
    ...(scopes ? { scope: scopes.join(commaScopes ? "," : " ") } : {}),
    ...(configId ? { config_id: configId } : {}),
    // "Choose more pages": ask Facebook to show its permission and Page selection again instead of "Continue as".
    // Always: Facebook otherwise reuses the earlier Page choice silently, and a person who ticked no Page (or whose Page was not re-ticked) comes back with an empty list (8 of 12 connects on 2026-12-11).
    ...(provider === "META_FACEBOOK" ? { auth_type: "rerequest" } : {}),
    ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: "S256" } : {}),
    ...(provider === "REDDIT" ? { duration: "permanent" } : {}),
    // Google only returns a refresh_token with offline access + a forced consent.
    ...(provider === "YOUTUBE" ? { access_type: "offline", prompt: "consent" } : {}),
    // Once a creator has authorised us, TikTok silently re-issues the code and
    // skips the consent screen — so a reconnect gives no chance to see, or
    // withdraw from, the scopes being granted. This forces the screen every
    // time. (TikTok for Business sets the same flag on its own authorize URL.)
    ...(isTikTok ? { disable_auto_auth: "1" } : {}),
    // Instagram Business Login skips its consent screen for an account that has
    // authorised us before, so a reconnect or a second account signs in again.
    ...(askInstagramSignIn ? { force_reauth: "true" } : {}),
  });

  // Facebook's own switch (its apple-app-site-association file) that tells an iPhone not to hand the page to the Facebook app: several
  // steps after the sign-in (/login/…, the two-step code) would open there, and the app never comes back to us.
  // Instagram's file has the same switch under another name. Without it an iPhone opens this address in the Instagram app, which shows
  // nothing of the sign-in and does not come back: 16 of 26 shops that began on an iPhone never got connected (15 to 31 December 2026).
  const stayInBrowser = provider === "META_FACEBOOK" ? "#no_universal_links" : provider === "META_INSTAGRAM" ? "#weblink" : "";
  return `${cfg.authorizationUrl}?${params.toString()}${stayInBrowser}`;
}

export interface TokenResult {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  /** Some providers (Instagram) return the account id with the token. */
  providerUserId?: string;
  /** Facebook, when the person runs several Pages: nothing is connected until they pick one. */
  pageChoice?: { userToken: string; pages: ChoicePage[] };
  /** Facebook: the app-scoped id of the person who signed in (Graph /me), for the one-trial-per-person rule. */
  metaUserId?: string;
}

/** A Page to pick from. `business` is the business portfolio it was found in, when Facebook let us read the portfolios. */
type ChoicePage = { id: string; name: string; business?: string };
type FacebookPage = ChoicePage & { access_token: string };

/** A portfolio's name is somebody else's text: one line, no control or direction characters, at most 60 characters. */
function portfolioName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const line = name.replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ").replace(/\s+/g, " ").trim();
  return Array.from(line).slice(0, 60).join("").trim() || undefined;
}

type GranularScope = { scope?: unknown; target_ids?: unknown };

/** What each permission of a user token covers (Graph debug_token). Null when Facebook does not answer. */
async function granularScopes(userToken: string, appToken: string, fetcher: typeof fetch = fetch): Promise<GranularScope[] | null> {
  try {
    const res = await fetcher(
      `https://graph.facebook.com/v25.0/debug_token?input_token=${encodeURIComponent(userToken)}&access_token=${encodeURIComponent(appToken)}`,
      { signal: AbortSignal.timeout(5_000) },
    );
    const list = ((await res.json()) as { data?: { granular_scopes?: unknown } }).data?.granular_scopes;
    return res.ok && Array.isArray(list) ? (list as GranularScope[]) : null;
  } catch {
    return null;
  }
}

/**
 * Why a sign-in gave no Page, for the server log: which permissions were granted and how many Pages each one covers ("all" when Facebook
 * names none). Names and counts only: never an id, a name or a token.
 */
const whyNoPages = (scopes: GranularScope[] | null): string =>
  scopes === null
    ? "unknown"
    : scopes.map((g) => `${String(g.scope).slice(0, 40)}=${Array.isArray(g.target_ids) ? g.target_ids.length : "all"}`).join(" ") || "no permission granted";

/**
 * The Pages the person ticked in Facebook's window, read one by one with their own token. /me/accounts leaves out a Page that is held in a
 * business portfolio while business_management is not granted, but the token still names it and the Page itself answers. Only Pages named
 * for pages_show_list; one that does not answer with a Page token is skipped.
 */
export async function fetchTickedPages(userToken: string, scopes: GranularScope[] | null, fetcher: typeof fetch = fetch): Promise<FacebookPage[]> {
  const ids = scopes?.find((g) => g.scope === "pages_show_list")?.target_ids;
  if (!Array.isArray(ids)) return [];
  const wanted = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id)).slice(0, 25);
  const got = await Promise.all(
    wanted.map(async (id): Promise<FacebookPage | null> => {
      try {
        const r = await fetcher(`https://graph.facebook.com/v25.0/${id}?fields=id,name,access_token&access_token=${encodeURIComponent(userToken)}`, { signal: AbortSignal.timeout(10_000) });
        const p = (await r.json().catch(() => null)) as { id?: unknown; name?: unknown; access_token?: unknown } | null;
        return r.ok && p?.id === id && typeof p.access_token === "string" ? { id, name: typeof p.name === "string" && p.name ? p.name : id, access_token: p.access_token } : null;
      } catch {
        return null;
      }
    }),
  );
  return got.filter((p): p is FacebookPage => p !== null);
}

/** The person's Pages that came back with a usable Page token (up to 100). */
async function fetchFacebookPages(userToken: string): Promise<{ pages: FacebookPage[]; raw: unknown; scopes: GranularScope[] | null }> {
  const res = await fetch(
    `https://graph.facebook.com/v25.0/me/accounts?fields=id,name,access_token&limit=100&access_token=${encodeURIComponent(userToken)}`,
  );
  const raw: unknown = await res.json().catch(() => null);
  const data = (raw as { data?: unknown } | null)?.data;
  const pages: FacebookPage[] = Array.isArray(data)
    ? data.flatMap((p: { id?: unknown; name?: unknown; access_token?: unknown }) =>
        typeof p?.id === "string" && typeof p.access_token === "string"
          ? [{ id: p.id, name: typeof p.name === "string" && p.name ? p.name : p.id, access_token: p.access_token }]
          : [],
      )
    : [];
  // Pages a person reaches only through a business portfolio are left out of /me/accounts. With business_management
  // granted they come from the portfolio's own Page lists; without it these calls fail and nothing changes. A Page that is
  // in both lists is named after its portfolio too: Facebook may list it here once the permission is granted.
  const seen = new Set(pages.map((p) => p.id));
  for (const p of await fetchBusinessPages(userToken)) {
    const known = pages.find((x) => x.id === p.id);
    if (known) known.business ??= p.business;
    else (seen.add(p.id), pages.push(p));
  }
  const scopes = await granularScopes(userToken, `${process.env.FACEBOOK_APP_ID ?? ""}|${process.env.FACEBOOK_APP_SECRET ?? ""}`);
  let found = 0;
  for (const p of await fetchTickedPages(userToken, scopes)) if (!seen.has(p.id)) (seen.add(p.id), pages.push(p), found++);
  if (found) console.log(`[oauth:meta_facebook] ${found} ticked Page(s) read by id (left out of /me/accounts)`);
  return { pages, raw, scopes };
}

/** The Pages of the person's business portfolios (owned and client), with Page tokens. Empty on any failure. */
export async function fetchBusinessPages(userToken: string, fetcher: typeof fetch = fetch): Promise<FacebookPage[]> {
  const t = encodeURIComponent(userToken);
  const get = async (url: string): Promise<unknown[]> => {
    try {
      const r = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
      const j = (await r.json().catch(() => null)) as { data?: unknown } | null;
      return r.ok && Array.isArray(j?.data) ? j!.data : [];
    } catch {
      return [];
    }
  };
  const businesses = (await get(`https://graph.facebook.com/v25.0/me/businesses?fields=id,name&limit=25&access_token=${t}`)) as { id?: unknown; name?: unknown }[];
  const lists = await Promise.all(
    businesses
      .filter((b) => typeof b?.id === "string")
      .slice(0, 10)
      .flatMap((b) => {
        const business = portfolioName(b.name);
        return ["owned_pages", "client_pages"].map(async (edge) =>
          (await get(`https://graph.facebook.com/v25.0/${b.id as string}/${edge}?fields=id,name,access_token&limit=100&access_token=${t}`)).map((p) => ({ p, business })),
        );
      }),
  );
  return lists.flat().flatMap(({ p, business }) => {
    const x = p as { id?: unknown; name?: unknown; access_token?: unknown };
    return typeof x?.id === "string" && typeof x.access_token === "string"
      ? [{ id: x.id, name: typeof x.name === "string" && x.name ? x.name : x.id, access_token: x.access_token, ...(business ? { business } : {}) }]
      : [];
  });
}

/**
 * The app-scoped Facebook user id of the person behind a user token (GET /me?fields=id needs no permission). Null on any
 * failure: the connect goes on, and the Free trial decision then rests on the Gituas user id alone.
 */
export async function fetchMetaUserId(userToken: string): Promise<string | null> {
  try {
    const res = await fetch(`https://graph.facebook.com/v25.0/me?fields=id&access_token=${encodeURIComponent(userToken)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    const j = (await res.json().catch(() => null)) as { id?: unknown } | null;
    return res.ok && typeof j?.id === "string" && /^\d+$/.test(j.id) ? j.id : null;
  } catch {
    return null;
  }
}

/**
 * What the person really granted on the Facebook consent screen (GET /me/permissions), as the scope list we store.
 * The scopes on the connect URL are only what we asked for: with Login for Business the dashboard configuration decides.
 * Null when Facebook does not answer; the caller then keeps the scopes of the registry, as before.
 */
export async function fetchGrantedPermissions(userToken: string): Promise<string[] | null> {
  try {
    const res = await fetch(`https://graph.facebook.com/v25.0/me/permissions?access_token=${encodeURIComponent(userToken)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    const j: unknown = await res.json().catch(() => null);
    const data = (j as { data?: unknown } | null)?.data;
    if (!res.ok || !Array.isArray(data)) return null;
    const granted = data.flatMap((p: { permission?: unknown; status?: unknown }) =>
      typeof p?.permission === "string" && p.status === "granted" ? [p.permission] : [],
    );
    return granted.length ? granted : null;
  } catch {
    return null;
  }
}

/**
 * Marketing API: a JSON POST (not a form body) whose reply is wrapped in `data`. A failure still returns HTTP 200, so `code: 0`
 * is the only success signal: checking `res.ok` alone would store an empty token. No expires_in and no refresh_token: the token
 * is permanent until the advertiser revokes it. The error text carries the code and a cut message, never the token or the secret.
 */
export async function exchangeTikTokAdsCode(tokenUrl: string, appId: string, secret: string, authCode: string): Promise<TokenResult> {
  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ app_id: appId, secret, auth_code: authCode }),
  });
  const j = (await res.json().catch(() => null)) as { code?: unknown; message?: unknown; data?: { access_token?: unknown; advertiser_ids?: unknown } } | null;
  const token = j?.data?.access_token;
  if (!res.ok || j?.code !== 0 || typeof token !== "string" || !token) {
    throw new Error(`TikTok Ads token exchange failed (http ${res.status}, code ${String(j?.code)}): ${String(j?.message ?? "").slice(0, 200)}`);
  }
  const ids = j?.data?.advertiser_ids;
  return { access_token: token, providerUserId: Array.isArray(ids) && ids.length ? String(ids[0]) : undefined };
}

async function exchangeCode(cfg: ProviderConfig, code: string, codeVerifier: string): Promise<TokenResult> {
  if (!cfg.tokenUrl) throw new Error("Provider has no token URL");
  const clientId = process.env[cfg.envClientIdKey ?? ""];
  const clientSecret = process.env[cfg.envClientSecretKey ?? ""];
  if (!clientId) throw new Error(`${cfg.envClientIdKey} not set`);
  if (!clientSecret) throw new Error(`${cfg.envClientSecretKey} not set`);

  if (cfg.provider === "META_INSTAGRAM") {
    // Instagram business login: code → 1-hour token on api.instagram.com
    // (response wrapped in a data[] array), then immediately exchange it for
    // the 60-day long-lived token on graph.instagram.com. No refresh_token —
    // the access token itself is refreshed later (see publishers/instagram.ts).
    const shortRes = await fetch(cfg.tokenUrl!, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUriFor(cfg.provider),
        code,
      }).toString(),
    });
    const shortJson = await shortRes.json().catch(() => null);
    const short = Array.isArray(shortJson?.data) ? shortJson.data[0] : shortJson;
    if (!shortRes.ok || !short?.access_token) {
      throw new Error(`Instagram token exchange failed (${shortRes.status}): ${JSON.stringify(shortJson).slice(0, 200)}`);
    }

    const longRes = await fetch(
      `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(clientSecret)}&access_token=${encodeURIComponent(short.access_token)}`,
    );
    const long = await longRes.json().catch(() => null);
    if (!longRes.ok || !long?.access_token) {
      throw new Error(`Instagram long-lived exchange failed (${longRes.status}): ${JSON.stringify(long).slice(0, 200)}`);
    }

    return {
      access_token: long.access_token,
      expires_in: long.expires_in,
      scope: typeof short.permissions === "string" ? short.permissions : undefined,
      providerUserId: short.user_id != null ? String(short.user_id) : undefined,
    };
  }

  if (cfg.provider === "META_FACEBOOK") {
    // Facebook Login for Business: code → short-lived user token, then exchange
    // for a long-lived (~60d) user token, then mint the PAGE access token via
    // /me/accounts. A page token derived from a long-lived user token does NOT
    // expire, so no lazy-refresh is needed. We store the *page* token — a user
    // token 400s on /{page-id}/feed.
    const shortRes = await fetch(
      `${cfg.tokenUrl}?` +
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUriFor(cfg.provider),
          code,
        }).toString(),
    );
    const short = await shortRes.json().catch(() => null);
    if (!shortRes.ok || !short?.access_token) {
      throw new Error(`Facebook token exchange failed (${shortRes.status}): ${JSON.stringify(short).slice(0, 200)}`);
    }

    const longRes = await fetch(
      "https://graph.facebook.com/v25.0/oauth/access_token?" +
        new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: clientId,
          client_secret: clientSecret,
          fb_exchange_token: short.access_token,
        }).toString(),
    );
    const long = await longRes.json().catch(() => null);
    const userToken = long?.access_token ?? short.access_token;

    const { pages, raw, scopes } = await fetchFacebookPages(userToken);
    if (pages.length === 0) {
      console.error("[oauth:meta_facebook] no pages:", whyNoPages(scopes));
      throw new Error(
        `Facebook: no page token returned — grant pages_show_list and ensure the user has a Page role. (${JSON.stringify(raw).slice(0, 160)})`,
      );
    }
    // The stored scopes say what was granted (read_insights is only there when the person was shown it).
    const granted = (await fetchGrantedPermissions(userToken))?.join(",") ?? cfg.scopes?.join(",");
    // Someone who runs several Pages chooses one on our side; with one Page
    // there is nothing to ask. (Never pick for them — the first Page is just
    // whichever Facebook lists first.)
    if (pages.length > 1) {
      return {
        access_token: "",
        scope: granted,
        pageChoice: { userToken, pages: pages.map(({ id, name, business }) => ({ id, name, ...(business ? { business } : {}) })) },
      };
    }

    return {
      access_token: pages[0].access_token,
      // Page tokens (from a long-lived user token) are non-expiring.
      scope: granted,
      providerUserId: pages[0].id,
      metaUserId: (await fetchMetaUserId(userToken)) ?? undefined,
    };
  }

  if (cfg.provider === "TIKTOK_ADS") return exchangeTikTokAdsCode(cfg.tokenUrl, clientId, clientSecret, code);

  const isTikTok = cfg.provider === "TIKTOK";
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUriFor(cfg.provider),
    [isTikTok ? "client_key" : "client_id"]: clientId,
    ...(cfg.mode === "oauth2_pkce" ? { code_verifier: codeVerifier } : {}),
  });

  // Reddit uses HTTP Basic auth; most others accept body params; we send both.
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  if (cfg.provider === "REDDIT") {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
    headers["User-Agent"] = process.env.REDDIT_USER_AGENT ?? "gituas/0.9.4";
  } else {
    params.set("client_secret", clientSecret);
  }

  const res = await fetch(cfg.tokenUrl, {
    method: "POST",
    headers,
    body: params.toString(),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token exchange failed (${res.status}): ${text.slice(0, 200)}`);
  }
  return (await res.json()) as TokenResult;
}

async function fetchProviderAccount(cfg: ProviderConfig, accessToken: string): Promise<{ id: string; name: string; avatarUrl?: string; noChannel?: boolean }> {
  // Minimal user lookups per provider so we can show a useful "providerAccountName"
  const ua = process.env.REDDIT_USER_AGENT ?? "gituas/0.9.4";
  const auth = `Bearer ${accessToken}`;
  try {
    if (cfg.provider === "META_INSTAGRAM") {
      const r = await fetch(
        "https://graph.instagram.com/v25.0/me?fields=user_id,username,profile_picture_url",
        { headers: { Authorization: auth } },
      );
      const j = await r.json();
      return {
        id: j?.user_id != null ? String(j.user_id) : "unknown",
        name: j?.username ? `@${j.username}` : "instagram",
        avatarUrl: j?.profile_picture_url ?? undefined,
      };
    }
    if (cfg.provider === "META_FACEBOOK") {
      // `accessToken` here is the Page token, so /me resolves to the Page itself.
      const r = await fetch(
        `https://graph.facebook.com/v25.0/me?fields=id,name,picture.type(large){url}&access_token=${encodeURIComponent(accessToken)}`,
      );
      const j = await r.json();
      return {
        id: j?.id != null ? String(j.id) : "unknown",
        name: j?.name ?? "facebook page",
        avatarUrl: j?.picture?.data?.url ?? undefined,
      };
    }
    if (cfg.provider === "TIKTOK") {
      // TikTok requires showing the creator's username + avatar before posting,
      // so we capture both here at connect time.
      const r = await fetch(
        "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url",
        { headers: { Authorization: auth } },
      );
      const j = await r.json();
      const u = j?.data?.user;
      return {
        id: u?.open_id ?? "unknown",
        name: u?.display_name ? `@${u.display_name}` : "tiktok",
        avatarUrl: u?.avatar_url ?? undefined,
      };
    }
    if (cfg.provider === "X_TWITTER") {
      const r = await fetch("https://api.twitter.com/2/users/me", { headers: { Authorization: auth } });
      const j = await r.json();
      return { id: j?.data?.id ?? "unknown", name: `@${j?.data?.username ?? "x"}` };
    }
    if (cfg.provider === "LINKEDIN") {
      const r = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: auth } });
      const j = await r.json();
      return { id: j?.sub ?? "unknown", name: j?.name ?? "linkedin" };
    }
    if (cfg.provider === "REDDIT") {
      const r = await fetch("https://oauth.reddit.com/api/v1/me", { headers: { Authorization: auth, "User-Agent": ua } });
      const j = await r.json();
      return { id: j?.id ?? "unknown", name: `u/${j?.name ?? "reddit"}` };
    }
    if (cfg.provider === "YOUTUBE") {
      const r = await fetch(
        "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
        { headers: { Authorization: auth } },
      );
      const j = await r.json();
      const ch = j?.items?.[0];
      return {
        id: ch?.id ?? "unknown",
        name: ch?.snippet?.title ?? "youtube",
        avatarUrl: ch?.snippet?.thumbnails?.default?.url ?? undefined,
        // An answered request with no channel is another thing than a request that failed.
        noChannel: !ch && r.ok,
      };
    }
  } catch {
    /* fall through */
  }
  return { id: "unknown", name: cfg.label };
}

/**
 * The ad account a TikTok Ads connect is saved under: the first one advertiser/get lists. The Marketing API authenticates with an
 * `Access-Token` header, not a Bearer, and this call also wants app_id and secret in the query string. A successful answer that lists none
 * ends the connect (NoAdAccountError). A call that fails says nothing about that: the first id of the token exchange stands in, and without
 * one the connect fails. The error carries the status and code only, never TikTok's words.
 */
async function fetchTikTokAdsAccount(accessToken: string, exchangedId?: string): Promise<{ id: string; name: string; others?: number }> {
  const res = await fetch(
    "https://business-api.tiktok.com/open_api/v1.3/oauth2/advertiser/get/?" +
      new URLSearchParams({ app_id: process.env.TIKTOK_ADS_APP_ID ?? "", secret: process.env.TIKTOK_ADS_SECRET ?? "" }).toString(),
    { headers: { "Access-Token": accessToken } },
  ).catch(() => null);
  const j = (res ? await res.json().catch(() => null) : null) as { code?: unknown; data?: { list?: { advertiser_id?: unknown; advertiser_name?: string }[] } } | null;
  if (res?.ok && j?.code === 0) {
    const first = j.data?.list?.[0];
    if (first?.advertiser_id == null) throw new NoAdAccountError();
    const others = (j.data?.list?.length ?? 1) - 1;
    return { id: String(first.advertiser_id), name: first.advertiser_name ?? "tiktok ads", ...(others > 0 ? { others } : {}) };
  }
  if (exchangedId) return { id: exchangedId, name: "tiktok ads" };
  throw new Error(`TikTok Ads advertiser lookup failed (http ${res?.status ?? "none"}, code ${String(j?.code).slice(0, 10)})`);
}

/** Uses a state row up. A row that is already gone is fine: the account is saved by then, and that is never a failed connect. */
async function dropState(state: string): Promise<void> {
  await db.oAuthState.deleteMany({ where: { state } });
}

export async function completeOAuth(provider: OAuthProvider, code: string, state: string, userId: string | null): Promise<{ redirectTo: string }> {
  const cfg = findProvider(provider);
  if (!cfg) throw new Error("Unknown provider");

  const stateRow = await db.oAuthState.findUnique({ where: { state } });
  if (!stateRow) throw new Error("Invalid state");
  if (stateRow.provider !== provider) throw new Error("Provider mismatch");
  // Only the person who started this connect may finish it: a consent link sent to someone
  // else must never put their account into the sender's workspace.
  // The row stays: a link scanner (an antivirus, a browser's preview) may open the same return address without a session, and must
  // not end the connect of the person it belongs to. It still ends after its time, and only that person's session can use it.
  if (stateRow.userId && stateRow.userId !== userId) throw new Error("Session mismatch");
  if (stateRow.expiresAt < new Date()) {
    await dropState(state);
    throw new Error("State expired — retry the connect flow");
  }

  const token = await exchangeCode(cfg, code, stateRow.codeVerifier);
  const redirectTo = stateRow.redirectTo ?? "/dashboard/integrations";

  if (token.pageChoice) {
    // Park the sign-in until the person picks a Page. Expired choices (which
    // hold user tokens) are cleared on the way in.
    const now = new Date();
    await db.oAuthPageChoice.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { tenantId: stateRow.tenantId }] } });
    const choice = await db.oAuthPageChoice.create({
      data: {
        tenantId: stateRow.tenantId,
        userTokenEncrypted: vaultEncrypt(token.pageChoice.userToken),
        pages: token.pageChoice.pages,
        scopes: scopeList(token, cfg),
        redirectTo,
        expiresAt: new Date(now.getTime() + PAGE_CHOICE_TTL_MS),
      },
      select: { id: true },
    });
    await dropState(state);
    // The chooser needs the person's session, so it opens on the domain the connect started from.
    const from = /^https?:\/\//.test(redirectTo) ? new URL(redirectTo).origin : "";
    // An AI app's connect also keeps its way back, for when the choice has expired and its row is gone.
    const way = mcpFlowNext(redirectTo) ? new URL(redirectTo, "https://x") : null;
    return { redirectTo: `${from}/connect/facebook?c=${choice.id}${way ? `&next=${encodeURIComponent(way.pathname + way.search)}` : ""}` };
  }

  const account: { id: string; name: string; avatarUrl?: string; noChannel?: boolean; others?: number } =
    provider === "TIKTOK_ADS" ? await fetchTikTokAdsAccount(token.access_token, token.providerUserId) : await fetchProviderAccount(cfg, token.access_token);
  // Instagram's /me lookup can be flaky right after auth — the token exchange
  // already carries the account id, so fall back to it.
  if (account.id === "unknown" && token.providerUserId) account.id = token.providerUserId;
  if (provider === "YOUTUBE") refuseUnusableYouTube(token, account);

  const personId = token.metaUserId ? `meta:${token.metaUserId}` : null;
  await saveCredential(stateRow.tenantId, cfg, token, account, { userId: userId ?? stateRow.userId ?? null, personId });
  await dropState(state);
  return { redirectTo };
}

const PAGE_CHOICE_TTL_MS = 10 * 60 * 1000;

function scopeList(token: TokenResult, cfg: ProviderConfig): string[] {
  return (token.scope ?? cfg.scopes?.join(" ") ?? "").split(/[\s,]+/).filter(Boolean);
}

async function saveCredential(
  tenantId: string,
  cfg: ProviderConfig,
  token: TokenResult,
  account: { id: string; name: string; avatarUrl?: string; others?: number },
  who: TrialClaimant = {},
): Promise<void> {
  const provider = cfg.provider;
  // A new account over the plan's limit is refused; one already connected is only refreshed.
  const room = await accountRoom(tenantId, provider, [account.id]);
  if (!room.ok) throw new AccountLimitError(room.cap);
  const expiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null;
  const fields = {
    providerAccountName: account.name,
    avatarUrl: account.avatarUrl ?? null,
    scopes: provider === "TIKTOK" ? withTikTokAppMarker(scopeList(token, cfg), activeTikTokApp()) : scopeList(token, cfg),
    tokenEncrypted: vaultEncrypt(token.access_token),
    refreshTokenEncrypted: token.refresh_token ? vaultEncrypt(token.refresh_token) : null,
    expiresAt,
  };
  await db.oAuthCredential.upsert({
    where: { tenantId_provider_providerAccountId: { tenantId, provider, providerAccountId: account.id } },
    create: { tenantId, provider, providerAccountId: account.id, ...fields },
    update: { ...fields, lastUsedAt: null },
  });
  // A workspace may connect several YouTube channels. A row whose channel could not be read
  // ("unknown", e.g. a suspended YouTube) is dropped whenever a channel connects. So is the "unknown"
  // TikTok Ads row an earlier connect without a readable ad account left behind.
  if (provider === "YOUTUBE" || provider === "TIKTOK_ADS") {
    await db.oAuthCredential.deleteMany({ where: { tenantId, provider, providerAccountId: "unknown" } });
  }
  await db.auditLog.create({
    data: {
      tenantId,
      actor: "USER",
      action: "integrations.connected",
      reasoning: `Connected ${cfg.label} as ${account.name}.`,
      metadata: { provider, accountId: account.id, ...(account.others ? { others: account.others } : {}) },
    },
  });

  // Shop automation: create/link the merchant's store and subscribe the account to webhooks.
  if (provider === "META_INSTAGRAM" || (provider === "META_FACEBOOK" && !account.id.startsWith("act_"))) {
    await connectStore(tenantId, provider, account.id, account.name, who).catch(async (e) => {
      console.error("[shop] store connect failed:", e instanceof Error ? e.message : "unknown error");
      await noteNotSubscribed(tenantId, provider, account.id, account.name);
    });
  }
}

export type PendingPageChoice = { redirectTo: string; pages: ChoicePage[] };

type ChoiceRow = { tenantId: string; redirectTo: string; pages: unknown; scopes: string[]; userTokenEncrypted: string };

/** A pending Page choice this person may act on: unexpired, in a workspace where they may configure. */
async function ownedChoice(choiceId: string, userId: string): Promise<ChoiceRow | null> {
  if (!choiceId) return null;
  const choice = await db.oAuthPageChoice.findUnique({ where: { id: choiceId } });
  if (!choice) return null;
  if (choice.expiresAt < new Date()) {
    // It holds a long-lived user token; don't keep it past its ten minutes.
    await db.oAuthPageChoice.delete({ where: { id: choiceId } }).catch(() => undefined);
    return null;
  }
  const [member, tenant] = await Promise.all([
    db.membership.findUnique({ where: { tenantId_userId: { tenantId: choice.tenantId, userId } }, select: { role: true } }),
    db.tenant.findUnique({ where: { id: choice.tenantId }, select: { ownerId: true } }),
  ]);
  // The owner always may (the operator dashboard starts connects by ownership).
  return tenant?.ownerId === userId || (member && can(member.role, "configure")) ? choice : null;
}

function choicePages(pages: unknown): ChoicePage[] {
  return Array.isArray(pages)
    ? pages.flatMap((p: { id?: unknown; name?: unknown; business?: unknown }) => {
        if (typeof p?.id !== "string") return [];
        const business = portfolioName(p.business);
        return [{ id: p.id, name: typeof p.name === "string" ? p.name : p.id, ...(business ? { business } : {}) }];
      })
    : [];
}

/** What the chooser shows: the Page and portfolio names only — never the token. */
export async function loadPageChoice(choiceId: string, userId: string): Promise<PendingPageChoice | null> {
  const choice = await ownedChoice(choiceId, userId);
  return choice ? { redirectTo: choice.redirectTo, pages: choicePages(choice.pages) } : null;
}

/** For the chooser: how many Pages the plan allows, and which are connected already. Unreadable says no cap and none. */
export async function pageChoiceRoom(choiceId: string, userId: string): Promise<{ cap: number | null; connected: string[] }> {
  try {
    const choice = await ownedChoice(choiceId, userId);
    if (!choice) return { cap: null, connected: [] };
    const [usage, rows] = await Promise.all([
      accountUsage(choice.tenantId),
      db.oAuthCredential.findMany({ where: { tenantId: choice.tenantId, provider: "META_FACEBOOK" }, select: { providerAccountId: true } }),
    ]);
    return { cap: usage?.cap ?? null, connected: rows.map((r) => r.providerAccountId).filter((id) => id !== "unknown" && !id.startsWith("act_")) };
  } catch {
    return { cap: null, connected: [] };
  }
}

/**
 * Connect the Pages the person picked (one or several). Each token is minted fresh from the
 * stored user token for that Page id, so a tampered form can only pick among
 * the Pages Facebook itself says the person runs.
 */
export async function completeFacebookPageChoice(choiceId: string, pageIds: string[], userId: string): Promise<{ redirectTo: string; limit?: number } | null> {
  const choice = await ownedChoice(choiceId, userId);
  const cfg = findProvider("META_FACEBOOK");
  if (!choice || !cfg) return null;
  const userToken = vaultDecrypt(choice.userTokenEncrypted);
  const { pages } = await fetchFacebookPages(userToken);
  const chosen = pages.filter((p) => pageIds.includes(p.id));
  if (!chosen.length) return null;
  // All or none: with the chosen Pages over the plan's limit nothing is connected, and the person is
  // told why. The choice is kept (it still ends after its ten minutes), so they can untick and try again.
  const room = await accountRoom(choice.tenantId, "META_FACEBOOK", chosen.map((p) => p.id));
  if (!room.ok) return { redirectTo: choice.redirectTo, limit: room.cap };
  // Who is connecting, for the one-trial-per-person rule (a failed lookup leaves the Gituas user id alone).
  const metaUserId = await fetchMetaUserId(userToken);
  const who = { userId, personId: metaUserId ? `meta:${metaUserId}` : null };
  for (const page of chosen) {
    const account = await fetchProviderAccount(cfg, page.access_token);
    if (account.id === "unknown") account.id = page.id;
    await saveCredential(choice.tenantId, cfg, { access_token: page.access_token, scope: choice.scopes.join(",") }, account, who);
  }
  await db.oAuthPageChoice.delete({ where: { id: choiceId } }).catch(() => undefined);
  return { redirectTo: choice.redirectTo };
}

/** Drop a pending choice (the person cancelled). Returns where they came from. */
export async function cancelFacebookPageChoice(choiceId: string, userId: string): Promise<{ redirectTo: string } | null> {
  const choice = await ownedChoice(choiceId, userId);
  if (!choice) return null;
  await db.oAuthPageChoice.delete({ where: { id: choiceId } }).catch(() => undefined);
  return { redirectTo: choice.redirectTo };
}
