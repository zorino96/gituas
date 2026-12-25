import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  usage: new Map<string, number>(),
  plans: [] as string[],
  tenant: { kind: "MERCHANT", aiCreditUsd: 0 as number | null, aiStarterGrantedAt: new Date() as Date | null, gituasPlan: "PRO" as string | null, gituasPaidUntil: new Date(Date.now() + 86_400_000) as Date | null },
}));
const key = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;

vi.mock("@/lib/db", () => ({
  db: {
    usage: {
      findMany: vi.fn(async ({ where }: { where: { tenantId: string; month: string; metric: { in: string[] } } }) =>
        where.metric.in.filter((m) => st.usage.has(`${where.tenantId}|${where.month}|${m}`)).map((metric) => ({ metric, count: st.usage.get(`${where.tenantId}|${where.month}|${metric}`)! })),
      ),
      upsert: vi.fn(async ({ where, create, update }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
        const k = key(where.tenantId_month_metric);
        st.usage.set(k, st.usage.has(k) ? st.usage.get(k)! + update.count.increment : create.count);
      }),
      findUnique: vi.fn(async ({ where }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } } }) => {
        if (where.tenantId_month_metric.month === "welcome") return { count: 1 }; // the welcome gift counts as already given
        const c = st.usage.get(key(where.tenantId_month_metric));
        return c === undefined ? null : { count: c };
      }),
      // As in Postgres, the row is changed only while it meets the condition of the statement.
      updateMany: vi.fn(async ({ where, data }: { where: { tenantId: string; month: string; metric: string; count: { gte?: number; lt?: number; lte?: number } }; data: { count: { increment?: number; decrement?: number } } }) => {
        const k = key(where);
        const c = st.usage.get(k);
        const f = where.count;
        if (c === undefined || (f.gte !== undefined && !(c >= f.gte)) || (f.lt !== undefined && !(c < f.lt)) || (f.lte !== undefined && !(c <= f.lte))) return { count: 0 };
        st.usage.set(k, c + (data.count.increment ?? 0) - (data.count.decrement ?? 0));
        return { count: 1 };
      }),
    },
    store: { findMany: vi.fn(async () => st.plans.map((plan) => ({ plan, planPaidUntil: null }))) },
    tenant: { findUnique: vi.fn(async () => ({ ...st.tenant })) },
    // The clamped spend and the top-up of credit.ts.
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
      const q = strings.join("?");
      if (q.includes(">=") && (st.tenant.aiCreditUsd ?? 0) < (v[0] as number) - 1e-9) return 0; // takeCredit: all of it or nothing
      if (q.includes("GREATEST")) st.tenant.aiCreditUsd = Math.max(0, (st.tenant.aiCreditUsd ?? 0) - (v[0] as number));
      else st.tenant.aiCreditUsd = (st.tenant.aiCreditUsd ?? 0) + (v[0] as number);
      return 1;
    }),
  },
}));

import { chargeAllowance, chargeRender, chargeVideoRender, decideRenderCharge, refundAllowance, refundRender, refundVideoRender, rendersSpendCredit, STORY_EXTRA_USD } from "@/lib/ai/render-spend";
import { spentOf } from "@/lib/ai/meter";
import { RENDER_USD } from "@/lib/billing/economics";
import { AI_PLAN_LIMITS, SHOP_LIMITS } from "@/lib/shop/plans";
import { monthKey } from "@/lib/billing/month";
import { TOPUP_MARGIN } from "@/lib/billing/prices";

const W = "ws1";
const spentUsd = async () => (await spentOf(W)).total / 1e6;

beforeEach(() => {
  st.usage.clear();
  st.plans = [];
  st.tenant = { kind: "MERCHANT", aiCreditUsd: 0, aiStarterGrantedAt: new Date(), gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + 86_400_000) };
});

describe("decideRenderCharge", () => {
  it("takes a render out of the allowance first", () => {
    expect(decideRenderCharge({ allowanceUsd: 4, spentMicro: 0, creditUsd: 0, costUsd: 0.1 })).toEqual({ ok: true, creditUsd: 0 });
  });

  it("leaves the rest of the allowance for essential work past the optional share: the balance pays the whole render, or it is refused", () => {
    const d = decideRenderCharge({ allowanceUsd: 4, spentMicro: 2.9e6, creditUsd: 5, costUsd: 0.1 });
    expect(d).toMatchObject({ ok: true });
    if (d.ok) expect(d.creditUsd).toBeCloseTo(0.1 * (1 + TOPUP_MARGIN));
    expect(decideRenderCharge({ allowanceUsd: 4, spentMicro: 2.9e6, creditUsd: 0, costUsd: 0.1 })).toEqual({ ok: false });
    expect(decideRenderCharge({ allowanceUsd: 4, spentMicro: 2.8e6 - 1, creditUsd: 0, costUsd: 0.1 })).toEqual({ ok: true, creditUsd: 0 });
  });

  it("charges the top-up balance at cost plus the margin once the allowance is spent", () => {
    const d = decideRenderCharge({ allowanceUsd: 4, spentMicro: 4e6, creditUsd: 5, costUsd: 0.1 });
    expect(d).toMatchObject({ ok: true });
    if (d.ok) expect(d.creditUsd).toBeCloseTo(0.1 * (1 + TOPUP_MARGIN));
  });

  it("refuses when the balance cannot cover the whole render (it never goes below zero)", () => {
    expect(decideRenderCharge({ allowanceUsd: 4, spentMicro: 4e6, creditUsd: 0.05, costUsd: 0.1 })).toEqual({ ok: false });
    expect(decideRenderCharge({ allowanceUsd: 4, spentMicro: 4e6, creditUsd: 0, costUsd: 0.1 })).toEqual({ ok: false });
  });
});

