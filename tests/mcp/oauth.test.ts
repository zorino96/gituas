import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

// The OAuth server over a small in-memory stand-in for the four tables it touches. What is tested is the part that is ours:
// binding, single use, expiry, rotation, reuse detection, and what the endpoints return.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  clients: [] as Row[], codes: [] as Row[], grants: [] as Row[], memberships: [] as Row[], regCount: new Map<string, number>(), seq: 0,
}));

const t = vi.hoisted(() => {
  type Row = Record<string, any>;
  const seqRef = { n: 0 };
const matches: (row: Row, where: Row) => boolean = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (k === "OR") return (v as Row[]).some((w) => matches(row, w));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("gte" in v) return row[k] >= v.gte;
      if ("in" in v) return (v.in as unknown[]).includes(row[k]);
      if ("not" in v) return row[k] !== v.not;
      return false;
    }
    if (v instanceof Date) return row[k] instanceof Date && row[k].getTime() === v.getTime();
    return row[k] === v;
  });
const table = (rows: Row[]) => ({
  create: async ({ data }: { data: Row }) => { const r = { id: `id${++seqRef.n}`, createdAt: new Date(), usedAt: null, revokedAt: null, lastUsedAt: null, ...data }; rows.push(r); return r; },
  findUnique: async ({ where }: { where: Row }) => rows.find((r) => matches(r, where)) ?? null,
  findFirst: async ({ where }: { where: Row }) => rows.find((r) => matches(r, where)) ?? null,
  findMany: async ({ where }: { where: Row }) => rows.filter((r) => matches(r, where)),
  update: async ({ where, data }: { where: Row; data: Row }) => { const r = rows.find((x) => matches(x, where)); if (!r) throw new Error("none"); Object.assign(r, data); return r; },
  updateMany: async ({ where, data }: { where: Row; data: Row }) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
});

  return { table, matches };
});
vi.mock("@/lib/db", () => {
  const db: Record<string, unknown> = { mcpClient: t.table(h.clients), mcpAuthCode: t.table(h.codes), mcpGrant: t.table(h.grants), membership: t.table(h.memberships) };
  db.$transaction = async (run: (tx: unknown) => Promise<unknown>) => run(db);
  return { db };
});
vi.mock("@/lib/ai/slots", () => ({
  takeDaily: async (scope: string, _m: string, wanted: number, cap: number) => {
    const n = (h.regCount.get(scope) ?? 0) + wanted;
    if (n > cap) return 0;
    h.regCount.set(scope, n);
    return wanted;
  },
}));

import { ACCESS_TTL_S, CODE_TTL_MS, OAuthError, REFRESH_GRACE_MS, authorizationServerMetadata, exchangeCode, issueCode, protectedResourceMetadata, refresh, registerClient, revokeToken } from "@/lib/mcp/oauth";
import { sha256hex } from "@/lib/mcp/tokens";
import { POST as tokenPost } from "@/app/api/mcp/oauth/token/route";
import { POST as registerPost } from "@/app/api/mcp/oauth/register/route";
import { POST as revokePost } from "@/app/api/mcp/oauth/revoke/route";
import { GET as asMeta } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as prMeta } from "@/app/.well-known/oauth-protected-resource/route";
import { GET as prMetaMcp } from "@/app/.well-known/oauth-protected-resource/mcp/route";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"; // RFC 7636 appendix B
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

async function newClient() {
  const reg = await registerClient({ client_name: "Claude", redirect_uris: [REDIRECT] }, "1.2.3.4");
  return reg.client_id;
}
async function codeFor(clientId: string, over: Partial<Parameters<typeof issueCode>[0]> = {}) {
  return issueCode({ clientId, redirectUri: REDIRECT, challenge: CHALLENGE, scope: "read post", userId: "u1", tenantId: "t1", ...over });
}
const form = (o: Record<string, string>) => new Request("https://gituas.com/x", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof OAuthError ? e.code : "crash"; } };

beforeEach(() => {
  process.env.MCP_ENABLED = "1";
  vi.useRealTimers();
  h.clients.length = h.codes.length = h.grants.length = h.memberships.length = 0;
  h.regCount.clear();
  h.memberships.push({ userId: "u1", tenantId: "t1", role: "OWNER" }, { userId: "u2", tenantId: "t1", role: "MEMBER" });
});

