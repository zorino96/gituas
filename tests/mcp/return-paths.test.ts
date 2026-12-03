import { describe, expect, it } from "vitest";

import { isOwnReturnPath, oauthReturnTo, returnsToWorkspace } from "@/lib/oauth/return-to";

// The hub link page and the consent page must survive a platform round trip (also the Facebook "pick a Page" step).
describe("connect return paths", () => {
  it("returns to the in-chat connect hub with its token, so several platforms can be added", () => {
    const hub = "/mcp-link/connect?t=abc_DEF-123.xyz";
    expect(oauthReturnTo(hub)).toBe(hub);
    expect(returnsToWorkspace(hub)).toBe(true);
  });
  it("still refuses look-alikes and other hosts", () => {
    for (const bad of ["/mcp-link/connectX?t=1", "/mcp-link/upload?t=1", "//evil.example/mcp-link/connect", "/mcp-link/connect/../x"]) {
      expect(oauthReturnTo(bad)).toBe("/app/settings");
    }
  });
  it("isOwnReturnPath accepts the consent page and hub (pathname only) for the Facebook page choice", () => {
    for (const ok of ["/mcp-oauth/authorize", "/mcp-link/connect", "/app/settings", "/newsroom/x", "/dashboard"]) expect(isOwnReturnPath(ok)).toBe(true);
    for (const bad of ["/mcp-oauth/authorized", "/login", "/connect/facebook", "//x"]) expect(isOwnReturnPath(bad)).toBe(false);
  });
});
