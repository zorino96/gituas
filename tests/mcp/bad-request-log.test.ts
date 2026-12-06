import { afterEach, describe, expect, it, vi } from "vitest";

// handleMcp on its own: the tool list is empty, so nothing reaches the database.
vi.mock("@/lib/mcp/tools", () => ({ mcpTools: [] }));

import { handleMcp } from "@/lib/mcp/server";
import type { McpAuth } from "@/lib/mcp/auth";

const TOKEN = "gat_secret_token_987654";
const auth = { id: "k1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: "read" } as unknown as McpAuth;

function post(body: string) {
  return new Request("https://gituas.com/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${TOKEN}` },
    body,
  });
}

afterEach(() => vi.restoreAllMocks());

describe("handleMcp 400 logging", () => {
  it("logs one line with the reason and no token or body for a malformed body", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await handleMcp(post('{"jsonrpc":"2.0","id":1,"method":"tools/list"'), auth);
    expect(res.status).toBe(400);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(line.startsWith("mcp 400: ")).toBe(true);
    expect(line).toContain("method=none");
    expect(line).not.toContain(TOKEN);
    expect(line).not.toContain("tools/list");
    expect(line.includes("\n")).toBe(false);
  });

  it("names the JSON-RPC method when the body parses", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Parses as JSON but is not a JSON-RPC message, so the transport rejects it with 400.
    const res = await handleMcp(post('{"foo":"bar","method":"tools/list"}'), auth);
    expect(res.status).toBe(400);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("method=tools/list");
    expect(String(warn.mock.calls[0][0])).not.toContain(TOKEN);
  });
});
