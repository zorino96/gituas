import { beforeEach, describe, expect, it, vi } from "vitest";

import { pkceS256Challenge } from "@/lib/mcp/tokens";

const h = vi.hoisted(() => ({
  client: { name: "Claude", redirectUris: ["https://claude.ai/cb", "myapp://cb"] } as { name: string; redirectUris: string[] } | null,
  userId: "u1" as string | null,
  role: "OWNER",
  issued: [] as Record<string, unknown>[],
  revoked: [] as Record<string, unknown>[],
  keys: 0,
  created: [] as Record<string, unknown>[],
}));

vi.mock("@/auth", () => ({ auth: async () => (h.userId ? { user: { id: h.userId } } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", kind: "MERCHANT", role: h.role }) }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpClient: { findUnique: async ({ where }: { where: { clientId: string } }) => (h.client ? { ...h.client, clientId: where.clientId } : null) },
    membership: { findFirst: async () => ({ role: h.role }) },
    mcpAuthCode: { create: async ({ data }: { data: Record<string, unknown> }) => { h.issued.push(data); return data; } },
    mcpGrant: { updateMany: async (a: Record<string, unknown>) => { h.revoked.push(a); return { count: 1 }; } },
    mcpApiKey: {
      count: async () => h.keys,
      create: async ({ data }: { data: Record<string, unknown> }) => { h.created.push(data); return { id: "k1", name: data.name, prefix: data.prefix }; },
      updateMany: async () => ({ count: 1 }),
    },
  },
}));

import { decideAction } from "@/app/mcp-oauth/authorize/actions";
import { createKeyAction, disconnectAppAction } from "@/app/app/settings/mcp-actions";
import { parseAuthorize, returnUrl } from "@/lib/mcp/consent";

const challenge = pkceS256Challenge("v".repeat(50));
const fields = { client_id: "gc_x", redirect_uri: "https://claude.ai/cb", code_challenge: challenge, scope: "read post", state: "s t&1" };

beforeEach(() => {
  h.client = { name: "Claude", redirectUris: ["https://claude.ai/cb", "myapp://cb"] };
  h.userId = "u1"; h.role = "OWNER"; h.issued.length = 0; h.revoked.length = 0; h.created.length = 0; h.keys = 0;
  process.env.MCP_ENABLED = "1"; delete process.env.MCP_TENANTS;
});

describe("authorize request", () => {
  const base = { ...fields, response_type: "code", code_challenge_method: "S256" };
  it("accepts a registered client and redirect", async () => {
    expect((await parseAuthorize(base))?.scopes).toEqual(["read", "post"]);
  });
  it("rejects unknown client, unregistered redirect, plain PKCE, missing challenge, bad scope, wrong resource", async () => {
    h.client = null;
    expect(await parseAuthorize(base)).toBeNull();
    h.client = { name: "Claude", redirectUris: ["https://claude.ai/cb"] };
    expect(await parseAuthorize({ ...base, redirect_uri: "https://evil.example/cb" })).toBeNull();
    expect(await parseAuthorize({ ...base, code_challenge_method: "plain" })).toBeNull();
    expect(await parseAuthorize({ ...base, code_challenge: "" })).toBeNull();
    expect(await parseAuthorize({ ...base, scope: "read billing" })).toBeNull();
    expect(await parseAuthorize({ ...base, resource: "https://other.example/mcp" })).toBeNull();
  });
  it("accepts the resource as the server address or the bare site address, and OpenID scopes next to ours", async () => {
    for (const resource of ["https://gituas.com/mcp", "https://gituas.com/mcp/", "https://gituas.com"]) {
      expect(await parseAuthorize({ ...base, resource }), resource).not.toBeNull();
    }
    expect((await parseAuthorize({ ...base, scope: "openid profile read" }))?.scopes).toEqual(["read"]);
    expect((await parseAuthorize({ ...base, scope: "openid" }))?.scopes).toEqual(["read", "post", "reply", "message"]);
    expect(await parseAuthorize({ ...base, resource: "https://gituas.com.evil.example/mcp" })).toBeNull();
  });
  it("names the issuer on every return address (RFC 9207)", () => {
    expect(new URL(returnUrl("https://chatgpt.com/connector_platform_oauth_redirect", { code: "c", state: "s" })).searchParams.get("iss")).toBe("https://gituas.com");
    expect(new URL(returnUrl("myapp://cb", { error: "access_denied" })).searchParams.get("iss")).toBe("https://gituas.com");
  });
  it("encodes state when building the return address", () => {
    const u = new URL(returnUrl("myapp://cb", { code: "abc", state: "s t&1" }));
    expect(u.searchParams.get("state")).toBe("s t&1");
    expect(u.searchParams.get("code")).toBe("abc");
  });
});

describe("Allow / Deny", () => {
  it("Deny returns error=access_denied with state and issues no code", async () => {
    const r = await decideAction(fields, "t1", false);
    expect(r.ok && new URL(r.url).searchParams.get("error")).toBe("access_denied");
    expect(r.ok && new URL(r.url).searchParams.get("state")).toBe("s t&1");
    expect(h.issued).toHaveLength(0);
  });
  it("Allow issues one code bound to the user and workspace and returns it with state", async () => {
    const r = await decideAction(fields, "t1", true);
    expect(r.ok && new URL(r.url).searchParams.get("code")).toBeTruthy();
    expect(h.issued).toHaveLength(1);
    expect(h.issued[0]).toMatchObject({ userId: "u1", tenantId: "t1", clientId: "gc_x", redirectUri: "https://claude.ai/cb" });
  });
  it("never redirects for a bad redirect, a signed-out person, a wrong role or MCP off", async () => {
    expect((await decideAction({ ...fields, redirect_uri: "https://evil.example/cb" }, "t1", false)).ok).toBe(false);
    h.userId = null;
    expect((await decideAction(fields, "t1", true)).ok).toBe(false);
    h.userId = "u1"; h.role = "VIEWER";
    expect((await decideAction(fields, "t1", true)).ok).toBe(false);
    h.role = "OWNER"; delete process.env.MCP_ENABLED;
    expect((await decideAction(fields, "t1", true)).ok).toBe(false);
    expect(h.issued).toHaveLength(0);
  });
});

describe("Settings actions", () => {
  it("Disconnect revokes every live grant of that app in this workspace only", async () => {
    expect((await disconnectAppAction("gc_x")).ok).toBe(true);
    expect(h.revoked[0]).toMatchObject({ where: { tenantId: "t1", clientId: "gc_x", revokedAt: null } });
  });
  it("a key is created once with only its hash stored, and the fifth key is the last", async () => {
    const r = await createKeyAction("My tool");
    expect(r.ok && r.key.startsWith("gk_")).toBe(true);
    expect(JSON.stringify(h.created[0])).not.toContain(r.ok ? r.key : "never");
    h.keys = 5;
    expect(await createKeyAction("x")).toEqual({ ok: false, error: "limit" });
  });
  it("a role that may not configure changes nothing", async () => {
    h.role = "VIEWER";
    expect((await disconnectAppAction("gc_x")).ok).toBe(false);
    expect((await createKeyAction("x")).ok).toBe(false);
  });
});
