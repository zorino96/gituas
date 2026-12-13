import { beforeEach, describe, expect, it, vi } from "vitest";

// The account snapshot tells a Free workspace that AI pictures and videos come with a paid plan (they are not "0 left, back next month"),
// keeps its small words allowance as a real percentage, and still says "0 left" for a paid plan that really spent its month.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn() },
  product: { findMany: vi.fn() },
  conversationMessage: { count: vi.fn() },
  shopRule: { groupBy: vi.fn() },
}));
const plans = vi.hoisted(() => ({ limitsOf: vi.fn() }));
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

import { loadAssistantState } from "@/lib/assistant/state";
import { tenantLimits } from "@/lib/shop/plans";

const conns = { facebook: { connected: true }, instagram: { connected: false }, tiktok: { connected: false }, youtube: { connected: false } };

beforeEach(() => {
  vi.resetAllMocks();
  db.store.findMany.mockResolvedValue([{ id: "s1", name: "Shop A", plan: "FREE", planPaidUntil: null, fbPageId: "fb1", igUserId: null, igUsername: null, automationEnabled: true, pausedReason: null, aiReplies: false, autoMode: "OFF", autoPerDay: 1, videoAutoMode: "OFF" }]);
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
