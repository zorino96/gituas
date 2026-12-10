import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "@/lib/mcp/server";
const pinned = JSON.parse(readFileSync("tests/tools/fixtures/mcp-surface.json", "utf8")) as any[];
it("serves the pinned arguments through the real MCP server (tools/list), key order aside", async () => {
  const server = buildServer({ kind: "key", id: "i", userId: "u", tenantId: "t", scopes: ["read", "post", "reply", "message"], role: "OWNER" } as any);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "x", version: "1" });
  await Promise.all([server.connect(b), c.connect(a)]);
  const { tools } = await c.listTools();

  let n = 0;
  for (const p of pinned) { const t = tools.find((x) => x.name === p.name); if (!t) continue; n++; expect(t.inputSchema, p.name).toEqual(p.input); }
  expect(n).toBe(pinned.length);
});
