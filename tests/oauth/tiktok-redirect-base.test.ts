import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ stateRow: null as unknown, created: [] as unknown[] }));
vi.mock("@/lib/db", () => ({
  db: {
    oAuthState: {
      create: vi.fn(async (a: unknown) => { m.created.push(a); return {}; }),
      findUnique: vi.fn(async () => m.stateRow),
      delete: vi.fn(async () => ({})),
    },
  },
}));

import { redirectUriFor, tiktokMediaOrigin } from "@/lib/oauth/redirect-uri";
import { buildAuthorizeUrl, completeOAuth } from "@/lib/oauth/flow";

const KEYS = ["NEXT_PUBLIC_APP_URL", "TIKTOK_REDIRECT_BASE", "TIKTOK_MEDIA_ORIGIN", "TIKTOK_SANDBOX", "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.NEXT_PUBLIC_APP_URL = "https://gituas.com";
  process.env.TIKTOK_CLIENT_KEY = "test-key";
  process.env.TIKTOK_CLIENT_SECRET = "test-secret";
  m.created.length = 0;
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
});

describe("redirectUriFor", () => {
  it("builds on NEXT_PUBLIC_APP_URL when TIKTOK_REDIRECT_BASE is unset", () => {
    expect(redirectUriFor("TIKTOK")).toBe("https://gituas.com/api/oauth/tiktok/callback");
    expect(redirectUriFor("META_FACEBOOK")).toBe("https://gituas.com/api/oauth/meta_facebook/callback");
  });
  it("treats an empty TIKTOK_REDIRECT_BASE as unset", () => {
    process.env.TIKTOK_REDIRECT_BASE = "  ";
    expect(redirectUriFor("TIKTOK")).toBe("https://gituas.com/api/oauth/tiktok/callback");
  });
  it("pins TikTok to TIKTOK_REDIRECT_BASE and drops a trailing slash", () => {
    process.env.TIKTOK_REDIRECT_BASE = "https://gituas.vercel.app/";
    expect(redirectUriFor("TIKTOK")).toBe("https://gituas.vercel.app/api/oauth/tiktok/callback");
  });
  it("leaves every other provider, TikTok Ads included, on NEXT_PUBLIC_APP_URL", () => {
    process.env.TIKTOK_REDIRECT_BASE = "https://gituas.vercel.app";
    expect(redirectUriFor("TIKTOK_ADS")).toBe("https://gituas.com/api/oauth/tiktok_ads/callback");
    expect(redirectUriFor("YOUTUBE")).toBe("https://gituas.com/api/oauth/youtube/callback");
    expect(redirectUriFor("META_INSTAGRAM")).toBe("https://gituas.com/api/oauth/meta_instagram/callback");
  });
});

describe("authorize and exchange use the same redirect_uri", () => {
  async function both(): Promise<{ authorize: string | null; exchange: string | null }> {
    const url = new URL(await buildAuthorizeUrl("TIKTOK", "t1", undefined, "u1"));
    const authorize = url.searchParams.get("redirect_uri");
    const created = m.created[0] as { data: { state: string; codeVerifier: string } };
    m.stateRow = { ...created.data, provider: "TIKTOK", expiresAt: new Date(Date.now() + 60_000), redirectTo: null };
    let body = "";
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => { body = init.body; return new Response("no", { status: 400 }); }));
    await expect(completeOAuth("TIKTOK", "code1", created.data.state, "u1")).rejects.toThrow();
    return { authorize, exchange: new URLSearchParams(body).get("redirect_uri") };
  }

  it("default: gituas.com on both", async () => {
    const r = await both();
    expect(r.authorize).toBe("https://gituas.com/api/oauth/tiktok/callback");
    expect(r.exchange).toBe(r.authorize);
  });
  it("pinned: vercel.app on both", async () => {
    process.env.TIKTOK_REDIRECT_BASE = "https://gituas.vercel.app";
    const r = await both();
    expect(r.authorize).toBe("https://gituas.vercel.app/api/oauth/tiktok/callback");
    expect(r.exchange).toBe(r.authorize);
  });
});

describe("tiktokMediaOrigin", () => {
  it("returns the default origin when TIKTOK_MEDIA_ORIGIN is unset or empty", () => {
    expect(tiktokMediaOrigin("https://gituas.com")).toBe("https://gituas.com");
    process.env.TIKTOK_MEDIA_ORIGIN = "";
    expect(tiktokMediaOrigin("https://gituas.com")).toBe("https://gituas.com");
  });
  it("returns TIKTOK_MEDIA_ORIGIN without a trailing slash when set", () => {
    process.env.TIKTOK_MEDIA_ORIGIN = "https://gituas.vercel.app/";
    expect(tiktokMediaOrigin("https://gituas.com")).toBe("https://gituas.vercel.app");
  });
});
