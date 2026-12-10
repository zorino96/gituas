import { describe, expect, it } from "vitest";

import { imitatedBrand } from "@/lib/mcp/client-trust";

describe("imitatedBrand", () => {
  it("flags a known brand name returning to a foreign host", () => {
    expect(imitatedBrand("Claude", "https://evil.example/cb")).toBe("Claude");
    expect(imitatedBrand("ChatGPT Plus", "https://claude.ai/cb")).toBe("ChatGPT");
    expect(imitatedBrand("Gemini", "https://notgemini.google.com.evil.example/cb")).toBe("Gemini");
    expect(imitatedBrand("Cursor", "https://cursor.com.evil.example/cb")).toBe("Cursor");
  });
  it("accepts the brand's own hosts, subdomains and loopback", () => {
    expect(imitatedBrand("Claude", "https://claude.ai/api/mcp/auth_callback")).toBeNull();
    expect(imitatedBrand("Claude", "https://api.anthropic.com/cb")).toBeNull();
    expect(imitatedBrand("ChatGPT", "https://chatgpt.com/connector_platform_oauth_redirect")).toBeNull();
    expect(imitatedBrand("Gemini", "https://gemini.google.com/cb")).toBeNull();
    expect(imitatedBrand("Cursor", "cursor://anysphere.cursor-retrieval/oauth/callback")).toBeNull();
    expect(imitatedBrand("Claude Code", "http://localhost:54321/callback")).toBeNull();
    expect(imitatedBrand("Claude", "http://127.0.0.1:3000/cb")).toBeNull();
  });
  it("does not flag unrelated app names", () => {
    expect(imitatedBrand("My Shop Bot", "https://evil.example/cb")).toBeNull();
  });
});
