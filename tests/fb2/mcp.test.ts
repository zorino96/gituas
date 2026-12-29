import { beforeEach, describe, expect, it, vi } from "vitest";

// The Facebook Batch 2 tools through /mcp's own write path: scopes, the confirm step, the day's fences, request_id replay, the audit row,
// the removal of words nobody typed. The database and the cores are replaced; the chat tools and writes.ts are real.

process.env.AUTH_SECRET = "test-secret-for-confirm-tokens";
const tokenOf = (text: string): string => /confirm_token "([^"]+)"/.exec(text)?.[1] ?? "";

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  audit: [] as { data: { tenantId: string; actor: string; action: string; metadata: Record<string, unknown> } }[],
}));
vi.mock("@/lib/db", () => {
  const key = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;
  return {
    db: {
      usage: {
        upsert: async (a: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; update: { count: { increment: number } } }) => {
          const k = key(a.where.tenantId_month_metric);
          const next = (h.counters.get(k) ?? 0) + a.update.count.increment;
          h.counters.set(k, next);
          return { count: next };
        },
        updateMany: async (a: { where: { tenantId: string; month: string; metric: string }; data: { count: { decrement: number } } }) => {
          const k = key(a.where);
          if ((h.counters.get(k) ?? 0) > 0) h.counters.set(k, (h.counters.get(k) ?? 0) - a.data.count.decrement);
          return { count: 1 };
        },
        findMany: async (a: { where: { tenantId: string; month: string; metric: { in: string[] } } }) => a.where.metric.in.map((metric) => ({ metric, count: h.counters.get(key({ tenantId: a.where.tenantId, month: a.where.month, metric })) ?? 0 })),
      },
      mcpLink: { count: async () => 0, create: async () => ({}) },
      mcpMedia: { findFirst: async () => null },
      auditLog: {
        create: async (a: (typeof h.audit)[number]) => void h.audit.push(a),
        findFirst: async (a: { where: { tenantId: string; AND: { metadata: { path: string[]; equals: unknown } }[] } }) => {
          const rid = a.where.AND[0].metadata.equals;
          const row = h.audit.find((x) => x.data.tenantId === a.where.tenantId && x.data.metadata.rid === rid && (x.data.metadata.ok === true || x.data.metadata.reason === "unknown"));
          return row ? { metadata: row.data.metadata } : null;
        },
      },
      tenant: { findUnique: async () => ({ whatsappNumber: "07701112233" }) },
      store: { findMany: async () => [{ igUsername: "myshop", name: "My Shop" }] },
      oAuthCredential: { findFirst: async () => ({ id: "cred1", providerAccountId: "100", tokenEncrypted: "sealed", scopes: [] }) },
      mcpApiKey: { findUnique: async () => ({ name: "Test key" }) },
      mcpGrant: { findUnique: async () => ({ clientId: "c1" }) },
      mcpClient: { findUnique: async () => ({ name: "Claude" }) },
    },
  };
});
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountUsage: async () => null }));
vi.mock("@/lib/storage", () => ({ head: async () => ({ size: 1, contentType: "image/jpeg" }), isStorageHost: () => false }));
vi.mock("@/lib/upload-rules", () => ({ uploadRuleFor: async () => ({ types: [], max: 1 }) }));
vi.mock("@/app/app/data", () => ({
  loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [{ id: "100", name: "Shop Page" }, { id: "200", name: "Other Page" }], META_INSTAGRAM: [], YOUTUBE: [] })),
  loadConnections: vi.fn(),
  loadPosts: vi.fn(),
  loadConversations: vi.fn(),
  loadInsights: vi.fn(),
  loadYouTube: vi.fn(),
}));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: vi.fn() }));

const core = vi.hoisted(() => ({ fetchPagePost: vi.fn(), deletePagePost: vi.fn(), publishGeoPost: vi.fn(), editPagePost: vi.fn(), updatePageInfo: vi.fn() }));
vi.mock("@/lib/publishers/facebook-engage", () => ({ fetchPagePost: core.fetchPagePost }));
vi.mock("@/lib/publishers/facebook-manage", async () => {
  const real = await vi.importActual<typeof import("@/lib/publishers/facebook-manage")>("@/lib/publishers/facebook-manage");
  return { ...real, deletePagePost: core.deletePagePost, publishGeoPost: core.publishGeoPost, editPagePost: core.editPagePost, updatePageInfo: core.updatePageInfo };
});

