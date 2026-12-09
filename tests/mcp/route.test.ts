import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sha256hex } from "@/lib/mcp/tokens";

// The /mcp route end to end over the real SDK transport, with an in-memory stand-in for the three tables auth reads.
type Row = Record<string, any>;
const h = vi.hoisted(() => ({ grants: [] as Row[], keys: [] as Row[], memberships: [] as Row[], seenActors: [] as unknown[] }));

vi.mock("@/lib/db", () => ({
  db: {
    mcpGrant: {
      findUnique: async ({ where }: { where: Row }) => h.grants.find((g) => g.accessHash === where.accessHash) ?? null,
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(h.grants.find((g) => g.id === where.id) ?? {}, data),
    },
    mcpApiKey: {
      findUnique: async ({ where }: { where: Row }) => h.keys.find((k) => k.keyHash === where.keyHash) ?? null,
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(h.keys.find((k) => k.id === where.id) ?? {}, data),
    },
    membership: {
      findFirst: async ({ where }: { where: Row }) => h.memberships.find((m) => m.userId === where.userId && m.tenantId === where.tenantId) ?? null,
    },
  },
}));

vi.mock("@/lib/mcp/tools", async () => {
  const { currentActor } = await import("@/lib/mcp/actor");
  return {
    mcpTools: [
      {
        name: "echo_read", title: "Echo", description: "Reads.", scope: "read", inputSchema: { text: z.string() },
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        run: async (a: Record<string, unknown>) => { h.seenActors.push(currentActor()); return { text: `echo ${String(a.text)}` }; },
      },
      {
        name: "echo_post", title: "Echo post", description: "Posts.", scope: "post", inputSchema: {},
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        run: async () => ({ text: "posted" }),
      },
    ],
  };
});

import { POST, GET, DELETE } from "@/app/mcp/route";
import { resetRateForTests } from "@/lib/mcp/rate";

const future = new Date(Date.now() + 3_600_000);
const past = new Date(Date.now() - 1000);

function grant(token: string, o: Row = {}) {
  h.grants.push({ id: `g_${token}`, accessHash: sha256hex(token), userId: "u1", tenantId: "t1", scopes: "read", accessExpiresAt: future, revokedAt: null, ...o });
}

