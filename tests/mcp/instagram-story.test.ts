import { beforeEach, describe, expect, it, vi } from "vitest";

// 29 December 2026: every story sent through post_instagram was turned back with "The story setting did not reach the posting step". The safety
// net in writes.ts looked for "STORY", which is how post_now's chat tool writes it, while post_instagram's writes "story". Here the real chat tool
// runs, and only the database, the account list and the app's own publishing are replaced.
const h = vi.hoisted(() => ({ publish: vi.fn(), audit: [] as { data: { metadata: Record<string, unknown> } }[] }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({
  db: {
    usage: { upsert: async () => ({ count: 1 }), updateMany: async () => ({ count: 1 }), findMany: async () => [] },
    mcpMedia: { findFirst: async ({ where }: { where: { id: string } }) => ({ m1: { url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", kind: "image" }, m2: { url: "https://media.gituas.com/merchant/t1/b.mp4", pathname: "merchant/t1/b.mp4", kind: "video" } })[where.id] ?? null },
    auditLog: { create: async (a: (typeof h.audit)[number]) => void h.audit.push(a), findFirst: async () => null },
    tenant: { findUnique: async () => ({ kind: "MERCHANT", whatsappNumber: null }) },
    store: { findMany: async () => [] },
    mcpGrant: { findUnique: async () => ({ clientId: "c1" }) },
    mcpClient: { findUnique: async () => ({ name: "Claude" }) },
    oAuthCredential: { findMany: async () => [], findFirst: async () => null },
  },
}));
vi.mock("@/lib/mcp/limits", async (orig) => ({ ...(await orig<object>()), takeSlots: async () => ({ ok: true, taken: [] }), giveBackSlots: async () => undefined, leftToday: async () => ({}) }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [{ id: "ig1", name: "@myshop" }], YOUTUBE: [], TIKTOK: [] }), loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/app/app/actions", () => ({ publishAction: h.publish, deleteCommentAction: vi.fn() }));

import type { McpAuth } from "@/lib/mcp/auth";
import { moreIgTools } from "@/lib/mcp/tools/more-ig";

const auth = { kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], zone: "Asia/Baghdad" } as unknown as McpAuth;
const post = (args: Record<string, unknown>) => moreIgTools.find((t) => t.name === "post_instagram")!.run(args, { auth });

beforeEach(() => {
  h.audit.length = 0;
  h.publish.mockReset().mockResolvedValue({ ok: true, results: [{ target: "IG", ok: true, url: "https://www.instagram.com/stories/myshop/1" }] });
});

describe("a story through post_instagram", () => {
  it.each([["m1", "IMAGE"], ["m2", "VIDEO"]])("%s goes out as a story, never as a normal post", async (media_id, type) => {
    const r = await post({ media_id, surface: "story", caption: "never sent" });
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).toContain("Story");
    expect(h.publish).toHaveBeenCalledTimes(1);
    expect(h.publish.mock.calls[0][0]).toMatchObject({ surface: "STORY", caption: "", targets: ["IG"], media: { type } });
    expect(h.audit.at(-1)?.data.metadata).toMatchObject({ tool: "post_instagram", ok: true });
  });

  it("a photo without the story setting stays a normal post", async () => {
    expect((await post({ media_id: "m1", caption: "Bag" })).isError).toBeFalsy();
    expect(h.publish.mock.calls[0][0]).toMatchObject({ caption: "Bag" });
    expect(h.publish.mock.calls[0][0].surface).toBeUndefined();
  });
});
