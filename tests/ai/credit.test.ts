import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  usage: new Map<string, number>(),
  tenant: { kind: "MERCHANT", aiCreditUsd: null as number | null, aiStarterGrantedAt: null as Date | null, gituasPlan: null as string | null, gituasPaidUntil: null as Date | null },
}));

vi.mock("@/lib/db", () => ({
  db: {
    usage: {
      findMany: vi.fn(async ({ where }: { where: { tenantId: string; month: string; metric: { in: string[] } } }) =>
        where.metric.in.filter((m) => st.usage.has(`${where.tenantId}|${where.month}|${m}`)).map((metric) => ({ metric, count: st.usage.get(`${where.tenantId}|${where.month}|${metric}`)! })),
      ),
      upsert: vi.fn(async ({ where, create, update }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
        const w = where.tenantId_month_metric;
        const k = `${w.tenantId}|${w.month}|${w.metric}`;
        st.usage.set(k, st.usage.has(k) ? st.usage.get(k)! + update.count.increment : create.count);
      }),
    },
    store: { findMany: vi.fn(async () => []) },
    tenant: { findUnique: vi.fn(async () => ({ ...st.tenant })) },
    // Mirrors the three raw statements of credit.ts: the starter grant, the clamped spend and the top-up.
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
      const q = strings.join("?");
      if (q.includes('"aiStarterGrantedAt" IS NULL')) {
        if (st.tenant.aiStarterGrantedAt) return 0;
        st.tenant.aiStarterGrantedAt = new Date();
        st.tenant.aiCreditUsd = (st.tenant.aiCreditUsd ?? 0) + (v[0] as number);
        return 1;
      }
      if (q.includes("GREATEST")) {
        st.tenant.aiCreditUsd = Math.max(0, (st.tenant.aiCreditUsd ?? 0) - (v[0] as number));
        return 1;
      }
      st.tenant.aiCreditUsd = (st.tenant.aiCreditUsd ?? 0) + (v[0] as number);
      return 1;
    }),
  },
}));

import { addCredit, creditOf } from "@/lib/ai/credit";
import { allowanceOf, chooseTier, recordSpend } from "@/lib/ai/meter";
import { monthKey } from "@/lib/billing/limits";
import { STARTER_CREDIT_USD, TOPUP_MARGIN } from "@/lib/billing/prices";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

const key = (m: string) => `t1|${monthKey()}|${m}`;
const day = 86_400_000;

beforeEach(() => {
  st.usage.clear();
  st.tenant = { kind: "MERCHANT", aiCreditUsd: null, aiStarterGrantedAt: null, gituasPlan: null, gituasPaidUntil: null };
  vi.unstubAllEnvs();
});

describe("the Free starter credit", () => {
  it("is granted once, however often the balance is read", async () => {
    expect(await creditOf("t1")).toBeCloseTo(STARTER_CREDIT_USD);
    expect(await creditOf("t1")).toBeCloseTo(STARTER_CREDIT_USD);
    await Promise.all([creditOf("t1"), creditOf("t1")]);
    expect(st.tenant.aiCreditUsd).toBeCloseTo(STARTER_CREDIT_USD);
  });

  it("is not granted to a newsroom desk", async () => {
    st.tenant.kind = "NEWS";
    expect(await creditOf("t1")).toBe(0);
    expect(st.tenant.aiStarterGrantedAt).toBeNull();
  });
});

describe("spending: allowance first, then the balance", () => {
  const onPlan = (plan: string, credit: number) => {
    st.tenant.gituasPlan = plan;
    st.tenant.gituasPaidUntil = new Date(Date.now() + day);
    st.tenant.aiStarterGrantedAt = new Date();
    st.tenant.aiCreditUsd = credit;
  };

  it("takes nothing from the balance while the monthly allowance lasts", async () => {
    onPlan("BASIC", 5);
    await recordSpend({ scope: "t1" }, "haiku", 2000, 200);
    expect(st.tenant.aiCreditUsd).toBe(5);
    expect((await allowanceOf({ scope: "t1" })).totalUsd).toBe(AI_PLAN_LIMITS.BASIC.aiUsd);
  });

  it("charges only the part past the allowance, at cost plus the margin", async () => {
    onPlan("BASIC", 5);
    st.usage.set(key("ai_micro"), AI_PLAN_LIMITS.BASIC.aiUsd * 1e6 - 1000);
    await recordSpend({ scope: "t1" }, "haiku", 2000, 200); // 3000 micro-dollars: 1000 inside, 2000 over
    expect(st.tenant.aiCreditUsd).toBeCloseTo(5 - (2000 / 1e6) * (1 + TOPUP_MARGIN), 9);
  });

  it("keeps Haiku going on the balance after the allowance, never Opus, and stops at an empty balance", async () => {
    onPlan("MAX", 1);
    st.usage.set(key("ai_micro"), AI_PLAN_LIMITS.MAX.aiUsd * 1e6);
    expect(await chooseTier({ scope: "t1" }, "opus", { essential: true })).toBe("haiku");
    st.tenant.aiCreditUsd = 0;
    expect(await chooseTier({ scope: "t1" }, "haiku", { essential: true })).toBeNull();
  });

  it("keeps the essential reserve: a balance does not let optional calls past the optional share", async () => {
    onPlan("BASIC", 5);
    const full = AI_PLAN_LIMITS.BASIC.aiUsd * 1e6;
    st.usage.set(key("ai_micro"), full * 0.7 + 1);
    expect(await chooseTier({ scope: "t1" }, "haiku")).toBeNull();
    expect(await chooseTier({ scope: "t1" }, "haiku", { essential: true })).toBe("haiku");
    // Once the whole allowance is spent the balance pays, for optional and essential calls alike.
    st.usage.set(key("ai_micro"), full);
    expect(await chooseTier({ scope: "t1" }, "haiku")).toBe("haiku");
    expect(await chooseTier({ scope: "t1" }, "haiku", { essential: true })).toBe("haiku");
    st.tenant.aiCreditUsd = 0;
    expect(await chooseTier({ scope: "t1" }, "haiku")).toBeNull();
  });

  it("never lets the balance go below zero", async () => {
    st.tenant.aiStarterGrantedAt = new Date();
    st.tenant.aiCreditUsd = 0.001;
    await recordSpend({ scope: "t1" }, "opus", 100_000, 10_000);
    expect(st.tenant.aiCreditUsd).toBe(0);
    await addCredit("t1", 5);
    expect(st.tenant.aiCreditUsd).toBe(5);
  });
});

describe("a lapsed AI plan", () => {
  it("counts as Free at once", async () => {
    st.tenant.gituasPlan = "MAX";
    st.tenant.gituasPaidUntil = new Date(Date.now() - day);
    st.tenant.aiStarterGrantedAt = new Date();
    expect((await allowanceOf({ scope: "t1" })).totalUsd).toBe(0);
  });
});
