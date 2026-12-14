import { describe, expect, it } from "vitest";

import { antigravitySnippet, claudeCodeCommand, cursorLink, jsonSnippet, opencodeCommand, jsonSnippetWithKey, MCP_URL, vscodeLink } from "@/lib/mcp/connect-links";

describe("connect links", () => {
  it("builds the Cursor deeplink with base64 of {url}", () => {
    const link = cursorLink();
    const u = new URL(link);
    expect(link.startsWith("cursor://anysphere.cursor-deeplink/mcp/install?")).toBe(true);
    expect(u.searchParams.get("name")).toBe("gituas");
    const cfg = Buffer.from(u.searchParams.get("config")!, "base64").toString("utf8");
    expect(JSON.parse(cfg)).toEqual({ url: MCP_URL });
    expect(cfg).toBe('{"url":"https://gituas.com/mcp"}');
  });

  it("builds the VS Code link with url-encoded JSON", () => {
    const link = vscodeLink();
    expect(link.startsWith("vscode:mcp/install?")).toBe(true);
    const raw = link.slice("vscode:mcp/install?".length);
    expect(raw).not.toMatch(/[{}":/ ]/);
    expect(JSON.parse(decodeURIComponent(raw))).toEqual({ name: "gituas", type: "http", url: MCP_URL });
  });

  it("gives the Claude Code command and JSON snippets", () => {
    expect(claudeCodeCommand()).toBe("claude mcp add --scope user --transport http gituas https://gituas.com/mcp");
    expect(opencodeCommand().split(String.fromCharCode(10))).toEqual(["opencode mcp add gituas --global --url https://gituas.com/mcp", "opencode mcp auth gituas"]);
    expect(JSON.parse(jsonSnippet()).mcpServers.gituas.url).toBe(MCP_URL);
    // Antigravity names the field serverUrl (https://antigravity.google/docs/mcp).
    expect(JSON.parse(antigravitySnippet())).toEqual({ mcpServers: { gituas: { serverUrl: MCP_URL } } });
    expect(JSON.parse(jsonSnippetWithKey()).mcpServers.gituas.headers.Authorization).toMatch(/^Bearer gk_/);
  });
});
