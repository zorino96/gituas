import { beforeEach, describe, expect, it, vi } from "vitest";

// smartShortage: the refusals smartTry would make, asked without writing anything. The real gate is used; what it and the
// count and the allowance read is stubbed.

const db = vi.hoisted(() => ({ store: { findUnique: vi.fn(), findMany: vi.fn() }, invoice: { findFirst: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/billing/free-trial", () => ({ trialOf: vi.fn(), claimTrial: vi.fn(), accountsOfStore: vi.fn() }));
vi.mock("@/lib/ai/credit", () => ({ creditOf: vi.fn() }));
vi.mock("@/lib/ai/meter", () => ({ chooseTier: vi.fn() }));
vi.mock("@/lib/shop/quota", () => ({ smartUsed: vi.fn() }));
vi.mock("@/lib/shop/tenant-plans", () => ({ capsOfStore: vi.fn(), workspacePlan: vi.fn() }));

import { creditOf } from "@/lib/ai/credit";
import { chooseTier } from "@/lib/ai/meter";
import { accountsOfStore, claimTrial, trialOf, type TrialState } from "@/lib/billing/free-trial";
import { SHOP_LIMITS } from "@/lib/shop/plans";
import { smartUsed } from "@/lib/shop/quota";
import { countUsedUp, smartShortage } from "@/lib/shop/smart-room";
import { capsOfStore, workspacePlan } from "@/lib/shop/tenant-plans";

const shop = { id: "s1", tenantId: "t1", plan: "FREE", planPaidUntil: null, aiReplies: true };
const trial = (state: TrialState) => vi.mocked(trialOf).mockResolvedValue(state);
const used: TrialState = { kind: "used", orders: 0, replies: 30, by: "replies" };
/** An older plan: the monthly count and the workspace pays. */
const paidOld = (count: number) => {
  vi.mocked(capsOfStore).mockResolvedValue(SHOP_LIMITS.MERCHANT);
  vi.mocked(workspacePlan).mockResolvedValue({ paid: true } as Awaited<ReturnType<typeof workspacePlan>>);
  vi.mocked(smartUsed).mockResolvedValue(count);
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(capsOfStore).mockResolvedValue(SHOP_LIMITS.FREE);
  vi.mocked(workspacePlan).mockResolvedValue({ paid: false } as Awaited<ReturnType<typeof workspacePlan>>);
  vi.mocked(creditOf).mockResolvedValue(0);
  vi.mocked(chooseTier).mockResolvedValue("haiku");
  vi.mocked(smartUsed).mockResolvedValue(0);
  vi.mocked(accountsOfStore).mockReturnValue([]);
});

describe("smartShortage", () => {
  it("says nothing, and reads nothing, when the owner did not switch AI replies on", async () => {
    expect(await smartShortage({ ...shop, aiReplies: false })).toBeNull();
    expect(capsOfStore).not.toHaveBeenCalled();
    expect(trialOf).not.toHaveBeenCalled();
  });

  it("trial_over: the trial is used and there is no balance", async () => {
    trial(used);
    expect(await smartShortage(shop)).toBe("trial_over");
  });

  it("after the trial a balance pays: no shortage", async () => {
    trial(used);
    vi.mocked(creditOf).mockResolvedValue(1);
    expect(await smartShortage(shop)).toBeNull();
    expect(chooseTier).toHaveBeenCalledWith({ scope: "t1" }, "haiku");
  });

  it("count: an older plan's month is used up and there is no balance", async () => {
    paidOld(400);
    expect(await smartShortage({ ...shop, plan: "MERCHANT" })).toBe("count");
    paidOld(399);
    expect(await smartShortage({ ...shop, plan: "MERCHANT" })).toBeNull();
  });

  it("a balance lifts the count of an older plan", async () => {
    paidOld(4_000);
    vi.mocked(creditOf).mockResolvedValue(0.5);
    expect(await smartShortage({ ...shop, plan: "MERCHANT" })).toBeNull();
  });

  it("the Free count is not lifted by a balance that was given (starter credit, welcome gift)", async () => {
    vi.mocked(smartUsed).mockResolvedValue(10);
    vi.mocked(creditOf).mockResolvedValue(0.25);
    db.invoice.findFirst.mockResolvedValue(null);
    expect(await countUsedUp(shop)).toBe(true);
    expect(db.invoice.findFirst).toHaveBeenCalledWith({ where: { tenantId: "t1", status: "PAID", env: "live", product: "CREDITS" }, select: { id: true } });
  });

  it("the Free count is lifted for a workspace that bought credit, and stands when that cannot be read", async () => {
    vi.mocked(smartUsed).mockResolvedValue(10);
    vi.mocked(creditOf).mockResolvedValue(0.25);
    db.invoice.findFirst.mockResolvedValue({ id: "i1" });
    expect(await countUsedUp(shop)).toBe(false);
    db.invoice.findFirst.mockRejectedValue(new Error("db"));
    expect(await countUsedUp(shop)).toBe(true);
  });

  it("asks for a bought top-up only when the count is used up and there is a balance", async () => {
    vi.mocked(creditOf).mockResolvedValue(0.25);
    vi.mocked(smartUsed).mockResolvedValue(9);
    expect(await countUsedUp(shop)).toBe(false);
    vi.mocked(creditOf).mockResolvedValue(0);
    vi.mocked(smartUsed).mockResolvedValue(10);
    expect(await countUsedUp(shop)).toBe(true);
    // A paid plan's count: any balance lifts it.
    vi.mocked(creditOf).mockResolvedValue(0.25);
    paidOld(400);
    expect(await countUsedUp({ ...shop, plan: "MERCHANT" })).toBe(false);
    expect(db.invoice.findFirst).not.toHaveBeenCalled();
  });

  it("allowance: the meter smartTry would use may not make the call", async () => {
    paidOld(1);
    vi.mocked(chooseTier).mockResolvedValue(null);
    expect(await smartShortage({ ...shop, plan: "MERCHANT" })).toBe("allowance");
    expect(chooseTier).toHaveBeenCalledWith({ scope: "t1" }, "haiku");
  });

  it("a running trial is asked on its own meter", async () => {
    trial({ kind: "active", orders: 0, replies: 3 });
    expect(await smartShortage(shop)).toBeNull();
    expect(chooseTier).toHaveBeenCalledWith({ scope: "t1", trial: true }, "haiku");
    expect(smartUsed).not.toHaveBeenCalled();
    vi.mocked(chooseTier).mockResolvedValue(null);
    expect(await smartShortage(shop)).toBe("allowance");
  });

  it("only reads: a trial still waiting for its claim is not claimed, and is no shortage", async () => {
    trial({ kind: "none", reason: "waiting" });
    db.store.findUnique.mockResolvedValue({ fbPageId: "p" });
    vi.mocked(accountsOfStore).mockReturnValue([{ platform: "FB_PAGE", externalId: "p" }]);
    expect(await smartShortage(shop)).toBeNull();
    expect(claimTrial).not.toHaveBeenCalled();
  });

  it("a failing read gives null", async () => {
    trial(used);
    vi.mocked(capsOfStore).mockRejectedValue(new Error("db"));
    expect(await smartShortage(shop)).toBeNull();
    paidOld(400);
    vi.mocked(smartUsed).mockRejectedValue(new Error("db"));
    expect(await smartShortage(shop)).toBeNull();
    paidOld(0);
    vi.mocked(chooseTier).mockRejectedValue(new Error("db"));
    expect(await smartShortage(shop)).toBeNull();
  });
});