describe("chargeRender", () => {
  it("records a video, a picture and a note in the allowance counter of a paid AI plan", async () => {
    expect(await chargeRender(W, "video")).toEqual({ ok: true, charged: true });
    expect(await chargeRender(W, "image")).toEqual({ ok: true, charged: true });
    expect(await chargeRender(W, "note")).toEqual({ ok: true, charged: true });
    expect(await spentUsd()).toBeCloseTo(RENDER_USD.video + RENDER_USD.image + RENDER_USD.note);
  });

  it("leaves a workspace without a paid AI plan alone (legacy store plans, Free, lapsed)", async () => {
    st.tenant.gituasPlan = "FREE";
    expect(await chargeRender(W, "video")).toEqual({ ok: true, charged: false });
    st.tenant.gituasPlan = "PRO";
    st.tenant.gituasPaidUntil = new Date(Date.now() - 1000);
    expect(await chargeRender(W, "image")).toEqual({ ok: true, charged: false });
    expect(await spentUsd()).toBe(0);
  });

  it("leaves a test account (UNLIMITED) alone", async () => {
    st.plans = ["UNLIMITED"];
    expect(await rendersSpendCredit(W)).toBe(false);
    expect(await chargeRender(W, "video")).toEqual({ ok: true, charged: false });
    expect(await spentUsd()).toBe(0);
  });

  it("past the optional part takes the whole render from the balance, and without a balance refuses it", async () => {
    st.tenant.aiCreditUsd = 3;
    st.usage.set(`${W}|${monthKey()}|ai_micro`, AI_PLAN_LIMITS.PRO.aiUsd * 0.7e6);
    expect(await chargeRender(W, "image")).toEqual({ ok: true, charged: true });
    expect(st.tenant.aiCreditUsd).toBeCloseTo(3 - RENDER_USD.image * (1 + TOPUP_MARGIN));
    expect(await spentUsd()).toBeCloseTo(AI_PLAN_LIMITS.PRO.aiUsd * 0.7);
    st.tenant.aiCreditUsd = 0;
    expect(await chargeRender(W, "image")).toEqual({ ok: false });
    expect(await spentUsd()).toBeCloseTo(AI_PLAN_LIMITS.PRO.aiUsd * 0.7);
  });

  it("spends the balance at cost +30 % after the allowance, then refuses at zero without going negative", async () => {
    st.tenant.aiCreditUsd = 0.2;
    st.usage.set(`${W}|${monthKey()}|ai_micro`, AI_PLAN_LIMITS.PRO.aiUsd * 1e6);
    expect(await chargeRender(W, "image")).toEqual({ ok: true, charged: true });
    expect(st.tenant.aiCreditUsd).toBeCloseTo(0.2 - RENDER_USD.image * (1 + TOPUP_MARGIN));
    expect(await chargeRender(W, "image")).toEqual({ ok: false });
    expect(st.tenant.aiCreditUsd!).toBeGreaterThanOrEqual(0);
  });
});

describe("refundRender", () => {
  it("takes a charge back off the allowance counter", async () => {
    await chargeRender(W, "video");
    await refundRender(W, "video");
    expect(await spentUsd()).toBeCloseTo(0);
  });

  it("gives what went to the balance back to the balance", async () => {
    st.tenant.aiCreditUsd = 1;
    st.usage.set(`${W}|${monthKey()}|ai_micro`, AI_PLAN_LIMITS.PRO.aiUsd * 1e6);
    await chargeRender(W, "video");
    const after = st.tenant.aiCreditUsd!;
    expect(after).toBeLessThan(1);
    await refundRender(W, "video");
    expect(st.tenant.aiCreditUsd!).toBeCloseTo(1);
  });

  it("does nothing for a workspace that was never charged", async () => {
    st.tenant.gituasPlan = "FREE";
    st.tenant.aiCreditUsd = 1;
    await refundRender(W, "video");
    expect(st.tenant.aiCreditUsd).toBe(1);
  });
});

