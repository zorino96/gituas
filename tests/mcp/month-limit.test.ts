import { beforeEach, describe, expect, it, vi } from "vitest";

// F-10: the Free MCP plan's monthly buckets (30 posts, 100 comment replies, 100 messages), each counted on its own, a calendar month. The database is replaced by counters; what is tested is ours:
// the 31st post, the 101st reply and the 101st message are refused with the plain sentence, a call that did not happen gives its place back, a paid MCP / PRO / MAX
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

import {
  FREE_MCP_MESSAGES_PER_MONTH,
  FREE_MCP_POSTS_PER_MONTH,
  FREE_MCP_REPLIES_PER_MONTH,
  MCP_MESSAGE_MONTH_METRIC,
  MCP_MONTH_METRIC,
  MCP_REPLY_MONTH_METRIC,
  giveBackSlots,
  mcpMonth,
  mcpUnlimited,
  takeSlots,
} from "@/lib/mcp/limits";
import { ACTIONS_PER_DAY, MCP_OUTBOUND_PER_DAY, MCP_OUTBOUND_PER_HOUR, POSTS_PER_DAY } from "@/lib/chat/budget";

const T = "t1";
const countOf = (metric: string) => h.counters.get(`${T}|${mcpMonth()}|${metric}`) ?? 0;
const monthCount = () => countOf(MCP_MONTH_METRIC);
const replyCount = () => countOf(MCP_REPLY_MONTH_METRIC);
const messageCount = () => countOf(MCP_MESSAGE_MONTH_METRIC);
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
    expect(mcpUnlimited(null)).toBe(false);
    expect(mcpUnlimited({})).toBe(false);
    expect(mcpUnlimited({ gituasPlan: "BASIC", gituasPaidUntil: future })).toBe(false);
    expect(mcpUnlimited({ mcpPlan: "UNLIMITED", mcpPaidUntil: past })).toBe(false);
    expect(mcpUnlimited({ gituasPlan: "PRO", gituasPaidUntil: past })).toBe(false);
    expect(mcpUnlimited({ mcpPlan: "UNLIMITED" })).toBe(false);
  });
});

describe("the monthly allowance", () => {
  it("refuses the 31st post of a month with the sentence and the pay link", async () => {
    // Each call is a reply (outbound fences are 40/day and per hour caps), so spread over metrics is not needed: clear the day fences between calls.
    for (let i = 0; i < FREE_MCP_POSTS_PER_MONTH; i++) {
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
    expect(replyCount()).toBe(1);
    if (r.ok) await giveBackSlots(T, r.taken);
    expect(replyCount()).toBe(0);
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
    for (let i = 0; i < ACTIONS_PER_DAY; i++) {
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
    expect(replyCount()).toBe(1);
  });
});

describe("the three buckets of the Free month", () => {
  it("has 30 posts, 100 comment replies and 100 messages", () => {
    expect([FREE_MCP_POSTS_PER_MONTH, FREE_MCP_REPLIES_PER_MONTH, FREE_MCP_MESSAGES_PER_MONTH]).toEqual([30, 100, 100]);
  });

  it("refuses the 101st comment reply, with the pay link, and the refused call keeps no place", async () => {
    for (let i = 0; i < FREE_MCP_REPLIES_PER_MONTH; i++) {
      const r = await takeSlots(T, "reply");
      expect(r.ok).toBe(true);
      if (r.ok) await giveBackSlotsDayOnly(r.taken);
    }
    expect(replyCount()).toBe(100);
    const r = await takeSlots(T, "reply");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.sentence).toContain("100 comment replies");
      expect(r.sentence).toContain("https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
      expect(r.monthFull).toMatchObject({ kind: "reply", limit: 100, used: 100 });
    }
    expect(replyCount()).toBe(100);
  });

  it("refuses the 101st message, with the pay link, and the refused call keeps no place", async () => {
    for (let i = 0; i < FREE_MCP_MESSAGES_PER_MONTH; i++) {
      const r = await takeSlots(T, "message");
      expect(r.ok).toBe(true);
      if (r.ok) await giveBackSlotsDayOnly(r.taken);
    }
    expect(messageCount()).toBe(100);
    const r = await takeSlots(T, "message");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.sentence).toContain("100 messages");
      expect(r.sentence).toContain("https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
      expect(r.monthFull).toMatchObject({ kind: "message", limit: 100, used: 100 });
    }
    expect(messageCount()).toBe(100);
  });

  it("a reply does not use a post, and a message does not use a reply", async () => {
    await takeSlots(T, "reply");
    await takeSlots(T, "message");
    expect(monthCount()).toBe(0);
    expect(replyCount()).toBe(1);
    expect(messageCount()).toBe(1);
    // A full reply bucket leaves posts and messages open.
    h.counters.set(`${T}|${mcpMonth()}|${MCP_REPLY_MONTH_METRIC}`, 100);
    expect((await takeSlots(T, "reply")).ok).toBe(false);
    expect((await takeSlots(T, "post")).ok).toBe(true);
    expect((await takeSlots(T, "message")).ok).toBe(true);
  });

  it("a full post bucket leaves replies and messages open", async () => {
    h.counters.set(`${T}|${mcpMonth()}|${MCP_MONTH_METRIC}`, 30);
    expect((await takeSlots(T, "post")).ok).toBe(false);
    expect((await takeSlots(T, "reply")).ok).toBe(true);
    expect((await takeSlots(T, "message")).ok).toBe(true);
  });

  it("does not count a change (own-account setting) in any bucket", async () => {
    const r = await takeSlots(T, "change");
    expect(r.ok).toBe(true);
    expect([monthCount(), replyCount(), messageCount()]).toEqual([0, 0, 0]);
  });

  it("a paid workspace has no month buckets and counts nothing in them", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: future };
    for (const k of ["post", "reply", "message"] as const) {
      h.counters.set(`${T}|${mcpMonth()}|${k === "post" ? MCP_MONTH_METRIC : k === "reply" ? MCP_REPLY_MONTH_METRIC : MCP_MESSAGE_MONTH_METRIC}`, 5000);
      const r = await takeSlots(T, k);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.used).toBeUndefined();
        await giveBackSlotsDayOnly(r.taken);
      }
    }
    expect([monthCount(), replyCount(), messageCount()]).toEqual([5000, 5000, 5000]);
  });
});

