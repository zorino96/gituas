import { describe, expect, it } from "vitest";
import {
  allScopesKnown, formatScopes, isValidRedirectUri, parseScopes, pkceS256Challenge, pkceS256Verify,
  randomToken, redirectUriRegistered, safeEqual, sha256hex, tokenMatchesHash,
} from "@/lib/mcp/tokens";

describe("mcp tokens", () => {
  it("makes unique 256-bit tokens with an optional prefix", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(a);
    expect(randomToken("gk_")).toMatch(/^gk_[A-Za-z0-9_-]{43}$/);
  });

  it("stores only a sha256 hex digest and matches in constant time", () => {
    const raw = randomToken();
    const h = sha256hex(raw);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(raw);
    expect(tokenMatchesHash(raw, h)).toBe(true);
    expect(tokenMatchesHash(raw + "x", h)).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });

  it("passes the RFC 7636 appendix B vector", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    expect(pkceS256Challenge(verifier)).toBe(challenge);
    expect(pkceS256Verify(verifier, challenge)).toBe(true);
  });

  it("rejects a wrong or malformed verifier", () => {
    const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    expect(pkceS256Verify("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXX", challenge)).toBe(false);
    expect(pkceS256Verify("short", challenge)).toBe(false);
    expect(pkceS256Verify("a".repeat(129), challenge)).toBe(false);
    expect(pkceS256Verify("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", "not-a-challenge")).toBe(false);
  });

  it("parses scopes to known ones in canonical order", () => {
    expect(parseScopes("message read bogus read")).toEqual(["read", "message"]);
    expect(formatScopes(["reply", "read"])).toBe("read reply");
    expect(parseScopes(null)).toEqual([]);
    expect(allScopesKnown("read post")).toBe(true);
    expect(allScopesKnown("read admin")).toBe(false);
  });

  it("validates redirect URIs", () => {
    for (const ok of [
      "https://claude.ai/api/mcp/auth_callback",
      "http://localhost:3000/cb",
      "http://127.0.0.1:8123/callback",
      "http://[::1]:9/cb",
      "claude://callback",
      "com.example.app:/cb",
    ]) expect(isValidRedirectUri(ok), ok).toBe(true);
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,x",
      "http://evil.com/cb",
      "http://localhost.evil.com/cb",
      "https://claude.ai/cb#frag",
      "https://user:pw@claude.ai/cb",
      "file:///etc/passwd",
      "/relative",
      "",
      "https://a.com/cb\n",
      "ab://x",
    ]) expect(isValidRedirectUri(bad), bad).toBe(false);
  });

  it("matches the registered redirect exactly", () => {
    const reg = ["https://claude.ai/cb"];
    expect(redirectUriRegistered("https://claude.ai/cb", reg)).toBe(true);
    expect(redirectUriRegistered("https://claude.ai/cb/", reg)).toBe(false);
    expect(redirectUriRegistered("https://claude.ai/cb?x=1", reg)).toBe(false);
    expect(redirectUriRegistered("https://claude.ai:8443/cb", reg)).toBe(false);
  });

  it("lets only the port of an address on the person's own computer differ", () => {
    const reg = ["http://127.0.0.1:4100/callback", "https://antigravity.google/oauth-callback"];
    expect(redirectUriRegistered("http://127.0.0.1:53219/callback", reg)).toBe(true);
    expect(redirectUriRegistered("https://antigravity.google/oauth-callback", reg)).toBe(true);
    for (const bad of ["http://127.0.0.1:53219/other", "http://localhost:53219/callback", "http://127.0.0.1.evil.com:4100/callback", "https://127.0.0.1:4100/callback", "http://127.0.0.1:4100/callback?x=1", "http://u@127.0.0.1:4100/callback"]) {
      expect(redirectUriRegistered(bad, reg), bad).toBe(false);
    }
  });
});
