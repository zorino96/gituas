import { describe, expect, it } from "vitest";

import { pendingRunItems } from "@/lib/chat/confirm";

const row = (o: Partial<Parameters<typeof pendingRunItems>[0][number]> & { id: string }) => ({
  threadId: "t1", risk: "low", tool: "post_x", card: { title: "Post it" }, status: "PROPOSED",
  createdAt: new Date(1000), expiresAt: new Date(10_000), thread: { title: "Chat" }, ...o,
});

describe("pendingRunItems", () => {
  it("keeps open cards newest first and hides expired or decided ones", () => {
    const out = pendingRunItems(
      [row({ id: "a" }), row({ id: "b", createdAt: new Date(2000) }), row({ id: "c", expiresAt: new Date(500) }), row({ id: "d", status: "DONE" })],
      5000,
    );
    expect(out.map((r) => r.runId)).toEqual(["b", "a"]);
    expect(out[0]).toMatchObject({ title: "Post it", threadTitle: "Chat" });
  });
  it("falls back to the tool name when the card has no title", () => {
    expect(pendingRunItems([row({ id: "a", card: null })], 5000)[0].title).toBe("post_x");
  });
});
