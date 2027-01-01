import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A paid plan lasts 30 days and never renews by itself. People who work only inside Claude or ChatGPT miss the e-mail and the banner, so the AI
// app is told while the plan that gives unlimited MCP ends in 3 days or less. Here the real tools and fences run over a replaced database.
const h = vi.hoisted(() => ({
  publish: vi.fn(),
  audit: [] as { data: { metadata: Record<string, unknown> } }[],
  counters: new Map<string, number>(),
  tenant: {} as Record<string, unknown>,
  tenantReads: 0,
  paid: [] as { tenantId: string }[],
  brokenMark: false,
}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => {
  const key = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;
  return {
    db: {
      usage: {
        upsert: async (a: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; update: { count: { increment: number } } }) => {
          const w = a.where.tenantId_month_metric;
          if (h.brokenMark && w.metric === "plan_end_told_day") throw new Error("down");
          const next = (h.counters.get(key(w)) ?? 0) + a.update.count.increment;
          h.counters.set(key(w), next);
          return { count: next };
        },
        updateMany: async () => ({ count: 1 }),
        findUnique: async () => null,
        findMany: async () => [],
      },
      invoice: { groupBy: async () => h.paid },
      mcpMedia: { findFirst: async () => ({ url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", kind: "image" }) },
      auditLog: { create: async (a: (typeof h.audit)[number]) => void h.audit.push(a), findFirst: async () => null },
      tenant: { findUnique: async () => (h.tenantReads++, { kind: "MERCHANT", whatsappNumber: null, ...h.tenant }) },
      store: { findMany: async () => [] },
      mcpGrant: { findUnique: async () => ({ clientId: "c1" }) },
      mcpClient: { findUnique: async () => ({ name: "Claude" }) },
      oAuthCredential: { findMany: async () => [], findFirst: async () => null },
    },
  };
});
vi.mock("@/app/app/data", () => ({ loadAccountLists: async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [{ id: "ig1", name: "@myshop" }], YOUTUBE: [], TIKTOK: [] }), loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/app/app/actions", () => ({ publishAction: h.publish, deleteCommentAction: vi.fn() }));

import type { McpAuth } from "@/lib/mcp/auth";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { PLAN_END_METRIC, planEndNote, planEnding, planLine, planSentence, readPlan } from "@/lib/mcp/limits";
import { moreIgTools } from "@/lib/mcp/tools/more-ig";

const NOW = Date.parse("2027-01-01T09:00:00Z");
const inDays = (n: number) => new Date(NOW + n * 86_400_000);
const mcp = (n: number) => ({ mcpPlan: "UNLIMITED", mcpPaidUntil: inDays(n) });
const LINK = "https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1";
const CLAUDE = `The MCP Unlimited plan of this workspace ends on 2027-01-03 (in 2 days) and does not renew by itself. Tell the user this once in this conversation, in their language. To keep it, renew here: ${LINK} ($10/month; show the link unchanged).`;
const CHATGPT = "The MCP Unlimited plan of this workspace ends on 2027-01-03 (in 2 days) and does not renew by itself. Tell the user this once in this conversation, in their language. The plans are described at https://gituas.com/en/pricing";
const SELLING = /app\/billing|\$\s?\d|pay_?url|"price"|pay here|renew here|upgrade|checkout|payment link|unlimited is/i;

const auth = { kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], zone: "Asia/Baghdad" } as unknown as McpAuth;
const post = (client?: "openai") => moreIgTools.find((t) => t.name === "post_instagram")!.run({ media_id: "m1", caption: "Bag" }, { auth: { ...auth, client } });
const plan = async () => (await readPlan("t1"))!;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  h.audit.length = 0;
  h.counters.clear();
  h.tenant = mcp(2);
  h.tenantReads = 0;
  h.paid = [{ tenantId: "t1" }];
  h.brokenMark = false;
  h.publish.mockReset().mockResolvedValue({ ok: true, results: [{ target: "IG", ok: true, url: "https://www.instagram.com/p/1" }] });
});
afterEach(() => void vi.useRealTimers());

describe("get_plan and list_accounts", () => {
  it("Claude: the end date, the renewal link and this workspace's price", async () => {
    const p = await plan();
    expect(planSentence(p).endsWith(` ${CLAUDE}`)).toBe(true);
    expect(planLine(p)).toBe(`Plan: MCP Unlimited, no monthly limit. ${CLAUDE}`);
  });

  it("ChatGPT: the plans page, no payment link and no price", async () => {
    const p = await plan();
    expect(planLine(p, "openai")).toBe(`Plan: MCP Unlimited, no monthly limit. ${CHATGPT}`);
    for (const text of [planLine(p, "openai"), planSentence(p, "openai")]) {
      expect(text).toContain(CHATGPT);
      expect(text).not.toMatch(SELLING);
    }
  });

  it("promises the first month offer only to a workspace that never paid", async () => {
    h.paid = [];
    expect(planLine(await plan())).toContain("($4 for the first month, then $10/month;");
  });

  it("a PRO plan gets the renewal address of the reminder e-mail", async () => {
    h.tenant = { gituasPlan: "PRO", gituasPaidUntil: inDays(1) };
    const line = planLine(await plan());
    expect(line).toContain("The Gituas AI PRO plan of this workspace ends on 2027-01-02 (tomorrow)");
    expect(line).toMatch(/https:\/\/gituas\.com\/app\/billing\/confirm\?product=AI&plan=PRO&ws=t1 \(\$\d+(\.\d+)?\/month;/);
  });

  it("speaks from 3 Baghdad days before, today included", () => {
    expect(planEnding(mcp(3))?.days).toBe(3);
    expect(planEnding({ mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(NOW + 3_600_000) })?.days).toBe(0);
    expect(planEnding(mcp(4))).toBeNull();
    expect(planEnding(mcp(-1))).toBeNull();
  });

  it("says nothing after an early renewal, for a test code, a plan given to 2099, or while another plan runs longer", async () => {
    h.tenant = mcp(32);
    expect(planLine(await plan())).toBe("Plan: MCP Unlimited, no monthly limit.");
    expect(planEnding({ ...mcp(2), unlimited: true })).toBeNull();
    expect(planEnding({ mcpPlan: "UNLIMITED", mcpPaidUntil: new Date("2099-01-01") })).toBeNull();
    expect(planEnding({ ...mcp(20), gituasPlan: "PRO", gituasPaidUntil: inDays(1) })).toBeNull();
    expect(planEnding({ ...mcp(1), gituasPlan: "MAX", gituasPaidUntil: inDays(2) })?.plan).toBe("MAX");
  });

  it("the words exist in all three languages with the link unchanged", () => {
    for (const l of ["en", "ckb", "ar"] as const) expect(mcpWords(l).plan.ending("MCP Unlimited", "2027-01-03", "x", LINK, "$10/month")).toContain(LINK);
  });
});

describe("a write that went through", () => {
  it("ends with the line once a day, and the audit log keeps no link", async () => {
    const first = await post();
    expect(first.isError, first.text).toBeFalsy();
    expect(first.text.endsWith(`\n${CLAUDE}`)).toBe(true);
    expect(JSON.stringify(h.audit)).not.toContain("app/billing");
    expect((await post()).text).not.toContain("does not renew");
    vi.setSystemTime(inDays(1));
    expect((await post()).text).toContain("(tomorrow)");
  });

  it("two at once say it once", async () => {
    const both = await Promise.all([post(), post()]);
    expect(both.filter((r) => r.text.includes("does not renew"))).toHaveLength(1);
  });

  it("ChatGPT gets the plans page", async () => {
    const r = await post("openai");
    expect(r.text.endsWith(`\n${CHATGPT}`)).toBe(true);
    expect(r.text).not.toMatch(SELLING);
  });

  it("a failed mark leaves the result as it was", async () => {
    h.brokenMark = true;
    const r = await post();
    expect(r.isError, r.text).toBeFalsy();
    expect(r.text).not.toContain("does not renew");
    await expect(planEndNote("t1", planEnding(h.tenant) ?? undefined)).resolves.toBe("");
  });

  it("a plan that is not ending costs no counter and no extra read of the plan", async () => {
    h.tenant = mcp(20);
    await post();
    const reads = h.tenantReads;
    expect([...h.counters.keys()].some((k) => k.endsWith(PLAN_END_METRIC))).toBe(false);
    h.tenant = mcp(2);
    h.tenantReads = 0;
    await post();
    expect(h.tenantReads).toBe(reads);
  });
});
