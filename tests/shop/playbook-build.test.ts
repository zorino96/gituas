import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), findUnique: vi.fn() },
  shopPlaybook: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), findMany: vi.fn() },
  order: { findMany: vi.fn() },
  outboxJob: { findMany: vi.fn() },
}));
const completeJson = vi.hoisted(() => vi.fn());
const workspacePlan = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/provider", async (actual) => ({ ...(await actual<typeof import("@/lib/ai/provider")>()), completeJson }));
vi.mock("@/lib/shop/tenant-plans", () => ({ workspacePlan }));

import { writesSorani } from "@/lib/ai/provider";
import { buildPlaybook } from "@/lib/shop/playbook/build";
import { collectPlaybook, type Collected } from "@/lib/shop/playbook/collect";
import { runDuePlaybook } from "@/lib/shop/playbook/run";

const NOW = new Date("2026-12-22T12:00:00Z");
const DAY = 86_400_000;
const calls = () => Object.values(db).flatMap((m) => Object.values(m)).reduce((n, f) => n + f.mock.calls.length, 0);

const input = (over: Partial<Collected> = {}): Collected => ({
  zone: "Asia/Baghdad",
  messages: Array.from({ length: 24 }, (_, i) => ({ text: i % 2 ? "قیاسی L هەیە؟" : "لە کوێن؟", intent: null, at: NOW.getTime(), from: `b${i}`, reason: null })),
  orderKeys: new Set(),
  replies: [],
  shop: { noDeliveryFee: true, noLocation: true, noPaymentInfo: true, noSizes: false, noPhotos: false },
  ...over,
});

const answer = (raw: unknown) =>
  completeJson.mockImplementation(async (_call, validate) => {
    const data = validate(raw);
    if (!data) throw new Error("bad reply");
    return { data, model: "m" };
  });

const rows = Array.from({ length: 24 }, (_, i) => ({ content: "بە چەندە؟ 07501234567", intent: "price", createdAt: NOW, authorId: `b${i}`, outcomeReason: null }));

beforeEach(() => {
  vi.resetAllMocks();
  process.env.PLAYBOOK_ENABLED = "1";
  workspacePlan.mockResolvedValue({ name: "PRO" });
  db.store.findFirst.mockResolvedValue(null);
  db.store.findUnique.mockResolvedValue(null);
  db.shopPlaybook.findFirst.mockResolvedValue({ storeId: "s1", tenantId: "t1", generatedAt: null, resetAt: null });
  db.shopPlaybook.updateMany.mockResolvedValue({ count: 1 });
  db.shopPlaybook.create.mockResolvedValue({});
  db.conversationMessage.findFirst.mockResolvedValue({ id: "m" });
  db.conversationMessage.findMany.mockResolvedValue(rows);
  db.order.findMany.mockResolvedValue([]);
  db.outboxJob.findMany.mockResolvedValue([]);
  answer({ questions: ["price"], styles: [] });
});
afterEach(() => {
  delete process.env.PLAYBOOK_ENABLED;
});

describe("collectPlaybook", () => {
  it("reads since the reset, and scrubs what it read", async () => {
    const resetAt = new Date(NOW.getTime() - DAY);
    const got = await collectPlaybook("t1", "s1", resetAt, NOW);
    expect(db.conversationMessage.findMany.mock.calls[0][0].where.createdAt).toEqual({ gt: resetAt });
    expect(got.messages[0].text).toBe("بە چەندە؟");
    await collectPlaybook("t1", "s1", null, NOW);
    expect(db.conversationMessage.findMany.mock.calls[1][0].where.createdAt).toEqual({ gt: new Date(NOW.getTime() - 30 * DAY) });
  });
});