import { baghdadDay } from "@/lib/ai/slots";
import type { McpAuth } from "@/lib/mcp/auth";
import { ACTIONS_METRIC } from "@/lib/mcp/limits";
import { toolsFor } from "@/lib/mcp/server";
import { moreFbTools } from "@/lib/mcp/tools/more-fb";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], ...o });
const run = (name: string, args: Record<string, unknown>, a: McpAuth = auth()) => moreFbTools.find((t) => t.name === name)!.run(args, { auth: a });
const count = (metric: string) => h.counters.get(`t1|${baghdadDay()}|${metric}`) ?? 0;

beforeEach(() => {
  h.counters.clear();
  h.audit.length = 0;
  for (const f of Object.values(core)) f.mockReset();
  core.fetchPagePost.mockResolvedValue({ ok: true, data: { id: "100_5", message: "Price 4000", comments_count: 1, likes_count: 2, pageId: "100" } });
});

describe("/mcp faces of the Facebook tools", () => {
  it("a read-only token sees the reads only; a full token sees all", () => {
    expect(toolsFor(auth({ scopes: ["read"] }), moreFbTools).map((t) => t.name).sort()).toEqual(["get_messenger_profile", "get_page_info", "get_page_signals", "list_facebook_posts"]);
    expect(toolsFor(auth(), moreFbTools)).toHaveLength(moreFbTools.length);
  });

  it("deleting a post is two steps: the first call changes nothing and takes no place of the day; the second deletes", async () => {
    core.deletePagePost.mockResolvedValue({ ok: true, data: true });
    const first = await run("delete_facebook_post", { post: "100_5" });
    expect(first.isError).toBe(true);
    expect(first.text).toMatch(/confirm_token/);
    expect(core.deletePagePost).not.toHaveBeenCalled();
    expect(count(ACTIONS_METRIC)).toBe(0);
    const legacy = await run("delete_facebook_post", { post: "100_5", confirm: true });
    expect(legacy.isError).toBe(true);
    expect(core.deletePagePost).not.toHaveBeenCalled();
    const second = await run("delete_facebook_post", { post: "100_5", confirm_token: tokenOf(first.text) });
    expect(second.isError).toBeFalsy();
    expect(core.deletePagePost).toHaveBeenCalledWith("t1", "100_5");
    expect(h.audit.at(-1)!.data.action).toMatch(/delete_facebook_post|mcp/);
  });

  it("the same request_id within 10 minutes does not delete twice", async () => {
    core.deletePagePost.mockResolvedValue({ ok: true, data: true });
    const token = tokenOf((await run("delete_facebook_post", { post: "100_5" })).text);
    await run("delete_facebook_post", { post: "100_5", confirm_token: token, request_id: "r1" });
    const again = await run("delete_facebook_post", { post: "100_5", confirm_token: token, request_id: "r1" });
    expect(again.text).toMatch(/already done/);
    expect(core.deletePagePost).toHaveBeenCalledTimes(1);
  });

  it("a facebook_account that is not the workspace's is refused before anything runs", async () => {
    const res = await run("delete_facebook_post", { post: "100_5", facebook_account: "999" });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/not a Facebook Page connected/);
    expect(core.deletePagePost).not.toHaveBeenCalled();
  });

  it("a token without the post scope cannot edit or delete", async () => {
    const res = await run("edit_facebook_post", { post: "100_5", text: "x" }, auth({ scopes: ["read", "reply", "message"] }));
    expect(res.isError).toBe(true);
    expect(core.editPagePost).not.toHaveBeenCalled();
  });

  it("posts for chosen countries as a post: takes a post place, removes links nobody typed from the text", async () => {
    core.publishGeoPost.mockResolvedValue({ ok: true, data: { id: "100_9" } });
    const asked = { text: "Sale today https://evil.example call 07709998877", countries: ["IQ"] };
    // Two Pages and none named: it asks, it never picks one.
    expect((await run("post_facebook_geo", asked)).isError).toBe(true);
    expect(core.publishGeoPost).not.toHaveBeenCalled();
    const res = await run("post_facebook_geo", { ...asked, facebook_account: "100" });
    expect(res.isError).toBeFalsy();
    const sent = core.publishGeoPost.mock.calls[0][1] as { message: string };
    expect(sent.message).not.toMatch(/evil\.example|07709998877/);
    expect(res.text).toMatch(/100_9/);
    expect(count(ACTIONS_METRIC)).toBeGreaterThan(0);
  });

  it("a Facebook refusal comes back as an error and gives the place back", async () => {
    core.updatePageInfo.mockResolvedValue({ ok: false, error: "FB page info save 400: nope" });
    const before = count(ACTIONS_METRIC);
    const res = await run("update_page_info", { phone: "0770" });
    expect(res.isError).toBe(true);
    expect(count(ACTIONS_METRIC)).toBe(before);
  });
});
