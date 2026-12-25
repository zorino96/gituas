// Optional work uses 70 % of the allowance and a top-up balance pays from there on; essential work uses all of it. Checked at the
// borders, under calls and renders that run at once, and over long random runs in which not one micro-dollar may leave the books.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => (await import("./fake-billing-db")).fakeDbModule());

import { allowanceOf, chooseTier, CREDIT_PAID, monthCostMicro, recordCostUsd, recordSpend, TOTAL } from "@/lib/ai/meter";
import { PERIOD_CREDIT, PERIOD_TOTAL, periodKey } from "@/lib/ai/period";
import { chargeAllowance, chargeRender, countRenders, refundAllowance, rendersLeft, type RenderKind } from "@/lib/ai/render-spend";
import { RENDER_USD } from "@/lib/billing/economics";
import { TOPUP_MARGIN } from "@/lib/billing/prices";
import { db } from "@/lib/db";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { balance, count, key, onPlan, reset, st } from "./fake-billing-db";

const FULL = AI_PLAN_LIMITS.BASIC.aiUsd * 1e6;
const SHARE = Math.round(FULL * 0.7);
const at = (percent: number) => Math.round((FULL * percent) / 100);
const withMargin = (usd: number) => usd * (1 + TOPUP_MARGIN);
const optional = { scope: "t1" };
const essential = { scope: "t1", essential: true };

beforeEach(() => reset(onPlan("BASIC")));

describe.each([
  // spent, optional without balance, essential without balance
  [69, "haiku", "haiku"],
  [70, null, "haiku"],
  [99, null, "haiku"],
  [100, null, null],
] as const)("with %i %% of the allowance used (without a balance: optional %s, essential %s)", (percent, opt, ess) => {
  it.each([
    ["optional", optional, opt],
    ["essential", essential, ess],
  ] as const)("an %s call goes on by its part of the allowance, or else the balance", async (_name, meter, without) => {
    st.usage.set(key(TOTAL), at(percent));
    expect(await chooseTier(meter, "haiku")).toBe(without);
    const a = await allowanceOf(meter);
    expect(meter === essential ? a.essentialOpen : a.optionalOpen).toBe(without !== null);
    st.tenant.aiCreditUsd = 1;
    expect(await chooseTier(meter, "haiku")).toBe("haiku");
    const b = await allowanceOf(meter);
    expect(b.optionalOpen && b.essentialOpen).toBe(true);

    // The booking follows the same line as the check: the part inside it is counted, the part past it is paid by the balance.
    const line = meter === essential ? FULL : SHARE;
    const inside = Math.min(1000, Math.max(0, line - at(percent)));
    await recordCostUsd(meter, 0.001);
    expect(count(TOTAL)).toBe(at(percent) + inside);
    expect(count(CREDIT_PAID)).toBe(1000 - inside);
    expect(balance()).toBeCloseTo(1 - withMargin((1000 - inside) / 1e6), 9);
  });

  it("a render is paid like optional work: the allowance under 70 %, then the whole of it from the balance", async () => {
    st.usage.set(key(TOTAL), at(percent));
    const fits = percent < 70;
    expect(await chargeRender("t1", "image")).toEqual(fits ? { ok: true, charged: true } : { ok: false });
    expect(count(TOTAL)).toBe(at(percent) + (fits ? RENDER_USD.image * 1e6 : 0));
    st.tenant.aiCreditUsd = 1;
    // (Under 70 % the first render crossed the share, so this one comes from the balance in every case.)
    expect(await chargeRender("t1", "image")).toEqual({ ok: true, charged: true });
    expect(balance()).toBeCloseTo(1 - withMargin(RENDER_USD.image), 9);
  });
});