describe("chargeAllowance (a cost every plan pays from its allowance: an AI voice note)", () => {
  it("charges a shop-plan workspace too, where a render would be free", async () => {
    st.tenant.gituasPlan = null;
    st.plans = ["MERCHANT"];
    expect(await chargeRender(W, "story")).toEqual({ ok: true, charged: false });
    expect(await chargeAllowance(W, 0.09)).toEqual({ ok: true, charged: true });
    expect(await spentUsd()).toBeCloseTo(0.09);
    await refundAllowance(W, 0.09);
    expect(await spentUsd()).toBeCloseTo(0);
  });

  it("stops a free shop at the optional share of its small allowance", async () => {
    st.tenant.gituasPlan = null;
    st.plans = ["FREE"];
    st.usage.set(`${W}|${monthKey()}|ai_micro`, Math.ceil(SHOP_LIMITS.FREE.aiUsd * 1e6 * 0.7));
    expect(await chargeAllowance(W, 0.01)).toEqual({ ok: false });
  });

  it("refuses a workspace with no allowance and no balance: the voice is never free", async () => {
    st.tenant.gituasPlan = null;
    st.plans = [];
    expect(await chargeAllowance(W, 0.01)).toEqual({ ok: false });
    expect(await spentUsd()).toBe(0);
    st.tenant.aiCreditUsd = 1;
    expect(await chargeAllowance(W, 0.01)).toEqual({ ok: true, charged: true });
    expect(st.tenant.aiCreditUsd!).toBeLessThan(1);
  });
});

describe("a story video on a paid AI plan", () => {
  it("is charged and given back as a story (about twice an ad's voice)", async () => {
    await chargeRender(W, "story");
    expect(await spentUsd()).toBeCloseTo(RENDER_USD.story);
    await refundRender(W, "story");
    expect(await spentUsd()).toBeCloseTo(0);
  });
});

describe("chargeVideoRender (every story is paid for, on every plan)", () => {
  it("on a paid AI plan takes the whole render, an ad or a story, and gives it back", async () => {
    expect(await chargeVideoRender(W, false)).toEqual({ ok: true, charged: true });
    expect(await spentUsd()).toBeCloseTo(RENDER_USD.video);
    await refundVideoRender(W, false);
    expect(await chargeVideoRender(W, true)).toEqual({ ok: true, charged: true });
    expect(await spentUsd()).toBeCloseTo(RENDER_USD.story);
    await refundVideoRender(W, true);
    expect(await spentUsd()).toBeCloseTo(0);
  });

  it("on a store plan an ad takes nothing (the video count pays for it) and a story takes only its extra voice", async () => {
    st.tenant.gituasPlan = null;
    st.plans = ["MERCHANT"];
    expect(await chargeVideoRender(W, false)).toEqual({ ok: true, charged: false });
    expect(await spentUsd()).toBe(0);
    expect(STORY_EXTRA_USD).toBeGreaterThan(0);
    expect(await chargeVideoRender(W, true)).toEqual({ ok: true, charged: true });
    expect(await spentUsd()).toBeCloseTo(STORY_EXTRA_USD);
    await refundVideoRender(W, true);
    expect(await spentUsd()).toBeCloseTo(0);
  });

  it("takes nothing, and says so, when the caller read a plan with no count and it cannot be read again here", async () => {
    st.tenant.gituasPlan = null; // the second read of the plan came back empty
    st.plans = ["FREE"];
    expect(await chargeVideoRender(W, true, true)).toEqual({ ok: true, charged: false });
    expect(await chargeVideoRender(W, false, true)).toEqual({ ok: true, charged: false });
    expect(await spentUsd()).toBe(0);
  });

  it("refuses a story on a store plan when what is left of the allowance cannot cover it, and takes nothing", async () => {
    st.tenant.gituasPlan = null;
    st.plans = ["MERCHANT"];
    const used = Math.ceil(SHOP_LIMITS.MERCHANT.aiUsd * 1e6 * 0.7);
    st.usage.set(`${W}|${monthKey()}|ai_micro`, used);
    expect(await chargeVideoRender(W, true)).toEqual({ ok: false });
    expect((await spentOf(W)).total).toBe(used);
    // an ad still goes through: its voice is in the plan's video count
    expect(await chargeVideoRender(W, false)).toEqual({ ok: true, charged: false });
  });

  it("leaves a test account (UNLIMITED) alone", async () => {
    st.tenant.gituasPlan = null;
    st.plans = ["UNLIMITED"];
    expect(await chargeVideoRender(W, true)).toEqual({ ok: true, charged: false });
    expect(await spentUsd()).toBe(0);
  });
});
