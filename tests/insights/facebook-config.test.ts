import { describe, expect, it } from "vitest";

import { facebookLoginChoice, insightsConfigPossible, reviewTenants } from "@/lib/oauth/facebook-config";

const base = { FACEBOOK_LOGIN_CONFIG_ID: "cfg-main" };
const both = { ...base, FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS: "cfg-insights" };
const ws = (o: Partial<{ tenantId: string; unlimited: boolean; kind: string }> = {}) => ({ tenantId: "t1", unlimited: false, kind: "MERCHANT", ...o });

describe("which Facebook login config a connect uses", () => {
  it("keeps today's config for everybody when no insights config is set, even for a listed or test-code workspace", () => {
    const env = { ...base, INSIGHTS_REVIEW_TENANTS: "t1", INSIGHTS_FOR_ALL: "1" };
    expect(facebookLoginChoice(ws({ unlimited: true }), env)).toEqual({ configId: "cfg-main", extraScopes: [], insights: false });
  });

  it("gives an ordinary customer the main config and no read_insights", () => {
    expect(facebookLoginChoice(ws(), both)).toEqual({ configId: "cfg-main", extraScopes: [], insights: false });
  });

  it("gives a listed workspace the insights config and adds read_insights to the scope", () => {
    const env = { ...both, INSIGHTS_REVIEW_TENANTS: "x9, t1 ,t7" };
    expect(facebookLoginChoice(ws(), env)).toEqual({ configId: "cfg-insights", extraScopes: ["read_insights"], insights: true });
    expect(facebookLoginChoice(ws({ tenantId: "t2" }), env).configId).toBe("cfg-main");
  });

  it("gives a shop workspace that redeemed a test code the insights config, but never a news desk", () => {
    expect(facebookLoginChoice(ws({ unlimited: true }), both).configId).toBe("cfg-insights");
    expect(facebookLoginChoice(ws({ unlimited: true, kind: "NEWS" }), both).configId).toBe("cfg-main");
  });

  it("sends everybody to the insights config with INSIGHTS_FOR_ALL=1", () => {
    expect(facebookLoginChoice(ws(), { ...both, INSIGHTS_FOR_ALL: "1" })).toMatchObject({ configId: "cfg-insights", insights: true });
    expect(facebookLoginChoice(ws(), { ...both, INSIGHTS_FOR_ALL: "0" }).configId).toBe("cfg-main");
  });

  it("only looks the workspace up when the answer can matter", () => {
    expect(insightsConfigPossible("t1", base)).toBe(false);
    expect(insightsConfigPossible("t1", both)).toBe(true);
    expect(insightsConfigPossible("t1", { ...both, INSIGHTS_FOR_ALL: "1" })).toBe(false);
    expect(insightsConfigPossible("t1", { ...both, INSIGHTS_REVIEW_TENANTS: "t1" })).toBe(false);
    expect(reviewTenants({ INSIGHTS_REVIEW_TENANTS: " a,,b " })).toEqual(["a", "b"]);
  });
});