describe("a call that starts under the line and ends past it", () => {
  it("is never lost: what the balance cannot pay stays counted in the allowance", async () => {
    st.usage.set(key(TOTAL), SHARE - 1);
    expect(await chooseTier(optional, "haiku")).toBe("haiku");
    await recordCostUsd(optional, 0.5);
    expect(count(TOTAL)).toBe(SHARE - 1 + 500_000);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(balance()).toBe(0);
  });

  it("has nothing left to take on a zero allowance: a balance pays all of it, else it is refused", async () => {
    reset(); // no plan and no shop: 0 allowance
    expect(await chooseTier(optional, "haiku")).toBeNull();
    expect(await chooseTier(essential, "haiku")).toBeNull();
    expect(await chargeAllowance("t1", 0.1)).toEqual({ ok: false });
    st.tenant.aiCreditUsd = 1;
    expect(await chooseTier(optional, "opus")).toBe("haiku");
    await recordCostUsd(optional, 0.1);
    expect(count(TOTAL)).toBe(0);
    expect(count(CREDIT_PAID)).toBe(100_000);
  });

  it("never gives Opus past the line, and no Opus at all when it is switched off", async () => {
    reset({ ...onPlan("MAX"), aiCreditUsd: 1 });
    st.usage.set(key(TOTAL), AI_PLAN_LIMITS.MAX.aiUsd * 0.7e6);
    expect(await chooseTier(optional, "opus")).toBe("haiku");
    expect(await chooseTier(essential, "opus")).toBe("opus");
    vi.stubEnv("AI_OPUS_ENABLED", "0");
    expect(await chooseTier(essential, "opus")).toBe("haiku");
    vi.unstubAllEnvs();
  });

  it("is counted as the workspace's cost of the month whoever paid it", async () => {
    st.tenant.aiCreditUsd = 5;
    st.usage.set(key(TOTAL), SHARE);
    await recordCostUsd(optional, 0.25);
    expect(await monthCostMicro("t1")).toBe(SHARE + 250_000);
  });
});

