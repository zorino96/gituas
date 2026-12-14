import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), findUnique: vi.fn() },
  tenant: { findUnique: vi.fn() },
  audienceInsight: { findMany: vi.fn() },
  conversationMessage: { count: vi.fn(), findMany: vi.fn() },
  postAutomation: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
  automationTemplate: { findMany: vi.fn() },
  product: { findMany: vi.fn() },
  outboxJob: { count: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/shop/smart-gate", () => ({ smartGate: vi.fn(async () => ({ kind: "old", state: { kind: "off" } })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 0), smartUsed: vi.fn(async () => 0), countAiVary: vi.fn() }));

import { BOOST_NO_CAP, dailyAllowance } from "@/lib/boost/cache";
import { refreshStaleAudiences } from "@/lib/orders/ai-audience";
import { aiPlanInForce, AI_PLANS, paidStoreWhere, PLAN_SELECT, planInForceFrom, SHOP_LIMITS, STORE_PLANS, storeCaps, workspacePlanFrom } from "@/lib/shop/plans";
import { loadShopState } from "@/lib/shop/state";
import { capsOfStore, planInForce, subscribedOf, workspacePlan } from "@/lib/shop/tenant-plans";

const DAY = 86_400_000;
const now = Date.now();
const soon = new Date(now + DAY);
const past = new Date(now - DAY);
const store = (plan = "FREE", planPaidUntil: Date | null = null) => ({ id: "s1", tenantId: "t1", plan, planPaidUntil });
const buys = (gituasPlan: string | null, gituasPaidUntil: Date | null = soon) => db.tenant.findUnique.mockResolvedValue({ gituasPlan, gituasPaidUntil });

beforeEach(() => {
  vi.clearAllMocks();
  db.tenant.findUnique.mockResolvedValue(null);
  db.store.findMany.mockResolvedValue([store()]);
  for (const t of [db.postAutomation, db.automationTemplate, db.product, db.audienceInsight]) t.findMany.mockResolvedValue([]);
  db.postAutomation.count.mockResolvedValue(0);
  db.outboxJob.count.mockResolvedValue(0);
});

describe("the plan in force", () => {
  it("is the test code, then the AI plan, then the shop's own plan, then FREE", () => {
    expect(planInForceFrom(store("UNLIMITED"), "PRO")).toMatchObject({ name: "UNLIMITED", paid: true });
    expect(planInForceFrom(store("MERCHANT", soon), "BASIC")).toMatchObject({ name: "BASIC", paid: true, own: "MERCHANT", ai: "BASIC" });
    expect(planInForceFrom(store("MERCHANT", soon), null)).toMatchObject({ name: "MERCHANT", paid: true, ai: null, lapsed: false });
    expect(planInForceFrom(store("MERCHANT", past), null)).toMatchObject({ name: "FREE", paid: false, own: "FREE", lapsed: true });
    expect(planInForceFrom(store("MERCHANT", past), "PRO")).toMatchObject({ name: "PRO", paid: true, own: "FREE" });
    expect(planInForceFrom(store("NOT_A_PLAN"), null)).toMatchObject({ name: "FREE", paid: false });
    expect(planInForceFrom(store(), "FREE")).toMatchObject({ name: "FREE", paid: false, ai: null });
  });

  it("never gives a limit below either of the two plans", () => {
    for (const own of STORE_PLANS) for (const ai of AI_PLANS) {
      const { caps } = planInForceFrom(store(own, soon), ai);
      for (const k of ["repliesPerDay", "aiVaryPerMonth", "smartPerMonth", "voiceNotesPerDay"] as const) {
        expect(caps[k], `${own}+${ai} ${k}`).toBeGreaterThanOrEqual(Math.max(SHOP_LIMITS[own][k], storeCaps("FREE", ai)[k]));
      }
    }
  });

  it("counts an AI plan only until its date", () => {
    expect(aiPlanInForce({ gituasPlan: "PRO", gituasPaidUntil: soon })).toBe("PRO");
    expect(aiPlanInForce({ gituasPlan: "PRO", gituasPaidUntil: past })).toBeNull();
    expect(aiPlanInForce({ gituasPlan: "PRO", gituasPaidUntil: null })).toBeNull();
    expect(aiPlanInForce({ gituasPlan: "FREE", gituasPaidUntil: soon })).toBeNull();
    expect(aiPlanInForce(null)).toBeNull();
  });

  it("of a workspace takes the best shop when there is no AI plan", () => {
    const shops = [store(), store("PRO", soon), store("MERCHANT"), store("MAX", past)];
    expect(workspacePlanFrom(shops, null)).toEqual({ name: "PRO", paid: true, ai: null, shops: ["FREE", "PRO", "MERCHANT", "FREE"] });
    expect(workspacePlanFrom(shops, "BASIC")).toMatchObject({ name: "BASIC", ai: "BASIC" });
    expect(workspacePlanFrom([...shops, store("UNLIMITED")], "BASIC").name).toBe("UNLIMITED");
    expect(workspacePlanFrom([], null)).toMatchObject({ name: "FREE", paid: false });
  });

  it("costs one query for a shop, and none for a test account; a failed read counts as no AI plan", async () => {
    buys("PRO");
    expect(await planInForce(store())).toMatchObject({ name: "PRO", paid: true });
    expect(db.tenant.findUnique).toHaveBeenCalledTimes(1);
    expect(db.store.findMany).not.toHaveBeenCalled();
    expect((await planInForce(store("UNLIMITED"))).name).toBe("UNLIMITED");
    expect(db.tenant.findUnique).toHaveBeenCalledTimes(1);
    db.tenant.findUnique.mockRejectedValue(new Error("down"));
    expect((await planInForce(store("MERCHANT", soon))).name).toBe("MERCHANT");
  });
});

describe("a buyer of the AI plan whose shops stay FREE in the database is never treated as Free", () => {
  beforeEach(() => void buys("BASIC"));

  it("has the plan's limits, and the workspace counts as paying", async () => {
    expect((await capsOfStore(store())).repliesPerDay).toBe(SHOP_LIMITS.MERCHANT.repliesPerDay);
    expect(await workspacePlan("t1")).toMatchObject({ name: "BASIC", paid: true });
    expect(await subscribedOf("t1")).toBe(true);
  });

  it("has no daily count of Boost analyses, as the older paid plans", async () => {
    expect(await dailyAllowance("t1")).toBe(BOOST_NO_CAP);
    buys(null);
    expect(await dailyAllowance("t1")).toBe(1);
  });

  it("sees its own plan on the replies screen", async () => {
    const s = await loadShopState("t1");
    expect(s.store && s.usage).toMatchObject({ plan: "BASIC", aiPlan: "BASIC", cap: SHOP_LIMITS.MERCHANT.repliesPerDay });
  });

  it("is found by the weekly reading of the audience", async () => {
    db.store.findMany.mockResolvedValue([]);
    await refreshStaleAudiences(now);
    expect(db.store.findMany.mock.calls[0][0].where).toEqual(paidStoreWhere(now));
    expect(paidStoreWhere(now).OR).toEqual([
      { plan: { not: "FREE" }, OR: [{ planPaidUntil: null }, { planPaidUntil: { gte: new Date(now) } }] },
      { tenant: { gituasPlan: { in: ["BASIC", "PRO", "MAX"] }, gituasPaidUntil: { gte: new Date(now) } } },
    ]);
  });

  it("is read with the two columns the function needs", () => {
    expect(PLAN_SELECT).toEqual({ plan: true, planPaidUntil: true });
  });
});
