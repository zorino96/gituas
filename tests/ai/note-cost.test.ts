import { beforeEach, describe, expect, it, vi } from "vitest";

const recordCostUsd = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("@/lib/ai/meter", () => ({ recordCostUsd }));

import { bookUnheard, settleNote } from "@/lib/ai/note-cost";
import { RENDER_USD } from "@/lib/billing/economics";

beforeEach(() => {
  recordCostUsd.mockReset();
  recordCostUsd.mockResolvedValue(0);
});

describe("a voice note that cost more than its price", () => {
  it("books the difference only", async () => {
    await settleNote("t1", 0.012);
    expect(recordCostUsd).toHaveBeenCalledTimes(1);
    const [meter, usd] = recordCostUsd.mock.calls[0] as unknown as [{ scope: string }, number];
    expect(meter).toEqual({ scope: "t1" });
    expect(usd).toBeCloseTo(0.012 - RENDER_USD.note, 9);
  });

  it("gives nothing back and books nothing when it was not dearer, or the cost is not a number", async () => {
    for (const cost of [0, 0.0015, RENDER_USD.note, Number.NaN]) await settleNote("t1", cost);
    expect(recordCostUsd).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    recordCostUsd.mockRejectedValueOnce(new Error("db down"));
    await expect(settleNote("t1", 0.012)).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });
});

describe("a note in which nothing was heard", () => {
  it("books what the paid tries cost, on the same meter", async () => {
    await bookUnheard("t1", 0.008);
    expect(recordCostUsd.mock.calls).toEqual([[{ scope: "t1" }, 0.008]]);
  });

  it("books nothing when no try was paid for, or the cost is not a number", async () => {
    for (const cost of [0, -1, Number.NaN]) await bookUnheard("t1", cost);
    expect(recordCostUsd).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    recordCostUsd.mockRejectedValueOnce(new Error("db down"));
    await expect(bookUnheard("t1", 0.008)).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });
});
