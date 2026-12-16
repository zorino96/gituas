import { beforeEach, describe, expect, it, vi } from "vitest";

// The direct MCP Unlimited payment link: what the AI app tells a Free workspace that used its month (the refusal), the soft warning
// when 5 or fewer actions are left, which workspace a link may pay for, and where a signed-out visitor returns after signing in.

const h = vi.hoisted(() => ({ counters: new Map<string, number>(), tenant: {} as Record<string, unknown> }));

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

import { productFor } from "@/app/login/product";
import { confirmNext, mcpPayLink, pickPayWorkspace, resolvePayWorkspace } from "@/lib/billing/pay-link";
import { FREE_MCP_POSTS_PER_MONTH, MCP_MONTH_METRIC, MCP_MESSAGE_MONTH_METRIC, MCP_REPLY_MONTH_METRIC, mcpMonth, monthResetsOn, monthWarning, takeSlots } from "@/lib/mcp/limits";
import { mcpWords } from "@/lib/i18n/mcp-words";

const T = "t1";
const setUsed = (n: number) => h.counters.set(`${T}|${mcpMonth()}|${MCP_MONTH_METRIC}`, n);
const future = new Date(Date.now() + 10 * 86_400_000);
const LINK = "https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1";
const YEAR_LINK = "https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED_YEAR&ws=t1";
const OFFER = "$4 for the first month, then $10 a month, or $110 a year with one month free (yearly payment: https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED_YEAR&ws=t1)";

beforeEach(() => {
  h.counters.clear();
  h.tenant = { mcpPlan: null, mcpPaidUntil: null, gituasPlan: null, gituasPaidUntil: null };
});

describe("the pay link", () => {
  it("is the confirm page for MCP Unlimited with the workspace", () => {
    expect(mcpPayLink("t1")).toBe(LINK);
    expect(mcpPayLink("a b")).toContain("ws=a%20b");
  });

  it("the month restarts on the first of the next month", () => {
    expect(monthResetsOn(Date.parse("2026-12-04T10:00:00Z"))).toBe("2027-01-01");
    expect(monthResetsOn(Date.parse("2026-05-31T20:00:00Z"))).toBe("2026-06-01");
  });
});

describe("the refusal", () => {
  it("tells the AI to tell the user, with the pay link for this workspace, the reset day and the facts as data", async () => {
    setUsed(FREE_MCP_POSTS_PER_MONTH);
    const r = await takeSlots(T, "post");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.sentence).toContain("Tell the user in their language");
    expect(r.sentence).toContain(LINK);
    expect(r.sentence).toContain(monthResetsOn());
    expect(r.sentence).toContain("$4 for the first month, then $10 a month");
    expect(r.sentence).not.toMatch(/pricing/);
    expect(r.monthFull).toEqual({ kind: "post", limit: 30, used: 30, resetsOn: monthResetsOn(), payUrl: LINK, price: "$4 for the first month, then $10/month", yearPrice: "$110/year (one month free)", yearPayUrl: YEAR_LINK });
  });

  it("is in all three languages with the link unchanged", () => {
    for (const l of ["en", "ckb", "ar"] as const) {
      const w = mcpWords(l).refuse;
      for (const kind of ["post", "reply", "message"] as const) {
        expect(w.monthFull(kind, 30, "2027-01-01", LINK, OFFER)).toContain(LINK);
        expect(w.monthFull(kind, 30, "2027-01-01", LINK, OFFER)).toContain(OFFER);
        expect(w.monthLow(kind, 3, 30, "2027-01-01", LINK, OFFER)).toContain(LINK);
      }
      expect(w.readsFull(300, LINK, OFFER)).toContain(LINK);
    }
  });
});

