import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The third login configuration (business_management): only for the review workspaces until Meta approves it, and nothing at all
// while its id is unset.

const db = vi.hoisted(() => ({ oAuthState: { create: vi.fn() }, tenant: { findUnique: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/shop/store", () => ({ connectStore: vi.fn() }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountRoom: vi.fn(), AccountLimitError: class extends Error {} }));

import { facebookLoginChoice, insightsConfigPossible } from "@/lib/oauth/facebook-config";
import { buildAuthorizeUrl } from "@/lib/oauth/flow";

const base = { FACEBOOK_LOGIN_CONFIG_ID: "cfg-main", FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS: "cfg-insights" };
const business = { ...base, FACEBOOK_LOGIN_CONFIG_ID_BUSINESS: "cfg-business" };
const ws = (tenantId = "t1", unlimited = false) => ({ tenantId, unlimited });
const picked = { configId: "cfg-business", extraScopes: ["read_insights", "business_management"], insights: true };

describe("the business login config", () => {
  it("changes nothing for anybody while its id is unset", () => {
    const switches = { BUSINESS_REVIEW_TENANTS: "t1", BUSINESS_FOR_ALL: "1" };
    for (const env of [{}, { FACEBOOK_LOGIN_CONFIG_ID: "cfg-main" }, base, { ...base, INSIGHTS_FOR_ALL: "1" }, { ...base, INSIGHTS_REVIEW_TENANTS: "t1" }]) {
      for (const facts of [ws(), ws("t2"), ws("t1", true)]) {
        for (const unset of [{}, { FACEBOOK_LOGIN_CONFIG_ID_BUSINESS: "  " }]) {
          expect(facebookLoginChoice(facts, { ...env, ...switches, ...unset })).toEqual(facebookLoginChoice(facts, env));
          expect(insightsConfigPossible(facts.tenantId, { ...env, ...switches, ...unset })).toBe(insightsConfigPossible(facts.tenantId, env));
        }
      }
    }
  });

  it("is used for a listed workspace only, with both permissions, and needs no test-code lookup", () => {
    const env = { ...business, BUSINESS_REVIEW_TENANTS: " t9 , t1" };
    expect(facebookLoginChoice(ws(), env)).toEqual(picked);
    expect(facebookLoginChoice(ws("t2"), env).configId).toBe("cfg-main");
    expect(insightsConfigPossible("t1", env)).toBe(false);
    expect(insightsConfigPossible("t2", env)).toBe(true);
  });

  it("is not opened by a test code or by the insights switches", () => {
    expect(facebookLoginChoice(ws("t1", true), business).configId).toBe("cfg-insights");
    expect(facebookLoginChoice(ws(), { ...business, INSIGHTS_FOR_ALL: "1", INSIGHTS_REVIEW_TENANTS: "t1" }).configId).toBe("cfg-insights");
  });

  it("goes to everybody with BUSINESS_FOR_ALL=1", () => {
    expect(facebookLoginChoice(ws("anyone"), { ...business, BUSINESS_FOR_ALL: "1" })).toEqual(picked);
    expect(facebookLoginChoice(ws("anyone"), { ...business, BUSINESS_FOR_ALL: "0" }).configId).toBe("cfg-main");
  });
});

describe("the authorize URL", () => {
  const KEYS = ["FACEBOOK_APP_ID", "FACEBOOK_LOGIN_CONFIG_ID", "FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS", "FACEBOOK_LOGIN_CONFIG_ID_BUSINESS", "BUSINESS_REVIEW_TENANTS", "BUSINESS_FOR_ALL", "INSIGHTS_REVIEW_TENANTS", "INSIGHTS_FOR_ALL"];
  const params = async () => new URL(await buildAuthorizeUrl("META_FACEBOOK", "t1", "/app/settings", "u1")).searchParams;

  beforeEach(() => {
    for (const k of KEYS) vi.stubEnv(k, "");
    vi.stubEnv("FACEBOOK_APP_ID", "app1");
    vi.stubEnv("FACEBOOK_LOGIN_CONFIG_ID", "cfg-main");
    vi.stubEnv("FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS", "cfg-insights");
    vi.stubEnv("INSIGHTS_FOR_ALL", "1");
    db.oAuthState.create.mockResolvedValue({});
  });
  afterEach(() => void vi.unstubAllEnvs());

  it("is today's while the business id is unset, whatever the switches say", async () => {
    vi.stubEnv("BUSINESS_REVIEW_TENANTS", "t1");
    vi.stubEnv("BUSINESS_FOR_ALL", "1");
    const p = await params();
    expect(p.get("config_id")).toBe("cfg-insights");
    expect(p.get("scope")).not.toContain("business_management");
  });

  it("carries the business config and both permissions for a listed workspace", async () => {
    vi.stubEnv("FACEBOOK_LOGIN_CONFIG_ID_BUSINESS", "cfg-business");
    expect((await params()).get("config_id")).toBe("cfg-insights");
    vi.stubEnv("BUSINESS_REVIEW_TENANTS", "t1");
    const p = await params();
    expect(p.get("config_id")).toBe("cfg-business");
    expect(p.get("scope")?.split(",")).toEqual(expect.arrayContaining(["pages_show_list", "read_insights", "business_management"]));
  });
});
