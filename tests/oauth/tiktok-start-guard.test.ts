import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ buildAuthorizeUrl: vi.fn(), currentWorkspace: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: vi.fn(async () => ({})) }, oAuthCredential: { findMany: vi.fn(async () => []) }, tenant: { findFirst: vi.fn() } } }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/oauth/flow", () => ({ buildAuthorizeUrl: m.buildAuthorizeUrl }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: m.currentWorkspace }));
vi.mock("@/lib/hosts", () => ({ publicUrl: (req: Request) => new URL(req.url), isAppOrigin: () => false }));

import { GET } from "@/app/api/oauth/[provider]/start/route";

const KEYS = ["TIKTOK_SANDBOX", "TIKTOK_SANDBOX_TENANTS"] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  m.buildAuthorizeUrl.mockReset();
  m.buildAuthorizeUrl.mockResolvedValue("https://www.tiktok.com/v2/auth/authorize/?x=1");
  m.currentWorkspace.mockResolvedValue({ id: "t1", role: "OWNER", kind: "MERCHANT" });
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
const start = (provider = "tiktok") =>
  GET(new Request(`https://gituas.com/api/oauth/${provider}/start?next=/app/settings`), { params: Promise.resolve({ provider }) });

describe("TikTok connect while only the sandbox app takes new connections", () => {
  it("sends a workspace that is not on the sandbox list back with tiktok_soon and never builds the authorize URL", async () => {
    process.env.TIKTOK_SANDBOX = "1";
    process.env.TIKTOK_SANDBOX_TENANTS = "other1,other2";
    const res = await start();
    expect(res.headers.get("location")).toContain("/app/settings?error=tiktok_soon");
    expect(m.buildAuthorizeUrl).not.toHaveBeenCalled();
  });

  it("does the same when the sandbox list is empty", async () => {
    process.env.TIKTOK_SANDBOX = "1";
    const res = await start();
    expect(res.headers.get("location")).toContain("error=tiktok_soon");
    expect(m.buildAuthorizeUrl).not.toHaveBeenCalled();
  });

  it("lets a workspace on the sandbox list through to TikTok", async () => {
    process.env.TIKTOK_SANDBOX = "1";
    process.env.TIKTOK_SANDBOX_TENANTS = "x, t1";
    const res = await start();
    expect(res.headers.get("location")).toBe("https://www.tiktok.com/v2/auth/authorize/?x=1");
    expect(m.buildAuthorizeUrl).toHaveBeenCalledWith("TIKTOK", "t1", "/app/settings", "u1");
  });

  it("goes to TikTok for everyone when the sandbox is off", async () => {
    const res = await start();
    expect(res.headers.get("location")).toBe("https://www.tiktok.com/v2/auth/authorize/?x=1");
    expect(m.buildAuthorizeUrl).toHaveBeenCalledTimes(1);
  });

  it("leaves other providers alone while the sandbox is on", async () => {
    process.env.TIKTOK_SANDBOX = "1";
    const res = await start("youtube");
    expect(res.headers.get("location")).toBe("https://www.tiktok.com/v2/auth/authorize/?x=1");
    expect(m.buildAuthorizeUrl).toHaveBeenCalledWith("YOUTUBE", "t1", "/app/settings", "u1");
  });
});

describe("a failed connect start", () => {
  it("returns the opaque oauth_failed code, never the Error text", async () => {
    m.buildAuthorizeUrl.mockRejectedValue(new Error("TIKTOK_CLIENT_KEY not set"));
    const res = await start();
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/app/settings?error=oauth_failed");
    expect(loc).not.toContain("TIKTOK_CLIENT_KEY");
  });
});