describe("the soft warning", () => {
  it("does not warn up to 24 used, warns from 25 to 30 with the number left", () => {
    expect(monthWarning(T, "post", 24)).toBeNull();
    for (let used = 25; used <= 30; used++) {
      const w = monthWarning(T, "post", used);
      expect(w?.free_left).toBe(30 - used);
      expect(w?.sentence).toBe(`${30 - used} of 30 free posts left this month (restarts ${monthResetsOn()}). Unlimited is $4 for the first month, then $10 a month, or $110 a year with one month free (yearly payment: ${YEAR_LINK}): ${LINK}`);
    }
  });

  it("warns replies and messages from 10 left (90 used of 100), and never a change", () => {
    expect(monthWarning(T, "reply", 89)).toBeNull();
    expect(monthWarning(T, "message", 89)).toBeNull();
    for (let used = 90; used <= 100; used++) {
      const w = monthWarning(T, "reply", used);
      expect(w?.free_left).toBe(100 - used);
      expect(w?.sentence).toBe(`${100 - used} of 100 free comment replies left this month (restarts ${monthResetsOn()}). Unlimited is $4 for the first month, then $10 a month, or $110 a year with one month free (yearly payment: ${YEAR_LINK}): ${LINK}`);
      expect(monthWarning(T, "message", used)?.sentence).toContain(`${100 - used} of 100 free messages left`);
    }
    expect(monthWarning(T, "change", 99)).toBeNull();
  });

  it("takeSlots reports the month's count on Free, so the 25th post warns and the 24th does not", async () => {
    setUsed(23);
    const a = await takeSlots(T, "post");
    expect(a.ok && a.used).toBe(24);
    expect(a.ok && monthWarning(T, "post", a.used)).toBeNull();
    const b = await takeSlots(T, "post");
    expect(b.ok && b.used).toBe(25);
    expect(b.ok && monthWarning(T, "post", b.used)?.free_left).toBe(5);
  });

  it("takeSlots reports each bucket's own count: the 91st reply and the 91st message warn, the 90th does not", async () => {
    h.counters.set(`${T}|${mcpMonth()}|${MCP_REPLY_MONTH_METRIC}`, 88);
    h.counters.set(`${T}|${mcpMonth()}|${MCP_MESSAGE_MONTH_METRIC}`, 88);
    for (const kind of ["reply", "message"] as const) {
      const a = await takeSlots(T, kind);
      expect(a.ok && a.used).toBe(89);
      expect(a.ok && monthWarning(T, kind, a.used)).toBeNull();
      const b = await takeSlots(T, kind);
      expect(b.ok && b.used).toBe(90);
      expect(b.ok && monthWarning(T, kind, b.used)?.free_left).toBe(10);
    }
  });

  it("never warns on an unlimited plan (nothing is counted)", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: future };
    setUsed(29);
    const r = await takeSlots(T, "post");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.used).toBeUndefined();
      expect(monthWarning(T, "post", r.used)).toBeNull();
    }
  });
});

describe("which workspace a link pays for", () => {
  const mine = { id: "t1", kind: "MERCHANT", role: "OWNER" as const };
  const other = { id: "t2", kind: "MERCHANT", role: "OWNER" as const };
  const viewer = { id: "t3", kind: "MERCHANT", role: "ADMIN" as const };
  const all = [mine, other, viewer];

  it("uses the named workspace for a member who may pay there", () => {
    expect(pickPayWorkspace(all, mine, "t2")).toBe(other);
  });
  it("ignores a workspace the person is not a member of, one they may not pay for, or junk", () => {
    expect(pickPayWorkspace(all, mine, "someone-elses")).toBe(mine);
    expect(pickPayWorkspace(all, mine, "t3")).toBe(mine);
    expect(pickPayWorkspace(all, mine, undefined)).toBe(mine);
    expect(pickPayWorkspace(all, mine, ["t2"])).toBe(mine);
    expect(pickPayWorkspace(all, mine, "")).toBe(mine);
  });
});

describe("signed out", () => {
  it("the sign-in keeps the whole confirm page address as next, and it is the shop's sign-in", () => {
    const next = confirmNext({ product: "MCP", plan: "UNLIMITED", ws: "t1" });
    expect(next).toBe("/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
    expect(productFor(next)).toBe("shop");
    expect(`/login?next=${encodeURIComponent(next)}`).toContain(encodeURIComponent("/app/billing/confirm?product=MCP"));
  });
  it("drops unknown keys and non-string values", () => {
    expect(confirmNext({ product: "MCP", plan: ["x"], evil: "1" } as never)).toBe("/app/billing/confirm?product=MCP");
  });
});

describe("a named workspace is never swapped for the current one", () => {
  const mine = { id: "t1", kind: "MERCHANT", role: "OWNER" as const };
  const other = { id: "t2", kind: "MERCHANT", role: "OWNER" as const };
  const viewer = { id: "t3", kind: "MERCHANT", role: "ADMIN" as const };
  const all = [mine, other, viewer];

  it("returns the named workspace when allowed, the current one when nothing is named", () => {
    expect(resolvePayWorkspace(all, mine, "t2")).toBe(other);
    expect(resolvePayWorkspace(all, mine, "t1")).toBe(mine);
    expect(resolvePayWorkspace(all, mine, undefined)).toBe(mine);
    expect(resolvePayWorkspace(all, mine, "")).toBe(mine);
  });
  it("is null for a stranger's workspace, a role that may not pay, a missing id and a repeated key", () => {
    for (const w of ["someone-elses", "t3", ["t2"], ["t1", "t2"], 5]) expect(resolvePayWorkspace(all, mine, w)).toBeNull();
  });
});

describe("the words say which plans include Unlimited", () => {
  it("names the Gituas AI PRO and MAX plans (a shop PRO does not include it) in all three languages", () => {
    for (const l of ["en", "ckb", "ar"] as const) {
      const m = mcpWords(l);
      expect(m.refuse.monthFull("post", 30, "2027-01-01", LINK, OFFER)).toContain("Gituas AI PRO");
      expect(m.plan.free(3, 30, 40, 100, 50, 100, 7, 300, "2027-01-01", LINK, OFFER)).toContain("Gituas AI PRO");
    }
  });
});
