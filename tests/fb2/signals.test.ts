import { describe, expect, it, vi } from "vitest";

// G-51: the Page events beyond comments and messages are parsed, stored as a short record, and never answered.

const h = vi.hoisted(() => ({ rows: [] as { data: Record<string, unknown> }[], fail: false }));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: {
      createMany: async (a: { data: Record<string, unknown>[] }) => {
        if (h.fail) throw new Error("db down");
        h.rows.push(...a.data.map((data) => ({ data })));
        return { count: a.data.length };
      },
      findMany: async () => h.rows.map((r) => ({ createdAt: new Date("2026-12-07T00:00:00Z"), metadata: r.data.metadata })),
    },
  },
}));

import { isStored, parsePageSignals, recentSignals, recordSignals } from "@/lib/shop/webhook-signals";
import { parseEntry } from "@/lib/shop/webhook-parse";

const entry = {
  id: "100",
  changes: [
    { field: "feed", value: { item: "share", verb: "add", post_id: "100_5", share_id: "s1", from: { id: "9", name: "Ali" }, link: "https://x.example/p", message: "nice one" } },
    { field: "feed", value: { item: "reaction", verb: "add", post_id: "100_5", reaction_type: "love", from: { id: "8", name: "Sara" } } },
    { field: "feed", value: { item: "reaction", verb: "remove", post_id: "100_5", reaction_type: "love" } },
    { field: "feed", value: { item: "comment", verb: "add", comment_id: "1_2", post_id: "100_5", message: "price?" } },
    { field: "mention", value: { item: "post", verb: "add", post_id: "55_6", from: { name: "Bob" }, message: "great shop @page" } },
    { field: "ratings", value: { item: "rating", verb: "add", rating: 5, recommendation_type: "positive", reviewer_name: "Zed", review_text: "love it" } },
  ],
  messaging: [
    { sender: { id: "9" }, recipient: { id: "100" }, timestamp: 1, reaction: { mid: "m_1", action: "react", emoji: "❤", reaction: "love" } },
    { sender: { id: "9" }, recipient: { id: "100" }, timestamp: 2, read: { watermark: 5 } },
  ],
};

describe("parsePageSignals", () => {
  it("reads shares, post reactions, mentions, ratings and message reactions, and skips removals and everything else", () => {
    const out = parsePageSignals("page", entry);
    expect(out.map((s) => s.kind)).toEqual(["share", "post_reaction", "mention", "rating", "message_reaction"]);
    expect(out[0]).toMatchObject({ kind: "share", postId: "100_5", fromName: "Ali", text: "nice one" });
    expect(out[2]).toMatchObject({ kind: "mention", postId: "55_6", text: "great shop @page" });
    expect(out[3]).toMatchObject({ kind: "rating", rating: 5, recommendation: "positive", reviewerName: "Zed" });
    expect(out[4]).toMatchObject({ kind: "message_reaction", messageId: "m_1", action: "react", emoji: "❤" });
  });

  it("ignores Instagram entries and garbage", () => {
    expect(parsePageSignals("instagram", entry)).toEqual([]);
    expect(parsePageSignals("page", null)).toEqual([]);
    expect(parsePageSignals("page", { changes: "x", messaging: 5 })).toEqual([]);
  });

  it("leaves the shop's own parsing alone: a share, a reaction or a mention never becomes a comment or a message to answer", () => {
    const events = parseEntry("page", entry);
    expect(events.map((e) => e.kind)).toEqual(["comment"]);
    expect(events[0]).toMatchObject({ kind: "comment", text: "price?" });
  });
});

describe("recording", () => {
  it("stores every event except single post reactions, as one record each, with no notification", async () => {
    h.rows.length = 0;
    const out = parsePageSignals("page", entry);
    expect(out.filter(isStored)).toHaveLength(4);
    expect(await recordSignals("t1", out)).toBe(4);
    expect(h.rows.every((r) => r.data.action === "fb.signal" && r.data.actor === "SYSTEM" && r.data.tenantId === "t1")).toBe(true);
    expect(h.rows.map((r) => (r.data.metadata as { kind: string }).kind)).toEqual(["share", "mention", "rating", "message_reaction"]);
  });

  it("caps one entry at 20 records and never throws when the database does", async () => {
    h.rows.length = 0;
    const many = Array.from({ length: 50 }, () => ({ kind: "share" as const, postId: "1_1", shareId: null, fromName: null, link: null, text: "" }));
    expect(await recordSignals("t1", many)).toBe(20);
    h.fail = true;
    expect(await recordSignals("t1", many)).toBe(0);
    h.fail = false;
    expect(await recordSignals("t1", [])).toBe(0);
  });

  it("reads the record back, newest first, as data", async () => {
    h.rows.length = 0;
    await recordSignals("t1", parsePageSignals("page", entry));
    const rows = await recentSignals("t1", 30, 10);
    expect(rows).toHaveLength(4);
    expect(rows[0].signal.kind).toBe("share");
    expect(rows[0].at).toBe("2026-12-07T00:00:00.000Z");
  });
});
