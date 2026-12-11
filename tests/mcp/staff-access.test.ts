import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const h = vi.hoisted(() => ({ keys: [] as Row[], members: [] as Row[] }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpApiKey: {
      findUnique: async ({ where }: { where: Row }) => h.keys.find((k) => k.keyHash === where.keyHash) ?? null,
      update: async () => ({}),
    },
    mcpGrant: { findUnique: async () => null, update: async () => ({}) },
    membership: {
      findFirst: async ({ where }: { where: Row }) => h.members.find((m) => m.userId === where.userId && m.tenantId === where.tenantId) ?? null,
      updateMany: async () => ({ count: 1 }),
    },
  },
}));

import { authenticate } from "@/lib/mcp/auth";
import { toolsFor } from "@/lib/mcp/server";
import { runChat } from "@/lib/mcp/tools/reads";
import { sha256hex } from "@/lib/mcp/tokens";
import { roleMayUse } from "@/lib/workspace/tool-access";

const RAW = "gk_" + "s".repeat(40);
const req = () => new Request("https://gituas.com/mcp", { headers: { authorization: `Bearer ${RAW}` } });

beforeEach(() => {
  h.keys = [{ id: "k1", keyHash: sha256hex(RAW), userId: "u-staff", tenantId: "t1", scopes: "read post reply message", revokedAt: null, expiresAt: null }];
  h.members = [{ userId: "u-staff", tenantId: "t1", role: "MEMBER", tenant: { kind: "MERCHANT" } }];
});

describe("/mcp for the staff role", () => {
  it("accepts a staff member's token and gives the role through", async () => {
    expect(await authenticate(req())).toMatchObject({ userId: "u-staff", tenantId: "t1", role: "MEMBER" });
  });
  it("stops at once when the person is removed from the workspace", async () => {
    h.members = [];
    expect(await authenticate(req())).toBeNull();
  });
  it("stops at once when the token is revoked (what removing a member does)", async () => {
    h.keys[0].revokedAt = new Date();
    expect(await authenticate(req())).toBeNull();
  });
  it("lists tools for staff: the posting and reply tools are there, and no scope means no tools", async () => {
    const auth = (await authenticate(req()))!;
    const tools = toolsFor(auth).map((t) => t.name);
    expect(tools.length).toBeGreaterThan(5);
    expect(tools).toContain("post_now");
    expect(tools).toContain("reply_to_comment");
    // What staff would be refused is not listed either; the owner still sees it.
    for (const n of ["hide_comment", "delete_facebook_post", "get_connect_link", "update_page_info"]) expect(tools, n).not.toContain(n);
    expect(toolsFor({ ...auth, role: "OWNER" }).map((t) => t.name)).toContain("get_connect_link");
    expect(toolsFor({ ...auth, scopes: [] })).toEqual([]);
  });
  it("refuses a staff member the destructive and settings chat tools when a read tool is run", async () => {
    const auth = (await authenticate(req()))!;
    const fake = (name: string, permission: any) => ({ name, permission, risk: "read", schema: { safeParse: () => ({ success: true, data: {} }) }, run: async () => ({ data: {} }) }) as any;
    const ctx = { auth } as any;
    for (const t of [fake("hide_comment", "engage"), fake("get_settings", "configure")]) {
      const r = await runChat(t, {}, ctx, null);
      expect(r.isError, t.name).toBe(true);
    }
    expect(roleMayUse("MEMBER", { name: "reply_to_comment", permission: "engage" })).toBe(true);
  });
  it("still lets an owner and an admin in", async () => {
    for (const role of ["OWNER", "ADMIN"]) {
      h.members[0].role = role;
      expect((await authenticate(req()))?.role).toBe(role);
    }
  });
});