describe("metadata", () => {
  it("matches the design: S256 only, endpoints on gituas.com", async () => {
    const m = await (await asMeta()).json();
    expect(m.issuer).toBe("https://gituas.com");
    expect(m.code_challenge_methods_supported).toEqual(["S256"]);
    expect(m.response_types_supported).toEqual(["code"]);
    expect(m.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    expect(m.token_endpoint).toBe("https://gituas.com/api/mcp/oauth/token");
    expect(m.registration_endpoint).toBe("https://gituas.com/api/mcp/oauth/register");
    expect(m.revocation_endpoint).toBe("https://gituas.com/api/mcp/oauth/revoke");
    expect(m.authorization_endpoint).toBe("https://gituas.com/mcp-oauth/authorize");
    expect(m.token_endpoint_auth_methods_supported).toEqual(["none", "client_secret_post"]);
    expect(authorizationServerMetadata().scopes_supported).toEqual(["read", "post", "reply", "message"]);
  });
  it("names the issuer in authorization responses (RFC 9207) and serves the /mcp path form", async () => {
    const m = await (await asMeta()).json();
    expect(m.authorization_response_iss_parameter_supported).toBe(true);
    const { GET: asMetaMcp, OPTIONS } = await import("@/app/.well-known/oauth-authorization-server/mcp/route");
    expect(await (await asMetaMcp()).json()).toEqual(m);
    expect((await OPTIONS()).headers.get("access-control-allow-origin")).toBe("*");
  });
  it("describes the protected resource on both paths", async () => {
    for (const get of [prMeta, prMetaMcp]) {
      const r = await get();
      expect(r.headers.get("access-control-allow-origin")).toBe("*");
      const m = await r.json();
      expect(m.resource).toBe("https://gituas.com/mcp");
      expect(m.authorization_servers).toEqual(["https://gituas.com"]);
    }
    expect(protectedResourceMetadata().scopes_supported).toContain("message");
  });
});

describe("register", () => {
  it("registers a public client and stores only what it needs", async () => {
    const r = await registerPost(new Request("https://gituas.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "<b>Claude</b>", redirect_uris: [REDIRECT, "http://localhost:3000/cb"] }) }));
    expect(r.status).toBe(201);
    const b = await r.json();
    expect(b.client_id).toMatch(/^gc_/);
    expect(b.token_endpoint_auth_method).toBe("none");
    expect(b.client_name).toBe("bClaude/b");
    expect(b.client_secret).toBeUndefined();
  });
  it("registers the redirect addresses ChatGPT and OpenCode use", async () => {
    for (const uris of [
      ["https://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com/connector/oauth/abc123", "https://platform.openai.com/apps-manage/oauth"],
      ["http://127.0.0.1:19876/mcp/oauth/callback", "http://localhost:8123/mcp/oauth/callback"],
    ]) {
      const r = await registerPost(new Request("https://gituas.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "App", redirect_uris: uris, token_endpoint_auth_method: "none", application_type: "web", scope: "read" }) }));
      expect(r.status).toBe(201);
      expect((await r.json()).redirect_uris).toEqual(uris);
    }
  });
  it("rejects bad redirect URIs with an OAuth error and no internals", async () => {
    for (const bad of [["javascript:alert(1)"], ["http://evil.com/cb"], ["https://a.com/cb#x"], [], "x", ["https://ok.com/cb", "data:text/html,1"]]) {
      const r = await registerPost(new Request("https://gituas.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: bad }) }));
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "invalid_redirect_uri", error_description: expect.any(String) });
    }
    expect(h.clients).toHaveLength(0);
  });
  it("is rate limited per caller", async () => {
    for (let i = 0; i < 20; i++) await registerClient({ redirect_uris: [REDIRECT] }, "9.9.9.9");
    expect(await code(registerClient({ redirect_uris: [REDIRECT] }, "9.9.9.9"))).toBe("rate_limited");
    expect(await code(registerClient({ redirect_uris: [REDIRECT] }, "8.8.8.8"))).toBe("ok");
  });
  it("is capped for all callers together, so rotating addresses does not help", async () => {
    for (let i = 0; i < 500; i++) await registerClient({ redirect_uris: [REDIRECT] }, `ip-${i}`);
    expect(await code(registerClient({ redirect_uris: [REDIRECT] }, "ip-fresh"))).toBe("rate_limited");
  });
});

describe("authorization code", () => {
  it("issues a hashed, 60 s code bound to client, redirect, challenge, user and workspace", async () => {
    const c = await newClient();
    const raw = await codeFor(c);
    expect(h.codes).toHaveLength(1);
    const row = h.codes[0];
    expect(row.codeHash).toBe(sha256hex(raw));
    expect(JSON.stringify(row)).not.toContain(raw);
    expect(row).toMatchObject({ clientId: c, userId: "u1", tenantId: "t1", redirectUri: REDIRECT, challenge: CHALLENGE, scopes: "read post" });
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(CODE_TTL_MS);
  });
  it("refuses an unregistered redirect, a missing challenge, unknown scopes and someone who is not a member", async () => {
    const c = await newClient();
    expect(await code(codeFor(c, { redirectUri: REDIRECT + "/" }))).toBe("invalid_request");
    expect(await code(codeFor(c, { challenge: "short" }))).toBe("invalid_request");
    expect(await code(codeFor(c, { scope: "read admin" }))).toBe("invalid_scope");
    expect(await code(codeFor(c, { userId: "nobody" }))).toBe("access_denied");
    expect(await code(codeFor("gc_nope"))).toBe("invalid_client");
    expect(h.codes).toHaveLength(0);
  });
  it("lets a staff member (the MEMBER role) connect an AI app: the tools they get are cut by role later", async () => {
    const c = await newClient();
    expect(typeof (await codeFor(c, { userId: "u2" }))).toBe("string");
  });
  it("ignores the OpenID scopes some apps add and defaults to every scope when only those are asked", async () => {
    const c = await newClient();
    await codeFor(c, { scope: "openid email profile offline_access read" });
    await codeFor(c, { scope: "openid" });
    expect(h.codes.map((x) => x.scopes)).toEqual(["read", "read post reply message"]);
  });
  it("defaults to every scope when none is asked", async () => {
    const c = await newClient();
    await codeFor(c, { scope: undefined });
    expect(h.codes[0].scopes).toBe("read post reply message");
  });
});

describe("token: authorization_code", () => {
  it("exchanges once with the right verifier and returns the standard shape", async () => {
    const c = await newClient();
    const raw = await codeFor(c);
    const r = await tokenPost(form({ grant_type: "authorization_code", client_id: c, code: raw, redirect_uri: REDIRECT, code_verifier: VERIFIER }));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const t = await r.json();
    expect(t).toMatchObject({ token_type: "Bearer", expires_in: ACCESS_TTL_S, scope: "read post" });
    expect(h.grants).toHaveLength(1);
    expect(h.grants[0]).toMatchObject({ clientId: c, userId: "u1", tenantId: "t1", accessHash: sha256hex(t.access_token), refreshHash: sha256hex(t.refresh_token) });
    expect(JSON.stringify(h.grants)).not.toContain(t.access_token);
    expect(JSON.stringify(h.grants)).not.toContain(t.refresh_token);
  });
  it("wrong verifier, wrong redirect, wrong client and expiry all give invalid_grant", async () => {
    const c = await newClient();
    const c2 = await newClient();
    const ex = (o: Partial<Parameters<typeof exchangeCode>[0]>, raw: string) => code(exchangeCode({ clientId: c, code: raw, redirectUri: REDIRECT, verifier: VERIFIER, ...o }));
    expect(await ex({ verifier: "x".repeat(43) }, await codeFor(c))).toBe("invalid_grant");
    expect(await ex({ redirectUri: "https://claude.ai/other" }, await codeFor(c))).toBe("invalid_grant");
    expect(await ex({ clientId: c2 }, await codeFor(c))).toBe("invalid_grant");
    expect(await ex({ code: "nonsense" }, "nonsense")).toBe("invalid_grant");
    const stale = await codeFor(c);
    h.codes[h.codes.length - 1].expiresAt = new Date(Date.now() - 1000);
    expect(await ex({}, stale)).toBe("invalid_grant");
    expect(h.grants).toHaveLength(0);
  });
  it("a code works once; replaying it revokes what it produced", async () => {
    const c = await newClient();
    const raw = await codeFor(c);
    const body = { grant_type: "authorization_code", client_id: c, code: raw, redirect_uri: REDIRECT, code_verifier: VERIFIER };
    expect((await tokenPost(form(body))).status).toBe(200);
    const again = await tokenPost(form(body));
    expect(again.status).toBe(400);
    expect((await again.json()).error).toBe("invalid_grant");
    expect(h.grants.every((g) => g.revokedAt)).toBe(true);
  });
  it("re-reads the membership at exchange: a member removed in the meantime gets nothing", async () => {
    const c = await newClient();
    const raw = await codeFor(c);
    h.memberships.length = 0;
    expect(await code(exchangeCode({ clientId: c, code: raw, redirectUri: REDIRECT, verifier: VERIFIER }))).toBe("invalid_grant");
    expect(h.grants).toHaveLength(0);
  });
  it("rejects unknown grant types and never leaks internals", async () => {
    const r = await tokenPost(form({ grant_type: "password", client_id: "x" }));
    expect(await r.json()).toEqual({ error: "unsupported_grant_type", error_description: expect.any(String) });
  });
});

describe("token: refresh rotation", () => {
  async function signedIn() {
    const c = await newClient();
    const t = await exchangeCode({ clientId: c, code: await codeFor(c), redirectUri: REDIRECT, verifier: VERIFIER });
    return { c, t };
  }
  it("rotates: new pair, old refresh dead, scopes and tenant carried over", async () => {
    const { c, t } = await signedIn();
    const t2 = await refresh({ clientId: c, refreshToken: t.refresh_token });
    expect(t2.refresh_token).not.toBe(t.refresh_token);
    expect(t2.access_token).not.toBe(t.access_token);
    expect(t2.scope).toBe("read post");
    expect(h.grants.at(-1)).toMatchObject({ tenantId: "t1", userId: "u1", revokedAt: null });
    expect(h.grants[0].revokedAt).toBeTruthy();
  });
  const later = () => vi.useFakeTimers({ now: Date.now() + REFRESH_GRACE_MS + 1000, toFake: ["Date"] });

  it("reuse of an old refresh token revokes the whole grant chain", async () => {
    const { c, t } = await signedIn();
    const t2 = await refresh({ clientId: c, refreshToken: t.refresh_token });
    later();
    const t3 = await refresh({ clientId: c, refreshToken: t2.refresh_token });
    expect(await code(refresh({ clientId: c, refreshToken: t.refresh_token }))).toBe("invalid_grant");
    expect(h.grants.every((g) => g.revokedAt)).toBe(true);
    expect(await code(refresh({ clientId: c, refreshToken: t3.refresh_token }))).toBe("invalid_grant");
  });
  it("the same token again at once (a lost answer) gets a new pair, and the connection stays", async () => {
    const { c, t } = await signedIn();
    await refresh({ clientId: c, refreshToken: t.refresh_token });
    const again = await refresh({ clientId: c, refreshToken: t.refresh_token });
    expect(h.grants.filter((g) => !g.revokedAt)).toHaveLength(2);
    expect(await code(refresh({ clientId: c, refreshToken: again.refresh_token }))).toBe("ok");
  });
  it("once one of two successors is used the other dies, so a copied token does not live on beside it", async () => {
    const { c, t } = await signedIn();
    const copied = await refresh({ clientId: c, refreshToken: t.refresh_token });
    const app = await refresh({ clientId: c, refreshToken: t.refresh_token });
    const next = await refresh({ clientId: c, refreshToken: copied.refresh_token });
    expect(h.grants.filter((g) => !g.revokedAt)).toHaveLength(1);
    // The other holder comes back with the dead one: two hold this connection, and it ends for both.
    expect(await code(refresh({ clientId: c, refreshToken: app.refresh_token }))).toBe("invalid_grant");
    expect(await code(refresh({ clientId: c, refreshToken: next.refresh_token }))).toBe("invalid_grant");
    expect(h.grants.every((g) => g.revokedAt)).toBe(true);
  });
  it("two refreshes at the same moment both succeed", async () => {
    const { c, t } = await signedIn();
    const both = await Promise.all([refresh({ clientId: c, refreshToken: t.refresh_token }), refresh({ clientId: c, refreshToken: t.refresh_token })]);
    expect(new Set(both.map((x) => x.refresh_token)).size).toBe(2);
  });
  it("the grace ends when the successor has been used, and after a few pairs", async () => {
    const { c, t } = await signedIn();
    const t2 = await refresh({ clientId: c, refreshToken: t.refresh_token });
    await refresh({ clientId: c, refreshToken: t2.refresh_token });
    expect(await code(refresh({ clientId: c, refreshToken: t.refresh_token }))).toBe("invalid_grant");
    expect(h.grants.every((g) => g.revokedAt)).toBe(true);
    const s2 = await signedIn();
    for (let n = 0; n < 3; n++) expect(await code(refresh({ clientId: s2.c, refreshToken: s2.t.refresh_token }))).toBe("ok");
    expect(await code(refresh({ clientId: s2.c, refreshToken: s2.t.refresh_token }))).toBe("invalid_grant");
  });
  it("gives no grace once the app was disconnected", async () => {
    const { c, t } = await signedIn();
    await refresh({ clientId: c, refreshToken: t.refresh_token });
    h.grants.forEach((g) => (g.revokedAt ??= new Date()));
    expect(await code(refresh({ clientId: c, refreshToken: t.refresh_token }))).toBe("invalid_grant");
    expect(h.grants.filter((g) => !g.revokedAt)).toHaveLength(0);
  });
  it("a late replay revokes its own chain, not a sign-in made since", async () => {
    const { c, t } = await signedIn();
    await refresh({ clientId: c, refreshToken: t.refresh_token });
    later();
    const fresh = await exchangeCode({ clientId: c, code: await codeFor(c), redirectUri: REDIRECT, verifier: VERIFIER });
    expect(await code(refresh({ clientId: c, refreshToken: t.refresh_token }))).toBe("invalid_grant");
    expect(await code(refresh({ clientId: c, refreshToken: fresh.refresh_token }))).toBe("ok");
  });
  it("refuses other clients, expired tokens and removed members", async () => {
    const { c, t } = await signedIn();
    expect(await code(refresh({ clientId: "gc_other", refreshToken: t.refresh_token }))).toBe("invalid_grant");
    h.memberships[0].role = "VIEWER";
    expect(await code(refresh({ clientId: c, refreshToken: t.refresh_token }))).toBe("invalid_grant");
    h.memberships[0].role = "OWNER";
    const s2 = await signedIn();
    h.grants.at(-1)!.refreshExpiresAt = new Date(Date.now() - 1);
    expect(await code(refresh({ clientId: s2.c, refreshToken: s2.t.refresh_token }))).toBe("invalid_grant");
  });
});

describe("revoke", () => {
  it("revokes by access or refresh token, only for the owning client, and says 200 for anything", async () => {
    const c = await newClient();
    const t = await exchangeCode({ clientId: c, code: await codeFor(c), redirectUri: REDIRECT, verifier: VERIFIER });
    expect((await revokePost(form({ token: "unknown" }))).status).toBe(200);
    await revokeToken(t.access_token, "gc_someone_else");
    expect(h.grants[0].revokedAt).toBeNull();
    expect((await revokePost(form({ token: t.access_token, client_id: c }))).status).toBe(200);
    expect(h.grants[0].revokedAt).toBeTruthy();
    expect(await code(refresh({ clientId: c, refreshToken: t.refresh_token }))).toBe("invalid_grant");
  });
});

describe("no secrets in responses", () => {
  it("token and register bodies carry no hash and no other person's data", async () => {
    const c = await newClient();
    const raw = await codeFor(c);
    const t = await (await tokenPost(form({ grant_type: "authorization_code", client_id: c, code: raw, redirect_uri: REDIRECT, code_verifier: VERIFIER }))).json();
    const text = JSON.stringify(t);
    for (const g of h.grants) {
      expect(text).not.toContain(g.accessHash);
      expect(text).not.toContain(g.refreshHash);
    }
    expect(Object.keys(t).sort()).toEqual(["access_token", "expires_in", "refresh_token", "scope", "token_type"]);
    expect(createHash("sha256").update(VERIFIER).digest("base64url")).toBe(CHALLENGE);
  });
});

describe("OAuth POST routes are off without MCP_ENABLED", () => {
  it("answers 404 for register, token and revoke", async () => {
    delete process.env.MCP_ENABLED;
    const mk = () => new Request("https://gituas.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    for (const f of [registerPost, tokenPost, revokePost]) expect((await f(mk())).status).toBe(404);
  });
});
