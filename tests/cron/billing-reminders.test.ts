import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ order: [] as string[], fail: false }));

vi.mock("@/lib/db", () => ({ db: { oAuthState: { deleteMany: vi.fn(async () => ({ count: 0 })) } } }));
vi.mock("@/lib/billing/invoices", () => ({ expireOverdue: vi.fn(async () => (m.order.push("expire"), { stores: 0, invoices: 0, aiPlans: 0, mcpPlans: 0 })) }));
vi.mock("@/lib/billing/reminders-run", () => ({
  runReminders: vi.fn(async () => {
    m.order.push("reminders");
    if (m.fail) throw new Error("tables missing");
    return { due: 2, sent: 2, failed: 0, duplicates: 0, noEmail: 0 };
  }),
}));
vi.mock("@/lib/billing/ai-room", () => ({
  sweepAiRoom: vi.fn(async () => {
    m.order.push("aiRoom");
    if (m.fail) throw new Error("tables missing");
    return { checked: 1, sent: 1, failed: 0 };
  }),
}));
vi.mock("@/lib/chat/store", () => ({ pruneChats: vi.fn(async () => 0) }));
vi.mock("@/lib/mcp/cleanup", () => ({ pruneMcp: vi.fn(async () => ({})) }));
vi.mock("@/lib/orders/ai-audience", () => ({ refreshStaleAudiences: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/ig-upkeep", () => ({ igUpkeep: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/tiktok-upkeep", () => ({ tiktokUpkeep: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/youtube-upkeep", () => ({ youtubeUpkeep: vi.fn(async () => ({})) }));
vi.mock("@/lib/shop/rules/db", () => ({ pruneRuleRuns: vi.fn(async () => 0) }));

import { GET } from "@/app/api/cron/billing/route";

const req = () => new Request("http://localhost/api/cron/billing", { headers: { authorization: "Bearer test-cron-secret" } });

beforeEach(() => {
  process.env.CRON_SECRET = "test-cron-secret";
  m.order.length = 0;
  m.fail = false;
});

describe("the daily billing run and the renewal reminders", () => {
  it("sends the reminders before it drops lapsed plans and the AI notices after, and reports them", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(m.order).toEqual(["reminders", "expire", "aiRoom"]);
    expect(await res.json()).toMatchObject({ reminders: { due: 2, sent: 2 }, aiRoom: { checked: 1, sent: 1 } });
  });

  it("a failing reminder run or AI notice sweep never stops the day's other work", async () => {
    m.fail = true;
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(m.order).toEqual(["reminders", "expire", "aiRoom"]);
    expect(await res.json()).toMatchObject({ reminders: { error: "tables missing" }, aiRoom: { error: "tables missing" } });
  });
});
