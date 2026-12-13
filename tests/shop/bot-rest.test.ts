import { beforeEach, describe, expect, it, vi } from "vitest";

// The bot's rest after an answer by hand (pause.ts) and the buyers it left without an answer (missed.ts).

const db = vi.hoisted(() => ({
  threadPause: { upsert: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), updateMany: vi.fn() },
  store: { findFirst: vi.fn() },
}));
const processMessage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/shop/pipeline", () => ({ processMessage }));

import { answerMissed, sweepMissed } from "@/lib/shop/missed";
import { BOT_REST_MS, pauseThread } from "@/lib/shop/pause";

const now = new Date("2026-12-13T19:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const left = { id: "m1", direction: "INBOUND", outcome: "SKIPPED", outcomeReason: "thread_paused", commentType: null, createdAt: ago(20) };

beforeEach(() => {
  vi.resetAllMocks();
  db.threadPause.upsert.mockResolvedValue({ id: "p1" });
  db.conversationMessage.findFirst.mockResolvedValue(left);
  db.conversationMessage.updateMany.mockResolvedValue({ count: 1 });
  db.store.findFirst.mockResolvedValue({ id: "s1" });
});

describe("pauseThread", () => {
  it("rests a chat for 30 minutes, starts again on every answer, and never shortens a pause without an end", async () => {
    const t = Date.now();
    await pauseThread("t1", "WHATSAPP", "964");
    const { create, update } = db.threadPause.upsert.mock.calls[0][0];
    expect(create.until.getTime() - t).toBeGreaterThanOrEqual(BOT_REST_MS);
    expect(update).toEqual({ createdAt: expect.any(Date) });
    expect(db.threadPause.updateMany).toHaveBeenCalledWith({ where: { id: "p1", until: { not: null } }, data: { until: create.until } });
  });

  it("forGood has no end, also over a rest that is running", async () => {
    await pauseThread("t1", "META_FACEBOOK", "c1", { forGood: true });
    const { create, update } = db.threadPause.upsert.mock.calls[0][0];
    expect(create.until).toBeNull();
    expect(update.until).toBeNull();
    expect(db.threadPause.updateMany).not.toHaveBeenCalled();
  });
});

describe("answerMissed", () => {
  it("takes the buyer's waiting message up once", async () => {
    expect(await answerMissed("s1", "964", ago(31), now)).toBe(true);
    expect(db.conversationMessage.findFirst.mock.calls[0][0].where).toMatchObject({ storeId: "s1", authorId: "964", createdAt: { gt: ago(31) } });
    expect(processMessage).toHaveBeenCalledWith("m1", { late: true });
    db.conversationMessage.updateMany.mockResolvedValue({ count: 0 });
    expect(await answerMissed("s1", "964", ago(31), now)).toBe(false);
    expect(processMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["nothing was written since the owner answered", null],
    ["the shop wrote last", { ...left, direction: "OUTBOUND" }],
    ["it was answered", { ...left, outcome: "AUTO_REPLIED", outcomeReason: null }],
    ["it was looked at already", { ...left, commentType: "PRAISE" }],
    ["it is too old for WhatsApp", { ...left, createdAt: ago(24 * 60) }],
  ])("leaves the chat when %s", async (_n, row) => {
    db.conversationMessage.findFirst.mockResolvedValue(row);
    expect(await answerMissed("s1", "964", ago(31), now)).toBe(false);
    expect(processMessage).not.toHaveBeenCalled();
  });
});

describe("sweepMissed", () => {
  it("looks at WhatsApp rests that ended in the last hour, and one broken chat does not stop the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.threadPause.findMany.mockResolvedValue(["a", "b"].map((threadKey) => ({ tenantId: "t1", threadKey, createdAt: ago(31) })));
    db.conversationMessage.findFirst.mockRejectedValueOnce(new Error("down"));
    expect(await sweepMissed(now)).toBe(1);
    expect(db.threadPause.findMany.mock.calls[0][0].where).toEqual({ platform: "WHATSAPP", until: { lte: now, gt: ago(60) } });
    expect(db.store.findFirst.mock.calls[0][0].where).toMatchObject({ automationEnabled: true });
  });
});
