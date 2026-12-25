import { beforeEach, describe, expect, it, vi } from "vitest";

// The account snapshot tells a Free workspace that AI pictures and videos come with a paid plan (they are not "0 left, back next month"),
// keeps its small words allowance as a real percentage, and still says "0 left" for a paid plan that really spent its month.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn() },
  product: { findMany: vi.fn() },
  conversationMessage: { count: vi.fn() },
  shopRule: { groupBy: vi.fn() },
  tenant: { findUnique: vi.fn() },
}));
const plans = vi.hoisted(() => ({ limitsOf: vi.fn(), aiPlanOf: vi.fn() }));
const meter = vi.hoisted(() => ({ allowanceOf: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/shop/tenant-plans", () => plans);
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: meter.allowanceOf, OPTIONAL_SHARE: 0.7 }));
vi.mock("@/lib/ai/image", () => ({ imageEnabled: vi.fn(() => true) }));
vi.mock("@/lib/ai/image-left", () => ({ imagesLeft: vi.fn(async () => ({ month: 0 })) }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: vi.fn(() => true) }));
vi.mock("@/lib/advideo/limits", () => ({
  workspaceVideos: vi.fn(async () => ({ LITE: { limit: 16, used: 16, left: 0 }, PRO: { limit: 0, used: 0, left: 0 }, today: { used: 0, max: 1 } })),
}));

import { workspaceVideos } from "@/lib/advideo/limits";
import { imagesLeft } from "@/lib/ai/image-left";
import { loadAssistantState } from "@/lib/assistant/state";
import { tenantLimits } from "@/lib/shop/plans";

const conns = { facebook: { connected: true }, instagram: { connected: false }, tiktok: { connected: false }, youtube: { connected: false } };

beforeEach(() => {
  vi.resetAllMocks();
  db.store.findMany.mockResolvedValue([{ id: "s1", name: "Shop A", plan: "FREE", planPaidUntil: null, fbPageId: "fb1", igUserId: null, igUsername: null, automationEnabled: true, pausedReason: null, aiReplies: false, autoMode: "OFF", autoPerDay: 1, videoAutoMode: "OFF" }]);
  plans.aiPlanOf.mockResolvedValue(null);
  db.product.findMany.mockResolvedValue([]);
  db.conversationMessage.count.mockResolvedValue(0);
});

describe("the snapshot's AI lines", () => {
  it("Free: pictures and videos are not in the plan, the words allowance is real and can read 100", async () => {
    plans.limitsOf.mockResolvedValue(tenantLimits(["FREE"]));
    meter.allowanceOf.mockResolvedValue({ percent: 100, totalUsd: 0.08 });
    const s = await loadAssistantState("t1", conns);
    expect(s.aiPicturesAndVideosNotInPlan).toMatch(/AI pictures and AI videos come with a paid plan/);
    expect(s.aiPicturesAndVideosNotInPlan).toMatch(/NOT used up/);
    expect(s.aiPicturesAndVideosNotInPlan).toMatch(/Upgrade link/);
    expect(s.aiAllowance).toEqual({ percentUsed: 100, optionalFeaturesStopAtPercent: 70 });
    expect(s.aiVideos).toBeUndefined();
    expect(s.aiPicturesLeft).toBeUndefined();
  });

  it("a paid plan that spent its month: 0 left is told as it is, with no 'not in the plan' note", async () => {
    plans.limitsOf.mockResolvedValue(tenantLimits(["MERCHANT"]));
    meter.allowanceOf.mockResolvedValue({ percent: 40, totalUsd: 1.25 });
    const s = await loadAssistantState("t1", conns);
    expect(s.aiPicturesAndVideosNotInPlan).toBeUndefined();
    expect(s.aiVideos).toMatchObject({ leftThisMonthFastModel: 0 });
    expect(s.aiPicturesLeft).toEqual({ month: 0 });
    expect(s.aiAllowance).toMatchObject({ percentUsed: 40 });
  });

  it("a test code (unlimited) is never told it has none", async () => {
    plans.limitsOf.mockResolvedValue(tenantLimits(["UNLIMITED"]));
    meter.allowanceOf.mockResolvedValue({ percent: 1, totalUsd: 100 });
    expect((await loadAssistantState("t1", conns)).aiPicturesAndVideosNotInPlan).toBeUndefined();
  });

  it("when the limits cannot be read nothing is claimed either way", async () => {
    plans.limitsOf.mockRejectedValue(new Error("down"));
    meter.allowanceOf.mockResolvedValue({ percent: 10, totalUsd: 0.08 });
    const s = await loadAssistantState("t1", conns);
    expect(s.aiPicturesAndVideosNotInPlan).toBeUndefined();
  });
});