describe("renders started together", () => {
  const cost = RENDER_USD.image * 1e6;
  const many = () => Promise.all(Array.from({ length: 50 }, () => chargeRender("t1", "image")));

  it("50 with room for 3 give exactly 3", async () => {
    const start = SHARE - 2 * cost - 1;
    st.usage.set(key(TOTAL), start);
    const r = await many();
    expect(r.filter((x) => x.ok)).toHaveLength(3);
    expect(count(TOTAL)).toBe(start + 3 * cost);
    expect(balance()).toBe(0);
  });

  it("and with a balance for 2 more, exactly 5", async () => {
    const start = SHARE - 2 * cost - 1;
    st.usage.set(key(TOTAL), start);
    st.tenant.aiCreditUsd = 2 * withMargin(RENDER_USD.image);
    const r = await many();
    expect(r.filter((x) => x.ok)).toHaveLength(5);
    expect(count(TOTAL)).toBe(start + 3 * cost);
    expect(count(CREDIT_PAID)).toBe(2 * cost);
    expect(balance()).toBeCloseTo(0, 9);
  });

  it("refuses the render when the charge cannot be written: nothing is made that is in no books", async () => {
    st.tenant.aiCreditUsd = 1;
    const broken = vi.spyOn(db.usage, "updateMany").mockRejectedValueOnce(new Error("db down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await chargeRender("t1", "image")).toEqual({ ok: false });
      expect(balance()).toBe(1);
      expect(count(TOTAL)).toBe(0);
    } finally {
      broken.mockRestore();
      log.mockRestore();
    }
  });
});

// A small seeded generator, so a failure can be replayed.
const rng = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

describe("countRenders", () => {
  it("is null for a workspace whose renders are limited by counts", async () => {
    reset();
    expect(await rendersLeft("t1", "image")).toBeNull();
  });

  it("agrees with charging one after the other until the first refusal", async () => {
    // Allowances from nothing to a big plan; on the small ones one story is more than the reserved 30 %.
    const workspaces = [
      { aiUsd: 0, stores: [], tenant: {} },
      { aiUsd: 0.08, stores: [{ plan: "FREE", planPaidUntil: null }], tenant: {} },
      { aiUsd: 1.25, stores: [{ plan: "MERCHANT", planPaidUntil: null }], tenant: {} },
      { aiUsd: AI_PLAN_LIMITS.BASIC.aiUsd, stores: [], tenant: onPlan("BASIC") },
    ];
    const kinds: RenderKind[] = ["video", "story", "image", "note"];
    for (let h = 1; h <= 120; h++) {
      const r = rng(h * 104729);
      const w = workspaces[Math.floor(r() * workspaces.length)];
      const kind = kinds[Math.floor(r() * (w.aiUsd > 2 ? 3 : 4))];
      const costUsd = RENDER_USD[kind];
      const spentMicro = Math.floor(r() * w.aiUsd * 1.1e6);
      const creditUsd = r() < 0.4 ? 0 : r() * 0.8;
      reset({ ...w.tenant, aiCreditUsd: creditUsd });
      st.stores = w.stores.map((s) => ({ ...s }));
      st.usage.set(key(TOTAL), spentMicro);
      let made = 0;
      while (made < 2000 && (await chargeAllowance("t1", costUsd)).ok) made++;
      expect(countRenders({ allowanceUsd: w.aiUsd, spentMicro, creditUsd, costUsd }), `case ${h}`).toBe(made);
      expect(balance(), `case ${h}`).toBeGreaterThanOrEqual(0);
    }
  }, 120_000);
});

describe("over long random runs of calls, renders and refunds", () => {
  it.each([
    ["the calendar month", false],
    ["a paid period", true],
  ])("nothing is lost from the books in %s", async (_name, paid) => {
    const start = new Date(Date.now() - 86_400_000);
    const inPeriod = paid ? { gituasPeriodStart: start, gituasPeriodEnd: new Date(Date.now() + 10 * 86_400_000) } : {};
    const row = (metric: string) => st.usage.get(`t1|${periodKey(start)}|${metric}`) ?? 0;
    for (let h = 1; h <= 25; h++) {
      const r = rng(h * 6151);
      const loaded = r() * 3;
      reset({ ...onPlan("BASIC"), ...inPeriod, aiCreditUsd: loaded });
      let made = 0; // micro-dollars of everything that was made and not given back
      let textCalls = 0;
      const renders: number[] = []; // the price of each charged render that may still fail
      const one = async () => {
        const what = r();
        if (what < 0.55) {
          textCalls++;
          const meter = r() < 0.5 ? optional : essential;
          const cost = r() < 0.5 ? await recordSpend(meter, "haiku", Math.floor(r() * 60_000), Math.floor(r() * 8000)) : await recordCostUsd(meter, r() * 0.1);
          made += cost;
        } else if (what < 0.85) {
          const usd = RENDER_USD[(["video", "story", "image", "note"] as const)[Math.floor(r() * 4)]];
          if ((await chargeAllowance("t1", usd)).ok) {
            made += Math.round(usd * 1e6);
            renders.push(usd);
          }
        } else {
          const usd = renders.pop();
          if (usd !== undefined) {
            made -= Math.round(usd * 1e6);
            await refundAllowance("t1", usd);
          }
        }
      };
      for (let step = 0; step < 60; step++) await Promise.all(Array.from({ length: 1 + Math.floor(r() * 4) }, one));

      expect(count(TOTAL) + count(CREDIT_PAID), `history ${h}`).toBe(made);
      if (paid) expect(row(PERIOD_TOTAL) + row(PERIOD_CREDIT), `history ${h}`).toBe(made);
      expect(balance(), `history ${h}`).toBeGreaterThanOrEqual(0);
      // The balance lost what it paid plus the margin; a call that took the last of it may round by up to 1.3 micro-dollars.
      const charged = loaded - balance();
      const owed = withMargin(count(CREDIT_PAID) / 1e6);
      expect(charged, `history ${h}`).toBeGreaterThanOrEqual(owed - 1e-9);
      expect(charged - owed, `history ${h}`).toBeLessThanOrEqual(textCalls * 1.3e-6 + 1e-9);
    }
  }, 120_000);
});