describe("the daily safety fences", () => {
  it("are 1000 changes, 100 posts, 1000 outbound a day and 300 an hour", () => {
    expect([ACTIONS_PER_DAY, POSTS_PER_DAY, MCP_OUTBOUND_PER_DAY, MCP_OUTBOUND_PER_HOUR]).toEqual([1000, 100, 1000, 300]);
  });

  it("hold a paid workspace at the 101st post of a day", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: future };
    for (let i = 0; i < POSTS_PER_DAY; i++) expect((await takeSlots(T, "post")).ok).toBe(true);
    const r = await takeSlots(T, "post");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.sentence).toMatch(/Today's post limit/);
  });

  it("hold a paid workspace at the 301st reply of an hour", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: future };
    for (let i = 0; i < MCP_OUTBOUND_PER_HOUR; i++) expect((await takeSlots(T, "reply")).ok).toBe(true);
    const r = await takeSlots(T, "reply");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.sentence).toMatch(/last hour/);
  });
});

/** Gives back only the day fences, so thirty calls in a row can reach the month's end without meeting the day's 100 posts. */
async function giveBackSlotsDayOnly(taken: { metric: string; month?: string }[]) {
  await giveBackSlots(T, taken.filter((t) => !t.month));
}

describe("a batch takes several places at once (reply_to_comments over /mcp)", () => {
  it("takes N places of the month's reply bucket and of each daily fence, and skips the hour fence", async () => {
    const r = await takeSlots(T, "reply", Date.now(), 40);
    expect(r.ok).toBe(true);
    expect(replyCount()).toBe(40);
    expect(r.ok && r.taken.some((t) => t.metric.includes("hour"))).toBe(false);
    expect(r.ok && r.taken.filter((t) => t.amount === 40).length).toBeGreaterThanOrEqual(3);
  });

  it("is refused whole when the month has no room for all of them, and takes nothing", async () => {
    await takeSlots(T, "reply", Date.now(), FREE_MCP_REPLIES_PER_MONTH - 10);
    const before = replyCount();
    const r = await takeSlots(T, "reply", Date.now(), 11);
    expect(r.ok).toBe(false);
    expect(replyCount()).toBe(before);
    expect((await takeSlots(T, "reply", Date.now(), 10)).ok).toBe(true);
  });

  it("gives all N places back in one call", async () => {
    const r = await takeSlots(T, "reply", Date.now(), 25);
    expect(r.ok).toBe(true);
    if (r.ok) await giveBackSlots(T, r.taken);
    expect(replyCount()).toBe(0);
  });

  it("a paid workspace has no month bucket to take from", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: future, gituasPlan: null, gituasPaidUntil: null };
    expect((await takeSlots(T, "reply", Date.now(), 60)).ok).toBe(true);
    expect(replyCount()).toBe(0);
  });
});
