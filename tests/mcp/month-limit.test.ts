import { beforeEach, describe, expect, it, vi } from "vitest";

// F-10: the Free MCP plan's 30 write actions a calendar month. The database is replaced by counters; what is tested is ours:
// the 31st action is refused with the plain sentence, a call that did not happen gives its place back, a paid MCP / PRO / MAX
// workspace has no monthly cap, a lapsed plan is Free again, and the daily fences still apply on top.

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  tenant: {} as Record<string, unknown>,
}));

vi.mock("@/lib/db", () => {
  const key = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;
  return {
    db: {
      tenant: { findUnique: async () => h.tenant },
      usage: {
        upsert: async (a: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; update: { count: { increment: number } } }) => {
          const k = key(a.where.tenantId_month_metric);
          const next = (h.counters.get(k) ?? 0) + a.update.count.increment;
          h.counters.set(k, next);
          return { count: next };
        },
        updateMany: async (a: { where: { tenantId: string; month: string; metric: string }; data: { count: { decrement: number } } }) => {
          const k = key(a.where);
          if ((h.counters.get(k) ?? 0) > 0) h.counters.set(k, (h.counters.get(k) ?? 0) - a.data.count.decrement);
          return { count: 1 };
        },
      },
    },
  };
});

import { FREE_MCP_ACTIONS_PER_MONTH, MCP_MONTH_METRIC, giveBackSlots, mcpMonth, mcpUnlimited, takeSlots } from "@/lib/mcp/limits";

const T = "t1";
const monthCount = () => h.counters.get(`${T}|${mcpMonth()}|${MCP_MONTH_METRIC}`) ?? 0;
const future = new Date(Date.now() + 10 * 86_400_000);
const past = new Date(Date.now() - 86_400_000);

beforeEach(() => {
  h.counters.clear();
  h.tenant = { mcpPlan: null, mcpPaidUntil: null, gituasPlan: null, gituasPaidUntil: null };
});

describe("mcpUnlimited", () => {
  it("is true for a live MCP Unlimited plan or a live PRO / MAX AI plan", () => {
    expect(mcpUnlimited({ mcpPlan: "UNLIMITED", mcpPaidUntil: future })).toBe(true);
    expect(mcpUnlimited({ gituasPlan: "PRO", gituasPaidUntil: future })).toBe(true);
    expect(mcpUnlimited({ gituasPlan: "MAX", gituasPaidUntil: future })).toBe(true);
  });
  it("is false for Free, BASIC, a lapsed plan, or a plan without a paid-until date", () => {
    expect(mcpUnlimited({ unlimited: true })).toBe(true);
    expect(mcpUnlimited(null)).toBe(false);
    expect(mcpUnlimited({})).toBe(false);
    expect(mcpUnlimited({ gituasPlan: "BASIC", gituasPaidUntil: future })).toBe(false);
    expect(mcpUnlimited({ mcpPlan: "UNLIMITED", mcpPaidUntil: past })).toBe(false);
    expect(mcpUnlimited({ gituasPlan: "PRO", gituasPaidUntil: past })).toBe(false);
    expect(mcpUnlimited({ mcpPlan: "UNLIMITED" })).toBe(false);
  });
});

describe("the monthly allowance", () => {
  it("refuses the 31st write of a month with the sentence and the pay link", async () => {
    // Each call is a reply (outbound fences are 40/day and per hour caps), so spread over metrics is not needed: clear the day fences between calls.
    for (let i = 0; i < FREE_MCP_ACTIONS_PER_MONTH; i++) {
      const r = await takeSlots(T, "post");
      expect(r.ok).toBe(true);
      if (r.ok) await giveBackSlotsDayOnly(r.taken);
    }
    expect(monthCount()).toBe(30);
    const r = await takeSlots(T, "post");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.sentence).toMatch(/30/);
      expect(r.sentence).toContain("https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
      expect(r.sentence).not.toMatch(/shop|store/i);
    }
    expect(monthCount()).toBe(30); // the refused call did not keep its place
  });

  it("gives the monthly place back with the others when a call did not happen", async () => {
    const r = await takeSlots(T, "reply");
    expect(r.ok).toBe(true);
    expect(monthCount()).toBe(1);
    if (r.ok) await giveBackSlots(T, r.taken);
    expect(monthCount()).toBe(0);
  });

  it("does not use today's places when the month is already full", async () => {
    h.counters.set(`${T}|${mcpMonth()}|${MCP_MONTH_METRIC}`, 30);
    const r = await takeSlots(T, "post");
    expect(r.ok).toBe(false);
    expect([...h.counters.entries()].filter(([k]) => k.includes("chat_")).every(([, v]) => v === 0)).toBe(true);
  });

  it("does not cap a paid workspace monthly, and counts nothing for it", async () => {
    h.tenant = { gituasPlan: "MAX", gituasPaidUntil: future };
    h.counters.set(`${T}|${mcpMonth()}|${MCP_MONTH_METRIC}`, 500);
    const r = await takeSlots(T, "post");
    expect(r.ok).toBe(true);
    expect(monthCount()).toBe(500);
  });

  it("keeps the daily fences for a paid workspace", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: future };
    let refused = "";
    for (let i = 0; i < 40; i++) {
      const r = await takeSlots(T, "post");
      if (!r.ok) {
        refused = r.sentence;
        break;
      }
    }
    expect(refused).toMatch(/Today's/);
  });

  it("is Free again when the paid plan has lapsed", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: past };
    await takeSlots(T, "reply");
    expect(monthCount()).toBe(1);
  });
});

/** Gives back only the day fences, so thirty calls in a row can reach the month's end without meeting the day's 15 posts. */
async function giveBackSlotsDayOnly(taken: { metric: string; month?: string }[]) {
  await giveBackSlots(T, taken.filter((t) => !t.month));
}
