import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ oAuthState: { create: vi.fn() }, tenant: { findUnique: vi.fn() }, oAuthCredential: { count: vi.fn(async () => 0) } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/shop/store", () => ({ connectStore: vi.fn() }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountRoom: vi.fn(), AccountLimitError: class extends Error {} }));

import { buildAuthorizeUrl, fetchGrantedPermissions } from "@/lib/oauth/flow";

const KEYS = ["INSTAGRAM_APP_ID", "TIKTOK_CLIENT_KEY", "FACEBOOK_APP_ID", "FACEBOOK_LOGIN_CONFIG_ID", "FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS", "INSIGHTS_REVIEW_TENANTS", "INSIGHTS_FOR_ALL"];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

beforeEach(() => {
  vi.resetAllMocks();
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.FACEBOOK_APP_ID = "app1";
  process.env.FACEBOOK_LOGIN_CONFIG_ID = "cfg-main";
  db.oAuthState.create.mockResolvedValue({});
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  globalThis.fetch = realFetch;
});

const params = async (tenantId = "t1") => new URL(await buildAuthorizeUrl("META_FACEBOOK", tenantId, "/app/settings", "u1")).searchParams;

describe("the Facebook authorize URL", () => {
  it("asks an iPhone to keep the sign-in in the browser instead of the Facebook app", async () => {
    expect(new URL(await buildAuthorizeUrl("META_FACEBOOK", "t1", "/app/settings", "u1")).hash).toBe("#no_universal_links");
  });

  it("asks an iPhone the same of the Instagram app, by the name Instagram's own file uses, and says nothing extra to the others", async () => {
    process.env.INSTAGRAM_APP_ID = "ig1";
    process.env.TIKTOK_CLIENT_KEY = "tt1";
    const u = new URL(await buildAuthorizeUrl("META_INSTAGRAM", "t1", "/app/settings", "u1"));
    expect(u.origin + u.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(u.hash).toBe("#weblink");
    expect(new URL(await buildAuthorizeUrl("TIKTOK", "t1", "/app/settings", "u1")).hash).toBe("");
  });

  it("gives the person 30 minutes to come back, whatever the platform", async () => {
    process.env.INSTAGRAM_APP_ID = "ig1";
    for (const provider of ["META_FACEBOOK", "META_INSTAGRAM"] as const) {
      const from = Date.now();
      await buildAuthorizeUrl(provider, "t1", "/app/settings", "u1");
      expect(Math.round((db.oAuthState.create.mock.calls.at(-1)![0].data.expiresAt.getTime() - from) / 60_000)).toBe(30);
    }
  });

  it("is unchanged for a customer: main config, no read_insights, even when the insights config exists", async () => {
    process.env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS = "cfg-insights";
    db.tenant.findUnique.mockResolvedValue({ unlimited: false, kind: "MERCHANT" });
    const p = await params();
    expect(p.get("config_id")).toBe("cfg-main");
    expect(p.get("scope")).not.toContain("read_insights");
  });

  it("is unchanged when no insights config is set, and does not even look the workspace up", async () => {
    const p = await params();
    expect(p.get("config_id")).toBe("cfg-main");
    expect(p.get("scope")).not.toContain("read_insights");
    expect(db.tenant.findUnique).not.toHaveBeenCalled();
  });

  it("uses the insights config and adds read_insights for a workspace that redeemed a test code", async () => {
    process.env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS = "cfg-insights";
    db.tenant.findUnique.mockResolvedValue({ unlimited: true, kind: "MERCHANT" });
    const p = await params();
    expect(p.get("config_id")).toBe("cfg-insights");
    expect(p.get("scope")?.split(",")).toContain("read_insights");
    expect(p.get("scope")?.split(",")).toContain("pages_show_list");
  });

  it("uses the insights config for a listed workspace without a database lookup", async () => {
    process.env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS = "cfg-insights";
    process.env.INSIGHTS_REVIEW_TENANTS = "t1,t2";
    expect((await params("t2")).get("config_id")).toBe("cfg-insights");
    expect(db.tenant.findUnique).not.toHaveBeenCalled();
  });

  it("uses it for everybody with INSIGHTS_FOR_ALL=1", async () => {
    process.env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS = "cfg-insights";
    process.env.INSIGHTS_FOR_ALL = "1";
    const p = await params("anyone");
    expect(p.get("config_id")).toBe("cfg-insights");
    expect(p.get("scope")).toContain("read_insights");
  });

  it("falls back to the main config when the workspace lookup fails", async () => {
    process.env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS = "cfg-insights";
    db.tenant.findUnique.mockRejectedValue(new Error("db down"));
    expect((await params()).get("config_id")).toBe("cfg-main");
  });
});

describe("the permissions stored after connecting", () => {
  it("are the ones Facebook says were granted", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ permission: "pages_show_list", status: "granted" }, { permission: "read_insights", status: "granted" }, { permission: "pages_messaging", status: "declined" }] }),
    })) as unknown as typeof fetch;
    expect(await fetchGrantedPermissions("utok")).toEqual(["pages_show_list", "read_insights"]);
  });

  it("are null when Facebook does not answer, so the registry scopes are kept", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
    expect(await fetchGrantedPermissions("utok")).toBeNull();
    globalThis.fetch = vi.fn(async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    expect(await fetchGrantedPermissions("utok")).toBeNull();
  });
});