describe("buildPlaybook", () => {
  it("gives nothing under 20 buyer messages", async () => {
    expect(await buildPlaybook("t1", input({ messages: input().messages.slice(0, 19) }))).toBeNull();
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("keeps the rules result when the AI fails", async () => {
    completeJson.mockRejectedValue(new Error("down"));
    const got = await buildPlaybook("t1", input());
    expect(got).toMatchObject({ source: "rules", basedOn: 24 });
    expect(got!.data.questions).toEqual(expect.arrayContaining(["size", "location"]));
    expect(got!.data.tips).toEqual(["add_location"]);
    expect(got!.data.peakHours).toEqual([15]);
  });

  it("asks a cheap, optional call that goes to Haiku first", async () => {
    await buildPlaybook("t1", input());
    const call = completeJson.mock.calls[0][0];
    expect(call).toMatchObject({ strength: "fast", tier: "haiku", essential: false, maxTokens: 300, budgetMs: 30_000, meter: { scope: "t1" } });
    expect(writesSorani(call)).toBe(false);
    expect(call.user.split("\n").filter((l: string) => l.startsWith("- ")).length).toBeLessThanOrEqual(40);
  });

  it("drops unknown codes, and styles when too few chats ordered", async () => {
    answer({ questions: ["price", "free gift today", 3], styles: ["greet_first"], tips: ["add_photos"] });
    const got = await buildPlaybook("t1", input());
    expect(got!.source).toBe("ai");
    expect(got!.data.questions).toEqual(["price"]);
    expect(got!.data.styles).toEqual([]);
    expect(got!.data.tips).toEqual(["add_location"]);
  });

  it("learns styles from the chats that ordered", async () => {
    completeJson.mockRejectedValue(new Error("down"));
    const replies = [
      ...Array.from({ length: 5 }, (_, i) => ({ text: "سڵاو، بەڵێ هەیە. کام قیاست دەوێت؟", to: `b${i}` })),
      ...Array.from({ length: 5 }, (_, i) => ({ text: "نەخێر", to: `x${i}` })),
    ];
    const got = await buildPlaybook("t1", input({ replies, orderKeys: new Set(["b0", "b1", "b2", "b3", "b4"]) }));
    expect(got!.data.styles).toEqual(["ask_size_colour", "greet_first", "answer_then_next_step"]);
    expect(got!.data.stats).toEqual({ messages: 24, orderChats: 5 });
  });
});

describe("runDuePlaybook", () => {
  it("touches nothing with the flag off", async () => {
    delete process.env.PLAYBOOK_ENABLED;
    expect(await runDuePlaybook(NOW)).toBe("off");
    expect(calls()).toBe(0);
    expect(workspacePlan).not.toHaveBeenCalled();
  });

  it("claims the shop first, then saves under the reset date it read", async () => {
    expect(await runDuePlaybook(NOW)).toBe("saved");
    const [claim, save] = db.shopPlaybook.updateMany.mock.calls.map((c) => c[0]);
    expect(claim).toEqual({ where: { storeId: "s1", nextAt: { lte: NOW } }, data: { nextAt: new Date(NOW.getTime() + DAY) } });
    expect(save.where).toEqual({ storeId: "s1", resetAt: null });
    expect(save.data).toMatchObject({ source: "ai", basedOn: 24, generatedAt: NOW });
  });

  it("starts with a shop that has no row yet", async () => {
    db.store.findFirst.mockResolvedValue({ id: "s2", tenantId: "t2" });
    expect(await runDuePlaybook(NOW)).toBe("saved");
    expect(db.shopPlaybook.create).toHaveBeenCalledWith({ data: { storeId: "s2", tenantId: "t2", nextAt: new Date(NOW.getTime() + DAY) } });
  });

  it("stops when another call claimed the shop", async () => {
    db.shopPlaybook.updateMany.mockResolvedValue({ count: 0 });
    expect(await runDuePlaybook(NOW)).toBe("taken");
    db.store.findFirst.mockResolvedValue({ id: "s2", tenantId: "t2" });
    db.shopPlaybook.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    expect(await runDuePlaybook(NOW)).toBe("taken");
    expect(db.conversationMessage.findMany).not.toHaveBeenCalled();
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("does not rebuild without a new message", async () => {
    db.shopPlaybook.findFirst.mockResolvedValue({ storeId: "s1", tenantId: "t1", generatedAt: NOW, resetAt: null });
    db.conversationMessage.findFirst.mockResolvedValue(null);
    expect(await runDuePlaybook(NOW)).toBe("unchanged");
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("lets a reset made while building win", async () => {
    db.shopPlaybook.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await runDuePlaybook(NOW)).toBe("reset");
  });

  it("never throws, and logs the error name only", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.store.findFirst.mockRejectedValue(new TypeError("buyer words"));
    expect(await runDuePlaybook(NOW)).toBe("error");
    expect(log).toHaveBeenCalledWith("playbook run failed", "TypeError");
    log.mockRestore();
  });
});
