import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { brandKit: { findUnique: vi.fn() }, product: { findMany: vi.fn() }, conversationMessage: { findMany: vi.fn() }, outboxJob: { findMany: vi.fn() }, invoice: { findFirst: vi.fn() } },
}));
vi.mock("@/lib/shop/quota", () => ({ smartUsed: vi.fn(), countSmart: vi.fn() }));
vi.mock("@/lib/shop/smart", async (orig) => ({ ...(await orig<typeof import("@/lib/shop/smart")>()), smartReply: vi.fn() }));
vi.mock("@/lib/shop/smart-gate", () => ({ smartGate: vi.fn() }));
vi.mock("@/lib/shop/tenant-plans", () => ({ capsOfStore: vi.fn(async () => ({ smartPerMonth: 10 })) }));
vi.mock("@/lib/billing/free-trial", () => ({ reserveTrialReply: vi.fn(), releaseTrialReply: vi.fn() }));
vi.mock("@/lib/ai/credit", () => ({ creditOf: vi.fn() }));

import { creditOf } from "@/lib/ai/credit";
import { db } from "@/lib/db";
import { releaseTrialReply, reserveTrialReply } from "@/lib/billing/free-trial";
import { countSmart, smartUsed } from "@/lib/shop/quota";
import { smartReply } from "@/lib/shop/smart";
import { smartGate } from "@/lib/shop/smart-gate";
import { smartTry, type SmartContext } from "@/lib/shop/smart-glue";
import { capsOfStore } from "@/lib/shop/tenant-plans";

const m = db as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const ctx = (): SmartContext => ({
  store: { id: "s1", tenantId: "t1", name: "Botolio", plan: "FREE", planPaidUntil: null, aiReplies: true, aiBrief: "", deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null },
  kind: "public",
  lang: "en",
  message: "How much?",
  product: null,
  waLink: null,
});
const gate = (kind: "old" | "trial" | "credit" | "blocked") => vi.mocked(smartGate).mockResolvedValue({ kind, state: { kind: "off" } });
const said = { text: "It is 25,000 IQD", needsOwner: false, unclear: false, model: "x" };

beforeEach(() => {
  vi.clearAllMocks();
  m.brandKit.findUnique.mockResolvedValue(null);
  m.product.findMany.mockResolvedValue([]);
  m.conversationMessage.findMany.mockResolvedValue([]);
  m.outboxJob.findMany.mockResolvedValue([]);
  vi.mocked(smartUsed).mockResolvedValue(0);
  vi.mocked(creditOf).mockResolvedValue(0);
  vi.mocked(reserveTrialReply).mockResolvedValue(true);
  vi.mocked(smartReply).mockResolvedValue(said);
});

describe("smartTry and the Free trial", () => {
  it("writes no AI reply after the trial (the fixed templates answer)", async () => {
    gate("blocked");
    expect(await smartTry(ctx())).toBeNull();
    expect(smartReply).not.toHaveBeenCalled();
    expect(reserveTrialReply).not.toHaveBeenCalled();
  });

  it("a trial reply is taken first, written with Haiku on the trial's own meter, and counted", async () => {
    gate("trial");
    expect(await smartTry(ctx())).toEqual(said);
    expect(reserveTrialReply).toHaveBeenCalledWith("t1");
    const ai = vi.mocked(smartReply).mock.calls[0][0].ai!;
    expect(ai.tier).toBe("haiku");
    expect(ai.meter).toEqual({ scope: "t1", trial: true });
    expect(countSmart).toHaveBeenCalledWith("s1");
    expect(releaseTrialReply).not.toHaveBeenCalled();
    // The monthly count of the old rules is not asked inside the trial.
    expect(smartUsed).not.toHaveBeenCalled();
  });

  it("a trial reply is given back when no text was sent", async () => {
    gate("trial");
    vi.mocked(smartReply).mockResolvedValue(null);
    expect(await smartTry(ctx())).toBeNull();
    expect(releaseTrialReply).toHaveBeenCalledWith("t1");
    expect(countSmart).not.toHaveBeenCalled();
    vi.mocked(smartReply).mockRejectedValue(new Error("boom"));
    expect(await smartTry(ctx())).toBeNull();
    expect(releaseTrialReply).toHaveBeenCalledTimes(2);
  });

  it("stops without calling the model when the last trial reply is gone", async () => {
    gate("trial");
    vi.mocked(reserveTrialReply).mockResolvedValue(false);
    expect(await smartTry(ctx())).toBeNull();
    expect(smartReply).not.toHaveBeenCalled();
    expect(releaseTrialReply).not.toHaveBeenCalled();
  });

  it("without a balance the plan's monthly count still stops a reply", async () => {
    gate("old");
    vi.mocked(smartUsed).mockResolvedValue(10);
    expect(await smartTry(ctx())).toBeNull();
    vi.mocked(smartUsed).mockResolvedValue(9);
    expect(await smartTry(ctx())).toEqual(said);
    expect(vi.mocked(smartReply).mock.calls[0][0].ai!.meter).toEqual({ scope: "t1" });
    expect(reserveTrialReply).not.toHaveBeenCalled();
  });

  it("a top-up balance lifts the monthly count of an older plan: the allowance or the balance pays for each reply", async () => {
    gate("old");
    vi.mocked(capsOfStore).mockResolvedValueOnce({ smartPerMonth: 400 } as Awaited<ReturnType<typeof capsOfStore>>);
    vi.mocked(smartUsed).mockResolvedValue(400);
    vi.mocked(creditOf).mockResolvedValue(0.5);
    expect(await smartTry(ctx())).toEqual(said);
    expect(countSmart).toHaveBeenCalledWith("s1");
  });

  it("the Free monthly count stays for a given balance, and is lifted for a bought one", async () => {
    gate("old");
    vi.mocked(smartUsed).mockResolvedValue(10);
    vi.mocked(creditOf).mockResolvedValue(0.25);
    m.invoice.findFirst.mockResolvedValue(null);
    expect(await smartTry(ctx())).toBeNull();
    expect(smartReply).not.toHaveBeenCalled();
    m.invoice.findFirst.mockResolvedValue({ id: "i1" });
    expect(await smartTry(ctx())).toEqual(said);
  });

  it("a top-up balance after the trial is paid per call, not stopped by the Free monthly count", async () => {
    gate("credit");
    vi.mocked(smartUsed).mockResolvedValue(99);
    expect(await smartTry(ctx())).toEqual(said);
    expect(reserveTrialReply).not.toHaveBeenCalled();
  });

  it("if the gate cannot be read the old rules stand", async () => {
    vi.mocked(smartGate).mockRejectedValue(new Error("db"));
    expect(await smartTry(ctx())).toEqual(said);
  });
});