describe("the snapshot's plan", () => {
  const store = { id: "s1", name: "Shop A", plan: "FREE", planPaidUntil: null as Date | null, fbPageId: "fb1", igUserId: null, igUsername: null, automationEnabled: true, pausedReason: null, aiReplies: false, autoMode: "OFF", autoPerDay: 1, videoAutoMode: "OFF" };
  const state = async () => {
    plans.limitsOf.mockResolvedValue(tenantLimits(["FREE"]));
    meter.allowanceOf.mockResolvedValue({ percent: 10, totalUsd: 5 });
    return loadAssistantState("t1", conns);
  };

  it.each(["BASIC", "PRO", "MAX"])("a buyer of the %s AI plan is never told Free", async (plan) => {
    plans.aiPlanOf.mockResolvedValue(plan);
    db.tenant.findUnique.mockResolvedValue({ gituasPaidUntil: new Date("2099-01-02T00:00:00Z") });
    const s = await state();
    expect(s.activePlan).toBe(plan);
    expect(s.shops[0]).toMatchObject({ plan, paidUntil: "2099-01-02", planDaysRanOut: false });
    expect(JSON.stringify(s)).not.toContain('"FREE"');
  });

  it("keeps an older shop plan beside the AI plan, and without an AI plan the best shop plan in force counts", async () => {
    db.store.findMany.mockResolvedValue([store, { ...store, id: "s2", plan: "MERCHANT" }, { ...store, id: "s3", plan: "MAX", planPaidUntil: new Date(0) }]);
    const own = await state();
    expect(own.activePlan).toBe("MERCHANT");
    expect(own.shops.map((x) => x.plan)).toEqual(["FREE", "MERCHANT", "FREE"]);
    plans.aiPlanOf.mockResolvedValue("PRO");
    db.tenant.findUnique.mockRejectedValue(new Error("down"));
    const ai = await state();
    expect(ai.activePlan).toBe("PRO");
    expect(ai.shops.map((x) => x.olderShopPlan)).toEqual([undefined, "MERCHANT", undefined]);
  });

  it("a test code stands above a paid plan", async () => {
    db.store.findMany.mockResolvedValue([{ ...store, plan: "UNLIMITED" }]);
    plans.aiPlanOf.mockResolvedValue("PRO");
    db.tenant.findUnique.mockResolvedValue({ gituasPaidUntil: new Date("2099-01-02T00:00:00Z") });
    const s = await state();
    expect(s.activePlan).toBe("UNLIMITED");
    expect(s.shops[0]).toMatchObject({ plan: "UNLIMITED", paidUntil: null, planDaysRanOut: false });
  });

  it("without any plan it is Free", async () => {
    expect((await state()).activePlan).toBe("FREE");
  });

  it("does not say the owner switched the replies off, and gives no posts a day while automatic posts are off", async () => {
    db.store.findMany.mockResolvedValue([{ ...store, automationEnabled: false }, { ...store, autoMode: "DRAFT", autoPerDay: 2 }]);
    const s = await state();
    expect(s.shops[0].automaticReplies).toMatch(/^off .*starts off for a new shop/);
    expect(s.shops[0].automaticReplies).not.toContain("by the owner");
    expect(s.shops.map((x) => x.autoPostsPerDay)).toEqual([undefined, 2]);
  });
});

// A paid AI plan has no counts, and past 70% of the allowance a top-up balance still pays: the snapshot says both.
describe("the snapshot of a paid AI plan", () => {
  it("tells what was made and what the AI credit still pays for, never a count of the plan", async () => {
    plans.aiPlanOf.mockResolvedValue("BASIC");
    db.tenant.findUnique.mockResolvedValue(null);
    plans.limitsOf.mockResolvedValue(tenantLimits(["FREE"], "BASIC"));
    meter.allowanceOf.mockResolvedValue({ percent: 74, totalUsd: 1, creditUsd: 3 });
    vi.mocked(workspaceVideos).mockResolvedValueOnce({ LITE: { limit: 3000, used: 17, left: 22 }, PRO: { limit: 0, used: 0, left: 0 }, today: { used: 0, max: 1 }, byCredit: true });
    vi.mocked(imagesLeft).mockResolvedValueOnce({ month: 40, used: 7, byCredit: true });
    const s = await loadAssistantState("t1", conns);
    expect(s.aiAllowance).toMatchObject({ percentUsed: 74, optionalFeaturesStopAtPercent: 70, optionalFeaturesGoOnFromTopUp: true });
    expect(s.aiVideos).toEqual({ madeThisMonth: 17, moreFromAiCredit: 22, aStoryCostsAboutTwice: true });
    expect(s.aiPicturesLeft).toEqual({ madeThisMonth: 7, moreFromAiCredit: 40 });
    expect(s.planHasNoCount).toMatch(/AI credit is the only limit/);
    expect(JSON.stringify(s)).not.toContain("3000");
  });
});
