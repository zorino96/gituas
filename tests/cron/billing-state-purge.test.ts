import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const rows: { state: string; createdAt: Date }[] = [];
  return {
    rows,
    db: {
      oAuthState: {
        deleteMany: vi.fn(async (args: { where: { createdAt: { lt: Date } } }) => {
          const before = rows.length;
          const lt = args.where.createdAt.lt.getTime();
          for (let i = rows.length - 1; i >= 0; i--) if (rows[i].createdAt.getTime() < lt) rows.splice(i, 1);
          return { count: before - rows.length };
        }),
      },
    },
  };
});

vi.mock("@/lib/db", () => ({ db: m.db }));
vi.mock("@/lib/billing/invoices", () => ({ expireOverdue: vi.fn(async () => ({ expired: 0 })) }));
vi.mock("@/lib/chat/store", () => ({ pruneChats: vi.fn(async () => 0) }));
vi.mock("@/lib/news/cleanup", () => ({ pruneNewsItems: vi.fn(async () => 0) }));
vi.mock("@/lib/mcp/cleanup", () => ({ pruneMcp: vi.fn(async () => ({ codes: 0, links: 0, grants: 0 })) }));
vi.mock("@/lib/orders/ai-audience", () => ({ refreshStaleAudiences: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/ig-upkeep", () => ({ igUpkeep: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/youtube-upkeep", () => ({ youtubeUpkeep: vi.fn(async () => ({})) }));
vi.mock("@/lib/shop/rules/db", () => ({ pruneRuleRuns: vi.fn(async () => 0) }));

import { GET } from "@/app/api/cron/billing/route";

const SECRET = "test-cron-secret";

describe("billing cron purges old OAuth states", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = SECRET;
    m.rows.length = 0;
    m.db.oAuthState.deleteMany.mockClear();
  });

  it("removes states older than one day, keeps newer ones, and reports the count", async () => {
    const now = Date.now();
    m.rows.push(
      { state: "old-1", createdAt: new Date(now - 25 * 3_600_000) },
      { state: "old-2", createdAt: new Date(now - 2 * 24 * 3_600_000) },
      { state: "fresh", createdAt: new Date(now - 60 * 60_000) },
    );
    const res = await GET(new Request("http://localhost/api/cron/billing", { headers: { authorization: `Bearer ${SECRET}` } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.statePurged).toBe(2);
    expect(m.rows.map((r) => r.state)).toEqual(["fresh"]);
  });

  it("stays 401 without the cron secret and purges nothing", async () => {
    m.rows.push({ state: "old", createdAt: new Date(Date.now() - 5 * 24 * 3_600_000) });
    const res = await GET(new Request("http://localhost/api/cron/billing"));
    expect(res.status).toBe(401);
    expect(m.rows.length).toBe(1);
  });
});
