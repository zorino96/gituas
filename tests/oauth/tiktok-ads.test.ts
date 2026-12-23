import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ oAuthState: { create: vi.fn(), findUnique: vi.fn() }, tenant: { findUnique: vi.fn() } }));
const flow = vi.hoisted(() => ({ completeOAuth: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/shop/store", () => ({ connectStore: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/hosts", () => ({ publicUrl: (req: Request) => new URL(req.url), isAppOrigin: () => false }));

import { PROVIDERS, findProvider } from "@/lib/oauth/registry";

describe("the TikTok Ads provider", () => {
  it("is its own ads provider with the Marketing API portal and the app id / secret env names", () => {
    const cfg = findProvider("TIKTOK_ADS")!;
    expect(cfg.category).toBe("ads");
    expect(cfg.authorizationUrl).toBe("https://business-api.tiktok.com/portal/auth");
    expect(cfg.tokenUrl).toBe("https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/");
    expect(cfg.envClientIdKey).toBe("TIKTOK_ADS_APP_ID");
    expect(cfg.envClientSecretKey).toBe("TIKTOK_ADS_SECRET");
    expect(PROVIDERS.filter((p) => p.provider === "TIKTOK_ADS")).toHaveLength(1);
    // The organic TikTok provider is untouched.
    expect(findProvider("TIKTOK")?.envClientIdKey).toBe("TIKTOK_CLIENT_KEY");
  });
});

describe("the TikTok Ads authorize URL", () => {
  const saved = { id: process.env.TIKTOK_ADS_APP_ID, app: process.env.NEXT_PUBLIC_APP_URL };
  beforeEach(() => {
    db.oAuthState.create.mockResolvedValue({});
    process.env.TIKTOK_ADS_APP_ID = "7673436346869874708";
    process.env.NEXT_PUBLIC_APP_URL = "https://gituas.com";
  });
  afterEach(() => {
    if (saved.id === undefined) delete process.env.TIKTOK_ADS_APP_ID;
    else process.env.TIKTOK_ADS_APP_ID = saved.id;
    if (saved.app === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = saved.app;
  });

  it("carries only app_id, state and redirect_uri (the portal rejects response_type and scope)", async () => {
    const { buildAuthorizeUrl } = await import("@/lib/oauth/flow");
    const u = new URL(await buildAuthorizeUrl("TIKTOK_ADS", "t1", "/app/settings", "u1"));
    expect(`${u.origin}${u.pathname}`).toBe("https://business-api.tiktok.com/portal/auth");
    expect([...u.searchParams.keys()].sort()).toEqual(["app_id", "redirect_uri", "state"]);
    expect(u.searchParams.get("app_id")).toBe("7673436346869874708");
    expect(u.searchParams.get("redirect_uri")).toBe("https://gituas.com/api/oauth/tiktok_ads/callback");
    expect(db.oAuthState.create.mock.calls[0][0].data).toMatchObject({ tenantId: "t1", provider: "TIKTOK_ADS", userId: "u1" });
  });

  it("stays valid for 30 minutes, because TikTok asks for a code from the person's e-mail on the way", async () => {
    const { buildAuthorizeUrl } = await import("@/lib/oauth/flow");
    const from = Date.now();
    await buildAuthorizeUrl("TIKTOK_ADS", "t1", "/app/settings", "u1");
    const minutes = (db.oAuthState.create.mock.calls.at(-1)![0].data.expiresAt.getTime() - from) / 60_000;
    expect(Math.round(minutes)).toBe(30);
  });

  it("refuses when the app id is not set", async () => {
    delete process.env.TIKTOK_ADS_APP_ID;
    const { buildAuthorizeUrl } = await import("@/lib/oauth/flow");
    await expect(buildAuthorizeUrl("TIKTOK_ADS", "t1", "/app/settings", "u1")).rejects.toThrow("TIKTOK_ADS_APP_ID not set");
  });
});

describe("the TikTok Ads token exchange", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const reply = (status: number, body: unknown) => {
    const f = vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
    globalThis.fetch = f as unknown as typeof fetch;
    return f;
  };
  const exchange = async () => (await import("@/lib/oauth/flow")).exchangeTikTokAdsCode("https://tt.test/token", "app1", "sec1", "code1");

  it("posts JSON with app_id, secret and auth_code and reads the wrapped token and advertiser", async () => {
    const f = reply(200, { code: 0, message: "OK", data: { access_token: "tok", advertiser_ids: [111, 222], scope: [4, 5] } });
    await expect(exchange()).resolves.toEqual({ access_token: "tok", providerUserId: "111" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://tt.test/token");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ app_id: "app1", secret: "sec1", auth_code: "code1" });
  });

  it("fails when code is not 0 even though the HTTP status is 200", async () => {
    reply(200, { code: 40002, message: "auth_code is invalid", data: {} });
    await expect(exchange()).rejects.toThrow(/token exchange failed \(http 200, code 40002\)/);
  });

  it("fails on code 0 without a token, on a non-JSON reply and on an HTTP error", async () => {
    reply(200, { code: 0, data: {} });
    await expect(exchange()).rejects.toThrow(/token exchange failed/);
    reply(200, "<html>bad gateway</html>");
    await expect(exchange()).rejects.toThrow(/token exchange failed/);
    reply(500, { code: 0, data: { access_token: "tok" } });
    await expect(exchange()).rejects.toThrow(/http 500/);
  });

  it("never puts the token or the secret into an error", async () => {
    reply(200, { code: 40100, message: "x".repeat(500), data: { access_token: "SECRET-TOKEN" } });
    const e = await exchange().catch((x: Error) => x);
    expect((e as Error).message).not.toContain("SECRET-TOKEN");
    expect((e as Error).message).not.toContain("sec1");
    expect((e as Error).message.length).toBeLessThan(300);
  });
});

describe("the callback", () => {
  beforeEach(() => {
    flow.completeOAuth.mockReset();
  });
  vi.mock("@/lib/oauth/flow", async (orig) => ({ ...(await orig<typeof import("@/lib/oauth/flow")>()), completeOAuth: flow.completeOAuth }));

  it("takes TikTok's auth_code as the grant code", async () => {
    flow.completeOAuth.mockResolvedValue({ redirectTo: "/app/settings" });
    db.oAuthState.findUnique.mockResolvedValue({ redirectTo: "/app/settings" });
    const { GET } = await import("@/app/api/oauth/[provider]/callback/route");
    const res = await GET(new Request("https://gituas.com/api/oauth/tiktok_ads/callback?auth_code=AC1&state=S1"), { params: Promise.resolve({ provider: "tiktok_ads" }) });
    expect(flow.completeOAuth).toHaveBeenCalledWith("TIKTOK_ADS", "AC1", "S1", "u1");
    expect(res.headers.get("location")).toContain("connected=tiktok_ads");
  });

  it("still takes `code` for every other provider", async () => {
    flow.completeOAuth.mockResolvedValue({ redirectTo: "/app/settings" });
    db.oAuthState.findUnique.mockResolvedValue({ redirectTo: "/app/settings" });
    const { GET } = await import("@/app/api/oauth/[provider]/callback/route");
    await GET(new Request("https://gituas.com/api/oauth/youtube/callback?code=C9&state=S2"), { params: Promise.resolve({ provider: "youtube" }) });
    expect(flow.completeOAuth).toHaveBeenCalledWith("YOUTUBE", "C9", "S2", "u1");
  });

  it("goes back with an error when neither code nor auth_code came", async () => {
    db.oAuthState.findUnique.mockResolvedValue({ redirectTo: "/app/settings" });
    const { GET } = await import("@/app/api/oauth/[provider]/callback/route");
    const res = await GET(new Request("https://gituas.com/api/oauth/tiktok_ads/callback?state=S3"), { params: Promise.resolve({ provider: "tiktok_ads" }) });
    expect(flow.completeOAuth).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("error=");
  });
  it("never puts a provider error text in the address", async () => {
    db.oAuthState.findUnique.mockResolvedValue({ redirectTo: "/app/settings" });
    const { GET } = await import("@/app/api/oauth/[provider]/callback/route");
    const a = await GET(new Request("https://gituas.com/api/oauth/tiktok/callback?error=access_denied&state=S4"), { params: Promise.resolve({ provider: "tiktok" }) });
    expect(a.headers.get("location")).toContain("error=access_denied");
    const b = await GET(new Request("https://gituas.com/api/oauth/tiktok/callback?error=Secret%20body&state=S4"), { params: Promise.resolve({ provider: "tiktok" }) });
    expect(b.headers.get("location")).toContain("error=oauth_failed");
    expect(b.headers.get("location")).not.toContain("Secret");
  });
});
