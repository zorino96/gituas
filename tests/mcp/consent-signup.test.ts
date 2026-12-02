import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { tenantId: string; role: string; tenant: { name: string; kindChosen: boolean } };
const h = vi.hoisted(() => ({
  rows: [] as Row[],
  ensured: [] as string[],
}));

vi.mock("@/lib/db", () => ({
  db: { membership: { findMany: async () => h.rows }, mcpClient: { findUnique: async () => null } },
}));
vi.mock("@/lib/shop/ensure-shop", () => ({
  ensureShop: async (userId: string) => {
    h.ensured.push(userId);
    // The shop the real function would make: an OWNER membership on a claimed shop.
    h.rows = [...h.rows, { tenantId: "new-shop", role: "OWNER", tenant: { name: "دووکانەکەم", kindChosen: true } }];
    return "new-shop";
  },
}));

import { authorizeLoginUrl, consentWorkspaces } from "@/lib/mcp/consent";
import { productFor } from "@/app/login/product";
import { safeNext } from "@/lib/safe-next";

const shop = (id: string, role = "OWNER", kindChosen = true): Row => ({ tenantId: id, role, tenant: { name: `Shop ${id}`, kindChosen } });

beforeEach(() => {
  h.rows = [];
  h.ensured.length = 0;
  delete process.env.MCP_TENANTS;
});

describe("(a) a visitor with no account", () => {
  const sp = {
    client_id: "gc_x", redirect_uri: "https://claude.ai/cb", code_challenge: "c".repeat(43), scope: "read post", state: "s t&1",
    resource: "https://gituas.com/mcp", response_type: "code", code_challenge_method: "S256", junk: "ignored",
  };
  it("is sent to the shop sign-in with this exact authorize request as ?next", () => {
    const url = authorizeLoginUrl(sp);
    expect(url.startsWith("/login?next=")).toBe(true);
    const next = decodeURIComponent(url.slice("/login?next=".length));
    expect(next.startsWith("/mcp-oauth/authorize?")).toBe(true);
    const q = new URL(next, "https://x").searchParams;
    for (const k of ["client_id", "redirect_uri", "code_challenge", "scope", "state", "resource", "response_type", "code_challenge_method"]) {
      expect(q.get(k)).toBe((sp as Record<string, string>)[k]);
    }
    expect(q.has("junk")).toBe(false);
  });
  it("shows the shop sign-in (with its sign-up link) and sign-up returns to the same address", () => {
    const next = decodeURIComponent(authorizeLoginUrl(sp).slice("/login?next=".length));
    expect(safeNext(next, "/app")).toBe(next); // login and sign-up keep it
    expect(productFor(next)).toBe("shop"); // the Kurdish shop sign-in with email, Google and sign-up
    // The sign-up link on the login card and the sign-in link back both carry it URL-encoded.
    const signUp = `/signup?next=${encodeURIComponent(next)}`;
    expect(safeNext(new URL(signUp, "https://x").searchParams.get("next"), "/app")).toBe(next);
  });
});

describe("(b) an account with no shop", () => {
  it("a brand-new sign-up (unclaimed placeholder only) gets its shop claimed, then sees it", async () => {
    h.rows = [shop("placeholder", "OWNER", false)];
    const list = await consentWorkspaces("u1");
    expect(h.ensured).toEqual(["u1"]);
    expect(list.map((w) => w.id)).toContain("new-shop");
  });
  it("a newsroom-only account (no shop memberships at all) gets a shop made, then sees it", async () => {
    h.rows = [];
    const list = await consentWorkspaces("u1");
    expect(h.ensured).toEqual(["u1"]);
    expect(list).toEqual([{ id: "new-shop", name: "دووکانەکەم" }]);
  });
  it("a person who is only a viewer in someone else's shop still gets their own", async () => {
    h.rows = [shop("other", "VIEWER")];
    const list = await consentWorkspaces("u1");
    expect(h.ensured).toEqual(["u1"]);
    expect(list.map((w) => w.id)).toEqual(["new-shop"]);
  });
  it("makes nothing while MCP_TENANTS limits the test to named workspaces", async () => {
    process.env.MCP_TENANTS = "t-test";
    h.rows = [];
    expect(await consentWorkspaces("u1")).toEqual([]);
    expect(h.ensured).toEqual([]);
  });
});

describe("(c) existing users", () => {
  it("one shop: returned as is, nothing created", async () => {
    h.rows = [shop("t1")];
    expect((await consentWorkspaces("u1")).map((w) => w.id)).toEqual(["t1"]);
    expect(h.ensured).toEqual([]);
  });
  it("several shops: all come back for the picker, nothing created", async () => {
    h.rows = [shop("t1"), shop("t2", "ADMIN"), shop("t3", "VIEWER")];
    const ids = (await consentWorkspaces("u1")).map((w) => w.id);
    expect(ids).toEqual(["t1", "t2"]); // the viewer role cannot configure, as before
    expect(h.ensured).toEqual([]);
  });
  it("the allowlist still filters the picker", async () => {
    process.env.MCP_TENANTS = "t2";
    h.rows = [shop("t1"), shop("t2")];
    expect((await consentWorkspaces("u1")).map((w) => w.id)).toEqual(["t2"]);
    expect(h.ensured).toEqual([]);
  });
});
