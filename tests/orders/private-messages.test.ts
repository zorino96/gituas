import { beforeEach, describe, expect, it, vi } from "vitest";

// The privacy policy says that private messages are not used for advertising: an advert's audience is read from public comments and orders.
const h = vi.hoisted(() => ({
  find: vi.fn(async (_: { where: Record<string, unknown>; select?: Record<string, unknown> }): Promise<unknown[]> => []),
  complete: vi.fn(),
  advise: vi.fn(async (_: { evidence: string[] }) => ({ observations: [] })),
}));
vi.mock("@/lib/db", () => ({
  db: {
    conversationMessage: { findMany: h.find },
    product: { findMany: async () => [{ name: "Abaya" }] },
    order: { findMany: async () => [{ city: "SUL" }] },
    postAutomation: { findFirst: async () => ({ productId: "p1" }) },
  },
}));
vi.mock("@/lib/ai/for-store", () => ({ aiForTenant: async () => ({ tier: undefined, meter: undefined }) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: h.complete }));
vi.mock("@/lib/shop/plans", () => ({ paidStoreWhere: () => ({}) }));
vi.mock("@/lib/workspace/outside", () => ({ isOutsideShop: async () => false, ownerUiLang: async () => "ckb" }));
vi.mock("@/lib/orders/post-advice", () => ({ adviseForPost: h.advise }));
vi.mock("@/lib/publishers/facebook-engage", () => ({
  fetchPagePost: async () => ({ ok: true, data: { message: "New abaya", likes_count: 9, comments_count: 1, created_time: "2026-12-20", pageId: "page" } }),
  fetchPageCommentThreads: async () => ({ ok: true, data: [{ authorId: "buyer", message: "How much?" }] }),
}));
vi.mock("@/lib/publishers/instagram-engage", () => ({ fetchComments: async () => ({ ok: true, data: [] }), fetchMediaItem: async () => ({ ok: false }) }));
vi.mock("@/lib/boost/posts", () => ({ BOOST_DAYS: 90, postSignals: async () => ({ post: { messages: 12, orders: 1, productName: "Abaya" } }) }));

import { analyzePost } from "@/lib/boost/analyze";
import { analyzeAudience, keptAudience } from "@/lib/orders/ai-audience";

beforeEach(() => {
  h.find.mockReset().mockResolvedValue([]);
  h.complete.mockReset().mockResolvedValue({ data: { interests: ["Fashion"], angles: [], questions: [], note: "", genderLean: "unknown" } });
  h.advise.mockClear();
});

describe("private messages stay out of advertising", () => {
  it("the weekly audience reads public comments only", async () => {
    h.find.mockResolvedValue(Array.from({ length: 25 }, (_, i) => ({ content: `how much is number ${i} please` })));
    expect(await analyzeAudience("t1")).toMatchObject({ basedOn: 25 });
    expect(h.find).toHaveBeenCalledTimes(1);
    expect(h.find.mock.calls[0][0].where).toMatchObject({ channelType: "COMMENT", direction: "INBOUND" });
    const asked = h.complete.mock.calls[0][0] as { system: string; user: string };
    expect(asked.user).toContain("COMMENTS:");
    expect(asked.system).toContain("public comments");
  });

  it("a result kept from the time private messages were read too counts as missing", () => {
    const { gte } = keptAudience("t1").updatedAt;
    expect(new Date("2026-12-20T01:31:00Z") >= gte).toBe(false); // the last one written before the change
    expect(new Date("2026-12-27T01:30:00Z") >= gte).toBe(true);
  });

  it("the advice for one post counts the messages and never reads their words", async () => {
    expect(await analyzePost("t1", "FB", "post")).toMatchObject({ ok: true, analysis: { basedOn: { messages: 12 } } });
    for (const [q] of h.find.mock.calls) {
      expect(q.where.channelType).toBe("COMMENT");
      expect(q.select).not.toHaveProperty("content");
    }
    const evidence = h.advise.mock.calls[0][0].evidence.join("\n");
    expect(evidence).toContain("BUYER MESSAGES ABOUT THIS PRODUCT (last 90 days): 12");
    expect(evidence).not.toMatch(/MESSAGES \(sample/);
  });
});
