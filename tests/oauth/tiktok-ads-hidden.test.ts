import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ buildAuthorizeUrl: vi.fn(), currentWorkspace: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: vi.fn(async () => ({})) }, oAuthCredential: { findMany: vi.fn() }, tenant: { findUnique: vi.fn() }, store: { findMany: vi.fn() } } }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/oauth/flow", () => ({ buildAuthorizeUrl: m.buildAuthorizeUrl }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: m.currentWorkspace }));
vi.mock("@/lib/hosts", () => ({ publicUrl: (req: Request) => new URL(req.url), isAppOrigin: () => false }));

import { GET } from "@/app/api/oauth/[provider]/start/route";
import { db } from "@/lib/db";
import { accountRoom, TIKTOK_ADS_CAP } from "@/lib/oauth/account-limit";

const saved = { id: process.env.TIKTOK_ADS_APP_ID, secret: process.env.TIKTOK_ADS_SECRET };
beforeEach(() => {
  m.buildAuthorizeUrl.mockReset();
  m.currentWorkspace.mockResolvedValue({ id: "t1", role: "OWNER", kind: "MERCHANT" });
  m.buildAuthorizeUrl.mockResolvedValue("https://business-api.tiktok.com/portal/auth?x=1");
});
afterEach(() => {
  for (const [k, v] of [["TIKTOK_ADS_APP_ID", saved.id], ["TIKTOK_ADS_SECRET", saved.secret]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
const start = () => GET(new Request("https://gituas.com/api/oauth/tiktok_ads/start?next=/app/settings"), { params: Promise.resolve({ provider: "tiktok_ads" }) });

describe("the connect option when TikTok Ads is not set up", () => {
  it("is refused as a failed connect, without building any authorize URL, when the app id or secret is missing", async () => {
    delete process.env.TIKTOK_ADS_APP_ID;
    process.env.TIKTOK_ADS_SECRET = "s";
    let res = await start();
    expect(res.headers.get("location")).toContain("/app/settings?error=oauth_failed");
    delete process.env.TIKTOK_ADS_SECRET;
    process.env.TIKTOK_ADS_APP_ID = "1";
    res = await start();
    expect(res.headers.get("location")).toContain("error=oauth_failed");
    expect(m.buildAuthorizeUrl).not.toHaveBeenCalled();
  });

  it("goes to TikTok when both are set", async () => {
    process.env.TIKTOK_ADS_APP_ID = "1";
    process.env.TIKTOK_ADS_SECRET = "s";
    const res = await start();
    expect(res.headers.get("location")).toBe("https://business-api.tiktok.com/portal/auth?x=1");
    expect(m.buildAuthorizeUrl).toHaveBeenCalledWith("TIKTOK_ADS", "t1", "/app/settings", "u1");
  });
});

describe("one TikTok advertiser account per workspace", () => {
  const rows = db.oAuthCredential.findMany as unknown as ReturnType<typeof vi.fn>;
  it("allows the first, and a reconnect of the one already there", async () => {
    expect(TIKTOK_ADS_CAP).toBe(1);
    rows.mockResolvedValue([]);
    expect(await accountRoom("t1", "TIKTOK_ADS", ["111"])).toEqual({ ok: true });
    rows.mockResolvedValue([{ providerAccountId: "111" }]);
    expect(await accountRoom("t1", "TIKTOK_ADS", ["111"])).toEqual({ ok: true });
  });

  it("refuses a second advertiser account, whatever the plan", async () => {
    rows.mockResolvedValue([{ providerAccountId: "111" }]);
    expect(await accountRoom("t1", "TIKTOK_ADS", ["222"])).toEqual({ ok: false, cap: 1, have: 1 });
  });
});
