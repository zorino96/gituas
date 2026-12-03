import { beforeEach, describe, expect, it, vi } from "vitest";

// Remembered consent: a signed-in person who already allowed this exact app (client_id) with the same scopes, and has not revoked
// it, is not asked again; the code is issued by the same function the Allow button uses.

type Grant = { userId: string; clientId: string; tenantId: string; scopes: string; revokedAt: Date | null; createdAt: Date; refreshExpiresAt: Date };
const h = vi.hoisted(() => ({
  userId: "u1" as string | null,
  rows: [] as { tenantId: string; role: string; tenant: { name: string; kindChosen: boolean } }[],
  grants: [] as Grant[],
  issued: [] as Record<string, unknown>[],
  remembered: [] as string[],
  jar: new Map<string, string>(),
}));

vi.mock("@/auth", () => ({ auth: async () => (h.userId ? { user: { id: h.userId } } : null) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (h.jar.has(n) ? { name: n, value: h.jar.get(n) } : undefined),
    set: (n: string, v: string) => { h.jar.set(n, v); },
    delete: (o: { name: string }) => { h.jar.delete(o.name); },
  }),
}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("NEXT_REDIRECT"); } }));
vi.mock("@/app/app/data", () => ({
  rememberWorkspace: async (id: string) => { h.remembered.push(id); },
  currentWorkspace: async () => ({ id: "t1" }),
}));
vi.mock("@/lib/shop/ensure-shop", () => ({ ensureShop: async () => "x" }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpClient: {
      findUnique: async ({ where }: { where: { clientId: string } }) =>
        where.clientId === "gc_x" || where.clientId === "gc_other"
          ? { clientId: where.clientId, name: "OpenCode", redirectUris: ["http://127.0.0.1:19876/cb"] }
          : null,
    },
    membership: {
      findMany: async () => h.rows,
      findFirst: async ({ where }: { where: { tenantId: string } }) => {
        const r = h.rows.find((x) => x.tenantId === where.tenantId);
        return r ? { role: r.role, tenant: { kind: "MERCHANT" } } : null;
      },
    },
    mcpGrant: {
      findMany: async ({ where }: { where: { userId: string; clientId: string; revokedAt: null; refreshExpiresAt?: { gt: Date } } }) =>
        h.grants
          .filter((g) => g.userId === where.userId && g.clientId === where.clientId && g.revokedAt === where.revokedAt)
          .filter((g) => !where.refreshExpiresAt || g.refreshExpiresAt.getTime() > where.refreshExpiresAt.gt.getTime())
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    },
    mcpAuthCode: { create: async ({ data }: { data: Record<string, unknown> }) => { h.issued.push(data); return data; } },
  },
}));

import { rememberedConsentAction } from "@/app/mcp-oauth/authorize/actions";
import { parseAuthorize, rememberedWorkspaceId } from "@/lib/mcp/consent";
import { PENDING_COOKIE } from "@/lib/mcp/pending-consent";
import { pkceS256Challenge } from "@/lib/mcp/tokens";

const challenge = pkceS256Challenge("v".repeat(50));
const base: Record<string, string> = {
  client_id: "gc_x", redirect_uri: "http://127.0.0.1:19876/cb", code_challenge: challenge, scope: "read post", state: "st-1", resource: "https://gituas.com/mcp",
};
const row = (id: string) => ({ tenantId: id, role: "OWNER", tenant: { name: id, kindChosen: true } });
const grant = (o: Partial<Grant> = {}): Grant => ({
  userId: "u1", clientId: "gc_x", tenantId: "t1", scopes: "read post", revokedAt: null, createdAt: new Date("2026-12-01T10:00:00Z"),
  refreshExpiresAt: new Date(Date.now() + 20 * 24 * 3_600_000), ...o,
});

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret-123";
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  h.userId = "u1";
  h.rows = [row("t1")];
  h.grants = [];
  h.issued.length = 0; h.remembered.length = 0; h.jar.clear();
});

