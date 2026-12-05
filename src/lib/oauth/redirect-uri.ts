import type { OAuthProvider } from "@/generated/prisma/client";

/**
 * The origin every OAuth callback is built on. Unset in production means NEXT_PUBLIC_APP_URL (gituas.com).
 */
export function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3001";
}

/** An env value as a bare origin: trimmed, without a trailing slash. Empty or missing means unset. */
function pinned(name: string): string | undefined {
  const v = process.env[name]?.trim().replace(/\/+$/, "");
  return v || undefined;
}

/**
 * The redirect_uri sent to the provider, both when the user is sent to authorize and when the code is exchanged
 * (the two must match exactly). TikTok can be pinned to another host with TIKTOK_REDIRECT_BASE, because the approved
 * TikTok app only has the old gituas.vercel.app callback registered until the gituas.com revision is approved; that
 * host forwards the callback back here. Unset: unchanged, built on NEXT_PUBLIC_APP_URL. TIKTOK_ADS is not pinned
 * (its registered redirect is not confirmed on the old host).
 */
export function redirectUriFor(provider: OAuthProvider): string {
  const base = (provider === "TIKTOK" ? pinned("TIKTOK_REDIRECT_BASE") : undefined) ?? appUrl();
  return `${base}/api/oauth/${provider.toLowerCase()}/callback`;
}

/**
 * The origin TikTok pulls media from (PULL_FROM_URL /m/...). TikTok only fetches from a verified URL prefix, so while
 * the approved app is the old one this is pinned with TIKTOK_MEDIA_ORIGIN. Unset: the given default origin.
 */
export function tiktokMediaOrigin(defaultOrigin: string): string {
  return pinned("TIKTOK_MEDIA_ORIGIN") ?? defaultOrigin;
}
