import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  oAuthState: { findUnique: vi.fn(), deleteMany: vi.fn() },
  oAuthCredential: { findMany: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  auditLog: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => `enc:${s}` }));
vi.mock("@/lib/shop/store", () => ({ connectStore: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/hosts", () => ({ publicUrl: (req: Request) => new URL(req.url), isAppOrigin: () => false }));

import { GET } from "@/app/api/oauth/[provider]/callback/route";
import { connectErrorNotice } from "@/app/app/assistant/chat-connect-error";
import { dict } from "@/lib/i18n";

const realFetch = globalThis.fetch;
const logged: string[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  logged.length = 0;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logged.push(a.join(" ")));
  vi.stubEnv("TIKTOK_ADS_APP_ID", "app1");
  vi.stubEnv("TIKTOK_ADS_SECRET", "SECRET-KEY");
  db.oAuthState.findUnique.mockResolvedValue({ state: "S", provider: "TIKTOK_ADS", tenantId: "t1", userId: "u1", redirectTo: "/app/settings", codeVerifier: "v", expiresAt: new Date(Date.now() + 60_000) });
  db.oAuthState.deleteMany.mockResolvedValue({ count: 1 });
  db.oAuthCredential.findMany.mockResolvedValue([]);
  db.oAuthCredential.upsert.mockResolvedValue({});
  db.oAuthCredential.deleteMany.mockResolvedValue({ count: 0 });
  db.auditLog.create.mockResolvedValue({});
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
});

/** TikTok as the connect sees it: the token exchange gives `ids`, advertiser/get answers `lookup` (an Error is a network failure). */
function tiktok(ids: string[], lookup: { status?: number; body: unknown } | Error) {
  globalThis.fetch = vi.fn(async (url: string) => {
    if (String(url).includes("/oauth2/access_token/")) return Response.json({ code: 0, data: { access_token: "SECRET-TOKEN", advertiser_ids: ids } });
    if (lookup instanceof Error) throw lookup;
    return new Response(JSON.stringify(lookup.body), { status: lookup.status ?? 200 });
  }) as unknown as typeof fetch;
}
const connect = async () => {
  const res = await GET(new Request("https://gituas.com/api/oauth/tiktok_ads/callback?auth_code=AC&state=S"), { params: Promise.resolve({ provider: "tiktok_ads" }) });
  return new URL(res.headers.get("location")!);
};
const actions = () => db.auditLog.create.mock.calls.map((c) => c[0].data.action);
const savedId = () => db.oAuthCredential.upsert.mock.calls[0][0].create.providerAccountId;

describe("a TikTok Ads connect", () => {
  it("saves the first ad account of the list and removes an old unreadable row", async () => {
    tiktok(["999"], { body: { code: 0, data: { list: [{ advertiser_id: "111", advertiser_name: "My shop" }] } } });
    const to = await connect();
    expect(to.search).toBe("?connected=tiktok_ads");
    expect(savedId()).toBe("111");
    expect(db.oAuthCredential.upsert.mock.calls[0][0].create.providerAccountName).toBe("My shop");
    expect(db.oAuthCredential.deleteMany).toHaveBeenCalledWith({ where: { tenantId: "t1", provider: "TIKTOK_ADS", providerAccountId: "unknown" } });
  });

  it("saves nothing when there is no ad account, and says so", async () => {
    tiktok([], { body: { code: 0, data: { list: [] } } });
    const to = await connect();
    expect(to.pathname + to.search).toBe("/app/settings?error=no_ad_account");
    expect(db.oAuthCredential.upsert).not.toHaveBeenCalled();
    expect(db.oAuthCredential.deleteMany).not.toHaveBeenCalled();
    expect(actions()).toEqual(["integrations.connect_stopped"]);
    expect(db.auditLog.create.mock.calls[0][0].data.metadata.code).toBe("no_ad_account");
  });

  const failures: [string, { status?: number; body: unknown } | Error][] = [
    ["the network fails", new Error("fetch failed SECRET-KEY")],
    ["TikTok answers an HTTP error", { status: 500, body: { code: 0, data: { list: [] } } }],
    ["TikTok answers a code", { body: { code: 40105, message: "access token SECRET-TOKEN is invalid", data: {} } }],
  ];

  it.each(failures)("uses the exchange's ad account when %s", async (_n, lookup) => {
    tiktok(["222", "333"], lookup);
    expect((await connect()).search).toBe("?connected=tiktok_ads");
    expect(savedId()).toBe("222");
  });

  it.each(failures)("is an ordinary failed connect when %s and the exchange named no account", async (_n, lookup) => {
    tiktok([], lookup);
    expect((await connect()).search).toBe("?error=oauth_failed");
    expect(db.oAuthCredential.upsert).not.toHaveBeenCalled();
    expect(logged.join(" ")).toContain("advertiser lookup failed");
    expect(logged.join(" ")).not.toMatch(/SECRET/);
  });

  it.each(["ckb", "ar", "en"] as const)("has its own words for no ad account (%s)", (lang) => {
    const d = dict(lang);
    const text = connectErrorNotice("no_ad_account", d)!.text;
    expect(text).not.toBe(d.settings.connectFailed);
    expect(text).toContain("ads.tiktok.com");
  });
});