function call(body: unknown, headers: Record<string, string> = {}) {
  return POST(new Request("https://gituas.com/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  }));
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const rpc = (method: string, params: unknown = {}, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const INIT = rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });

beforeEach(() => {
  h.grants.length = 0; h.keys.length = 0; h.memberships.length = 0; h.seenActors.length = 0;
  h.memberships.push({ userId: "u1", tenantId: "t1", role: "OWNER", tenant: { kind: "MERCHANT" } });
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  resetRateForTests();
});

describe("/mcp", () => {
  it("is 404 unless MCP_ENABLED=1", async () => {
    grant("gat_ok_token_1");
    delete process.env.MCP_ENABLED;
    expect((await call(INIT, bearer("gat_ok_token_1"))).status).toBe(404);
    expect((await GET(new Request("https://gituas.com/mcp"))).status).toBe(404);
    process.env.MCP_ENABLED = "0";
    expect((await call(INIT, bearer("gat_ok_token_1"))).status).toBe(404);
  });

  it("answers 401 with the resource_metadata header when there is no token, and ignores cookies", async () => {
    const r = await call(INIT, { cookie: "authjs.session-token=abc; gituas_ws=t1" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe('Bearer resource_metadata="https://gituas.com/.well-known/oauth-protected-resource"');
    expect((await call(INIT, { authorization: "Basic abcdefgh" })).status).toBe(401);
  });

  it("rejects unknown, expired, revoked and wrong-kind tokens", async () => {
    grant("gat_expired_1", { accessExpiresAt: past });
    grant("gat_revoked_1", { revokedAt: new Date() });
    grant("gat_good_token", { refreshHash: sha256hex("grt_refresh_1") });
    for (const t of ["gat_unknown_1", "gat_expired_1", "gat_revoked_1", "grt_refresh_1", "random_other_1", "gk_not_a_key_1"]) {
      expect((await call(INIT, bearer(t))).status, t).toBe(401);
    }
    expect((await call(INIT, bearer("gat_good_token"))).status).toBe(200);
  });

  it("checks API keys: expiry, revoke, and a gk_ value never works as an OAuth token", async () => {
    h.keys.push({ id: "k1", keyHash: sha256hex("gk_goodkey_1"), userId: "u1", tenantId: "t1", scopes: "read", expiresAt: null, revokedAt: null });
    h.keys.push({ id: "k2", keyHash: sha256hex("gk_oldkey_1"), userId: "u1", tenantId: "t1", scopes: "read", expiresAt: past, revokedAt: null });
    h.keys.push({ id: "k3", keyHash: sha256hex("gk_gonekey_1"), userId: "u1", tenantId: "t1", scopes: "read", expiresAt: null, revokedAt: new Date() });
    expect((await call(INIT, bearer("gk_goodkey_1"))).status).toBe(200);
    expect((await call(INIT, bearer("gk_oldkey_1"))).status).toBe(401);
    expect((await call(INIT, bearer("gk_gonekey_1"))).status).toBe(401);
    grant("gat_real_1");
    h.grants[0].accessHash = sha256hex("gk_swapped_1");
    expect((await call(INIT, bearer("gk_swapped_1"))).status).toBe(401);
  });

  it("re-reads Membership: removed, demoted, or news-desk callers lose access", async () => {
    grant("gat_member_1");
    h.memberships[0].role = "MEMBER";
    expect((await call(INIT, bearer("gat_member_1"))).status).toBe(401);
    h.memberships[0].role = "OWNER";
    h.memberships[0].tenant.kind = "NEWS";
    expect((await call(INIT, bearer("gat_member_1"))).status).toBe(401);
    h.memberships.length = 0;
    expect((await call(INIT, bearer("gat_member_1"))).status).toBe(401);
  });

  it("initialize and tools/list work and list only tools the scopes allow", async () => {
    grant("gat_read_only");
    const init = await call(INIT, bearer("gat_read_only"));
    const initBody = await init.json();
    expect(initBody.result.serverInfo.name).toBe("gituas");
    const list = await (await call(rpc("tools/list", {}, 2), bearer("gat_read_only"))).json();
    expect(list.result.tools.map((t: any) => t.name)).toEqual(["echo_read"]);
    expect(list.result.tools[0].annotations.readOnlyHint).toBe(true);

    grant("gat_read_post", { scopes: "read post" });
    const both = await (await call(rpc("tools/list", {}, 3), bearer("gat_read_post"))).json();
    expect(both.result.tools.map((t: any) => t.name).sort()).toEqual(["echo_post", "echo_read"]);
  });

  it("a scope the token lacks cannot be called", async () => {
    grant("gat_read_only");
    const r = await (await call(rpc("tools/call", { name: "echo_post", arguments: {} }, 4), bearer("gat_read_only"))).json();
    expect(r.result?.isError ?? !!r.error).toBeTruthy();
  });

  it("runs a tool as the token's person and workspace (never without an actor)", async () => {
    grant("gat_read_only");
    const r = await (await call(rpc("tools/call", { name: "echo_read", arguments: { text: "hi" } }, 5), bearer("gat_read_only"))).json();
    expect(r.result.content[0].text).toBe("echo hi");
    expect(h.seenActors).toEqual([{ userId: "u1", tenantId: "t1" }]);
  });

  it("limits to 60 calls a minute per token", async () => {
    grant("gat_busy_token");
    for (let i = 0; i < 60; i++) expect((await call(rpc("tools/list", {}, i + 10), bearer("gat_busy_token"))).status).toBe(200);
    const r = await call(rpc("tools/list", {}, 99), bearer("gat_busy_token"));
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    grant("gat_other_token");
    expect((await call(INIT, bearer("gat_other_token"))).status).toBe(200);
  });

  it("MCP_TENANTS limits the first test to named workspaces", async () => {
    grant("gat_read_only");
    process.env.MCP_TENANTS = "t9, t8";
    expect((await call(INIT, bearer("gat_read_only"))).status).toBe(404);
    process.env.MCP_TENANTS = "t9, t1";
    expect((await call(INIT, bearer("gat_read_only"))).status).toBe(200);
  });

  it("GET is 405 and DELETE is ok on a stateless server", async () => {
    expect((await GET(new Request("https://gituas.com/mcp"))).status).toBe(405);
    expect((await DELETE()).status).toBe(200);
  });

  it("never echoes the token", async () => {
    grant("gat_secret_value_1");
    const r = await call(INIT, bearer("gat_secret_value_1"));
    expect(JSON.stringify(await r.json())).not.toContain("gat_secret_value_1");
  });
});
