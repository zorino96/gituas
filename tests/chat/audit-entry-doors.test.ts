import { describe, expect, it, vi } from "vitest";

// W1 and W7 of the 2026-12-30 audit: the reason a platform gave reaches the person and the AI app, in plain words.

const h = vi.hoisted(() => ({
  raw: 'FB 400: {"error":{"message":"Error validating access token","type":"OAuthException","code":190,"fbtrace_id":"A1"}}',
  profile: undefined as unknown,
}));

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/auth", () => ({ auth: async () => null, MAX_FAILURES: 5, WINDOW_MS: 1 }));
vi.mock("@/lib/db", () => ({
  db: {
    store: { findMany: async () => [{ id: "s1", name: "Shop", igUsername: null, fbPageId: "111", igUserId: null }] },
    auditLog: { create: async () => ({}) },
  },
}));
vi.mock("@/app/app/data", () => ({
  currentWorkspace: async () => ({ id: "t1", role: "OWNER" }),
  loadConnections: async () => ({ META_FACEBOOK: { connected: true, accountId: "111" }, META_INSTAGRAM: { connected: false } }),
  loadAccountLists: async () => ({ META_FACEBOOK: [{ id: "111", name: "Page" }], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] }),
}));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/lib/shop/brand-name", () => ({ accountsPhraseOf: async () => "Page" }));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: async () => ({ videos: { PRO: 0 } }) }));
vi.mock("@/lib/merchant/publish-core", async (orig) => ({ ...(await orig<object>()), publishForWorkspace: async () => [] }));
vi.mock("@/lib/publishers/facebook-engage", () => ({ replyToPageComment: async () => ({ ok: false, error: h.raw }), sendMessengerMessage: async () => ({ ok: false, error: h.raw }), hidePageComment: vi.fn(), deletePageComment: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { replyToCommentAction, sendMessageAction } from "@/app/app/actions";

describe("a refused reply or message (W7)", () => {
  it("is one plain sentence with the next step", async () => {
    for (const r of [await replyToCommentAction("FB", "1_2", "Thanks", "111"), await sendMessageAction("FB", "900", "Hello", "111")]) {
      expect(r.ok ? "" : r.error).toMatch(/reconnect Facebook/);
      expect(r.ok ? "" : r.error).not.toMatch(/[{}]|fbtrace/);
    }
  });
});

describe("a post that did not go out (W1)", () => {
  it("names the reason on the target's line and in the data", async () => {
    vi.resetModules();
    vi.doMock("@/app/app/actions", () => ({ publishAction: async () => ({ ok: true, results: [{ target: "FB", ok: false, error: h.raw }] }), saveWhatsAppAction: vi.fn() }));
    const { runShopToolNamed } = await import("@/app/app/assistant/run-shop-tool");
    const { en } = await import("@/lib/i18n/en");
    const { result } = await runShopToolNamed({ tenantId: "t1", t: en, tool: "post_now", args: { targets: ["FB"], caption: "New" }, attachments: [] } as never);
    expect(result.ok ? "" : result.error).toMatch(/Facebook \(Page\): .*reconnect Facebook/);
  });
});
