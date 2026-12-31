import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/mcp/tools", () => ({ mcpTools: [] }));

import { handleModern, isModernRequest } from "@/lib/mcp/modern";
import type { McpAuth } from "@/lib/mcp/auth";

const TOKEN = "gat_secret_token_987654";
const auth = { id: "k1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: "read" } as unknown as McpAuth;
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://gituas.com/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${TOKEN}`, "mcp-protocol-version": "2026-07-28", ...headers },
    body,
  });

afterEach(() => vi.restoreAllMocks());

describe("a request of the 2026-07-28 revision that is turned back", () => {
  it("logs one line with the reason, and never the body, a header or the token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const req = post('{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"note":"private words"}}', { "mcp-method": "secret-header-words" });
    expect(await isModernRequest(req)).toBe(true);
    const res = await handleModern(req, auth);
    expect(res.status).toBe(400);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("mcp 400 (2026-07-28)"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^mcp 400 \(2026-07-28\): -\d+ \S/);
    for (const hidden of [TOKEN, "private words", "secret-header-words", "\n"]) expect(lines[0]).not.toContain(hidden);
  });
});
