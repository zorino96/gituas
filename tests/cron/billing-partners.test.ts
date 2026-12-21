import { beforeEach, describe, expect, it, vi } from "vitest";

// The daily billing cron freezes partner earnings only with PARTNERS_ENABLED=1, and a failure there never stops the rest of the day.

const freeze = vi.hoisted(() => vi.fn());
vi.mock("@/lib/partners/earnings-run", () => ({ freezePartnerEarnings: freeze }));
vi.mock("@/lib/db", () => ({ db: { oAuthState: { deleteMany: vi.fn(async () => ({ count: 0 })) } } }));
vi.mock("@/lib/billing/invoices", () => ({ expireOverdue: vi.fn(async () => ({ expired: 0 })) }));
vi.mock("@/lib/billing/reminders-run", () => ({ runReminders: vi.fn(async () => ({})) }));
vi.mock("@/lib/chat/store", () => ({ pruneChats: vi.fn(async () => 0) }));
vi.mock("@/lib/mcp/cleanup", () => ({ pruneMcp: vi.fn(async () => ({})) }));
vi.mock("@/lib/workspace/team", () => ({ pruneInvites: vi.fn(async () => 0) }));
vi.mock("@/lib/orders/ai-audience", () => ({ refreshStaleAudiences: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/ig-upkeep", () => ({ igUpkeep: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/tiktok-upkeep", () => ({ tiktokUpkeep: vi.fn(async () => 0) }));
vi.mock("@/lib/publishers/youtube-upkeep", () => ({ youtubeUpkeep: vi.fn(async () => ({})) }));
vi.mock("@/lib/shop/rules/db", () => ({ pruneRuleRuns: vi.fn(async () => 0) }));
vi.mock("@/lib/shop/redeem", () => ({ endLapsedCodes: vi.fn(async () => 0) }));
vi.mock("@/lib/ai/newest-best/run", () => ({ maybeRunNewestBest: vi.fn(async () => null) }));

import { GET } from "@/app/api/cron/billing/route";

const call = () => GET(new Request("http://localhost/api/cron/billing", { headers: { authorization: "Bearer test-cron-secret" } }));

beforeEach(() => {
  process.env.CRON_SECRET = "test-cron-secret";
  vi.stubEnv("PARTNERS_ENABLED", "1");
  freeze.mockReset();
  freeze.mockResolvedValue({ due: 2, frozen: 2 });
});

describe("billing cron: partner earnings", () => {
  it("flag on: the step runs once and its result is reported", async () => {
    const body = await (await call()).json();
    expect(freeze).toHaveBeenCalledTimes(1);
    expect(body.partners).toEqual({ due: 2, frozen: 2 });
  });

  it("flag off: the step never runs", async () => {
    vi.stubEnv("PARTNERS_ENABLED", "");
    const res = await call();
    expect(res.status).toBe(200);
    expect(freeze).not.toHaveBeenCalled();
    expect((await res.json()).partners).toBeNull();
  });

  it("a failing step is swallowed: the cron still answers 200", async () => {
    freeze.mockRejectedValue(new Error("boom"));
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json()).partners).toBeNull();
  });
  it("a freeze that hangs is left after 20 s: the cron answers 200 and the rest of the day is not held up", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      freeze.mockReturnValue(new Promise(() => undefined));
      const answer = call();
      await vi.advanceTimersByTimeAsync(19_000);
      let settled = false;
      void answer.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false); // still inside the 20 s
      await vi.advanceTimersByTimeAsync(2_000);
      const res = await answer;
      expect(res.status).toBe(200);
      expect((await res.json()).partners).toBe("still-running");
    } finally {
      vi.useRealTimers();
    }
  });
});
