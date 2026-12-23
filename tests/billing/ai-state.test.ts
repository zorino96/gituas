import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  tenant: { findUnique: vi.fn() },
  usage: { findUnique: vi.fn() },
}));
const meter = vi.hoisted(() => ({ allowanceOf: vi.fn() }));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/meter", () => meter);

import { loadAiBilling } from "@/lib/billing/ai-state";

const NOW = Date.parse("2026-12-10T09:00:00Z");
const future = new Date(NOW + 5 * 86_400_000);
const past = new Date(NOW - 86_400_000);

beforeEach(() => {
  vi.clearAllMocks();
  db.tenant.findUnique.mockResolvedValue({ gituasPlan: null, gituasPaidUntil: null, mcpPlan: null, mcpPaidUntil: null });
  db.usage.findUnique.mockResolvedValue(null);
  meter.allowanceOf.mockResolvedValue({ usedUsd: 1.5, totalUsd: 4, creditUsd: 2.25, percent: 38 });
});

describe("loadAiBilling", () => {
  it("a new account is Free: no plan, 30 free MCP actions, the numbers of allowanceOf()", async () => {
    const s = await loadAiBilling("t1", NOW);
    expect(s).toMatchObject({ aiPlan: null, mcpPlan: null, mcpUnlimited: false, mcpFromAiPlan: false, mcpUsedThisMonth: 0, mcpFreeLimit: 30 });
    expect(s.allowance).toEqual({ usedUsd: 1.5, totalUsd: 4, creditUsd: 2.25, perPayment: false });
    expect(meter.allowanceOf).toHaveBeenCalledWith({ scope: "t1" });
  });

  it("a paid PRO plan is live, includes MCP, and a lapsed one counts as Free", async () => {
    db.tenant.findUnique.mockResolvedValue({ gituasPlan: "PRO", gituasPaidUntil: future, mcpPlan: null, mcpPaidUntil: null });
    expect(await loadAiBilling("t1", NOW)).toMatchObject({ aiPlan: "PRO", mcpUnlimited: true, mcpFromAiPlan: true });
    db.tenant.findUnique.mockResolvedValue({ gituasPlan: "PRO", gituasPaidUntil: past, mcpPlan: null, mcpPaidUntil: null });
    expect(await loadAiBilling("t1", NOW)).toMatchObject({ aiPlan: null, aiPaidUntil: null, mcpUnlimited: false });
  });

  it("says when the allowance came with a payment, so the page does not call it this month's", async () => {
    meter.allowanceOf.mockResolvedValue({ usedUsd: 1.5, totalUsd: 10, creditUsd: 0, percent: 15, perPayment: true, startsAgain: future });
    expect((await loadAiBilling("t1", NOW)).allowance).toEqual({ usedUsd: 1.5, totalUsd: 10, creditUsd: 0, perPayment: true });
  });

  it("BASIC does not include MCP; the MCP plan is its own product", async () => {
    db.tenant.findUnique.mockResolvedValue({ gituasPlan: "BASIC", gituasPaidUntil: future, mcpPlan: null, mcpPaidUntil: null });
    expect(await loadAiBilling("t1", NOW)).toMatchObject({ aiPlan: "BASIC", mcpUnlimited: false });
    db.tenant.findUnique.mockResolvedValue({ gituasPlan: null, gituasPaidUntil: null, mcpPlan: "UNLIMITED", mcpPaidUntil: future });
    expect(await loadAiBilling("t1", NOW)).toMatchObject({ mcpPlan: "UNLIMITED", mcpUnlimited: true, mcpFromAiPlan: false });
  });

  it("counts this month's MCP posts, comment replies and messages, each in its own bucket", async () => {
    db.usage.findUnique.mockResolvedValue({ count: 12 });
    expect((await loadAiBilling("t1", NOW)).mcpUsedThisMonth).toBe(12);
    expect(db.usage.findUnique.mock.calls[0][0].where.tenantId_month_metric).toMatchObject({ tenantId: "t1", month: "2026-12", metric: "mcp_action_month" });
    expect(db.usage.findUnique.mock.calls.map((c) => c[0].where.tenantId_month_metric.metric).sort()).toEqual(["mcp_action_month", "mcp_message_month", "mcp_reply_month"]);
    expect(await loadAiBilling("t1", NOW)).toMatchObject({ mcpFreeLimit: 30, mcpRepliesFreeLimit: 100, mcpMessagesFreeLimit: 100, mcpRepliesUsedThisMonth: 12, mcpMessagesUsedThisMonth: 12 });
  });

  it("any failure reads as Free and never throws", async () => {
    db.tenant.findUnique.mockRejectedValue(new Error("column missing"));
    db.usage.findUnique.mockRejectedValue(new Error("down"));
    meter.allowanceOf.mockRejectedValue(new Error("down"));
    const s = await loadAiBilling("t1", NOW);
    expect(s).toMatchObject({ aiPlan: null, mcpUnlimited: false, mcpUsedThisMonth: 0, allowance: null });
  });
});
