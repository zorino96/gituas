import { describe, expect, it } from "vitest";

import { providerErrorCode } from "@/lib/oauth/callback-error";

describe("providerErrorCode", () => {
  it("maps the whitelisted provider words", () => {
    expect(providerErrorCode("tiktok", "access_denied", {})).toBe("access_denied");
    expect(providerErrorCode("tiktok", "user_cancelled", {})).toBe("access_denied");
    expect(providerErrorCode("tiktok", "invalid_scope", {})).toBe("scope_not_authorized");
  });
  it("unknown TikTok errors are tiktok_soon only while the sandbox app is on", () => {
    expect(providerErrorCode("tiktok", "client_key", { TIKTOK_SANDBOX: "1" })).toBe("tiktok_soon");
    expect(providerErrorCode("tiktok", "client_key", { TIKTOK_SANDBOX: "0" })).toBe("oauth_failed");
    expect(providerErrorCode("tiktok", "client_key", {})).toBe("oauth_failed");
  });
  it("never forwards provider text, and other providers stay generic", () => {
    expect(providerErrorCode("youtube", "<script>x</script>", { TIKTOK_SANDBOX: "1" })).toBe("oauth_failed");
    expect(providerErrorCode("tiktok", "<b>x</b>", {})).toBe("oauth_failed");
  });
});
