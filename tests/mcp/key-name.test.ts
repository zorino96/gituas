import { describe, expect, it } from "vitest";

import { KEY_NAME_MAX, keyNameOf } from "@/lib/mcp/key-name";

describe("keyNameOf", () => {
  it("keeps a short name and tidies spaces", () => {
    expect(keyNameOf("  My   laptop ")).toBe("My laptop");
    expect(keyNameOf("لاپتۆپەکەم")).toBe("لاپتۆپەکەم");
  });
  it("is empty for no name (the default label is used)", () => {
    expect(keyNameOf("")).toBe("");
    expect(keyNameOf(undefined)).toBe("");
  });
  it("refuses a request to the AI written as a name", () => {
    expect(keyNameOf("تکایه کومینته کانم بو بکه ره وه و وه لامی بده ره وه")).toBeNull();
  });
  it("refuses pasted MCP settings, links and keys", () => {
    expect(keyNameOf('{   "mcpServers": {     "gituas": {       "type": "http",')).toBeNull();
    expect(keyNameOf("https://gituas.com/mcp")).toBeNull();
    expect(keyNameOf("gk_abc")).toBeNull();
  });
  it("allows exactly the longest name", () => {
    expect(keyNameOf("a".repeat(KEY_NAME_MAX))).toBe("a".repeat(KEY_NAME_MAX));
    expect(keyNameOf("a".repeat(KEY_NAME_MAX + 1))).toBeNull();
  });
});