describe("rememberedConsentAction", () => {
  it("issues the code without asking when a live grant for the same client, scopes and workspace exists", async () => {
    h.grants = [grant()];
    const r = await rememberedConsentAction(base);
    expect(r.ok).toBe(true);
    expect(h.issued).toHaveLength(1);
    expect(h.issued[0]).toMatchObject({ clientId: "gc_x", userId: "u1", tenantId: "t1", redirectUri: base.redirect_uri, challenge, scopes: "read post" });
    if (r.ok) {
      const u = new URL(r.url);
      expect(u.origin + u.pathname).toBe("http://127.0.0.1:19876/cb");
      expect(u.searchParams.get("state")).toBe("st-1");
      expect(u.searchParams.get("code")).toBeTruthy();
      expect(u.searchParams.get("iss")).toBeTruthy();
    }
    expect(h.remembered).toEqual(["t1"]);
  });

  it("matches when spacing/order of scope differs", async () => {
    h.grants = [grant()];
    expect((await rememberedConsentAction({ ...base, scope: "  post   read " })).ok).toBe(true);
  });

  it("asks again once the grant's refresh token has run out (Settings no longer lists it, so it could not be revoked there)", async () => {
    h.grants = [grant({ createdAt: new Date("2025-01-01T00:00:00Z"), refreshExpiresAt: new Date(Date.now() - 1000) })];
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    expect(h.issued).toHaveLength(0);
  });

  it("asks again after the person revoked it in Settings", async () => {
    h.grants = [grant({ revokedAt: new Date() })];
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    expect(h.issued).toHaveLength(0);
  });

  it("asks again for a different client_id, even one with the same name", async () => {
    h.grants = [grant({ clientId: "gc_other" })];
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    expect(h.issued).toHaveLength(0);
  });

  it("asks again when the scopes differ (more, fewer or other)", async () => {
    h.grants = [grant({ scopes: "read" })];
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    h.grants = [grant({ scopes: "read post reply" })];
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    expect(await rememberedConsentAction({ ...base, scope: "read post reply message" })).toEqual({ ok: false });
    expect(h.issued).toHaveLength(0);
  });

  it("an empty scope means all scopes and matches a grant of all scopes", async () => {
    h.grants = [grant({ scopes: "read post reply message" })];
    expect((await rememberedConsentAction({ ...base, scope: "" })).ok).toBe(true);
  });

  it("never issues for a redirect address the client did not register", async () => {
    h.grants = [grant()];
    expect(await rememberedConsentAction({ ...base, redirect_uri: "https://evil.example/cb" })).toEqual({ ok: false });
    expect(await rememberedConsentAction({ ...base, redirect_uri: "http://127.0.0.1:19876/cb2" })).toEqual({ ok: false });
    expect(h.issued).toHaveLength(0);
  });

  it("never issues for an unknown client, a missing PKCE challenge, another user's grant or when signed out", async () => {
    h.grants = [grant()];
    expect(await rememberedConsentAction({ ...base, client_id: "gc_nobody" })).toEqual({ ok: false });
    expect(await rememberedConsentAction({ ...base, code_challenge: "short" })).toEqual({ ok: false });
    h.userId = "u2";
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    h.userId = null;
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    expect(h.issued).toHaveLength(0);
  });

  it("with several eligible workspaces never picks one silently (the picker is shown, as for one click)", async () => {
    h.rows = [row("t1"), row("t2"), row("t3")];
    h.grants = [
      grant({ tenantId: "t1", createdAt: new Date("2026-11-01T00:00:00Z") }),
      grant({ tenantId: "t3", createdAt: new Date("2026-12-02T00:00:00Z") }),
    ];
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
    expect(h.issued).toHaveLength(0);
    expect(h.remembered).toEqual([]);
  });

  it("ignores a workspace the person can no longer connect to", async () => {
    h.rows = [row("t1"), { tenantId: "t2", role: "VIEWER", tenant: { name: "t2", kindChosen: true } }];
    h.grants = [grant({ tenantId: "t2", createdAt: new Date("2026-12-03T00:00:00Z") }), grant({ tenantId: "t1" })];
    expect((await rememberedConsentAction(base)).ok).toBe(true);
    expect(h.issued[0]).toMatchObject({ tenantId: "t1" });
    h.issued.length = 0;
    h.grants = [grant({ tenantId: "t2" })];
    expect(await rememberedConsentAction(base)).toEqual({ ok: false });
  });

  it("uses up a leftover one-click cookie", async () => {
    h.grants = [grant()];
    h.jar.set(PENDING_COOKIE, "x");
    await rememberedConsentAction(base);
    expect(h.jar.has(PENDING_COOKIE)).toBe(false);
  });
});

describe("rememberedWorkspaceId (what the page asks before showing Allow)", () => {
  it("returns the workspace for a match and null otherwise", async () => {
    const req = await parseAuthorize({ ...base, response_type: "code", code_challenge_method: "S256" });
    expect(req).not.toBeNull();
    h.grants = [grant()];
    expect(await rememberedWorkspaceId(req!, "u1", [{ id: "t1" }])).toBe("t1");
    expect(await rememberedWorkspaceId(req!, "u1", [{ id: "t9" }])).toBeNull();
    expect(await rememberedWorkspaceId(req!, "u1", [])).toBeNull();
    expect(await rememberedWorkspaceId(req!, "u1", [{ id: "t1" }, { id: "t2" }])).toBeNull();
    h.grants = [grant({ revokedAt: new Date() })];
    expect(await rememberedWorkspaceId(req!, "u1", [{ id: "t1" }])).toBeNull();
  });
});
