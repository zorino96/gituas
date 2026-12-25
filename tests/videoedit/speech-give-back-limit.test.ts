import { beforeEach, describe, expect, it, vi } from "vitest";

// The speech reading of a failed edit was billed: it is given back only so many times a month in one workspace.

const h = vi.hoisted(() => ({ refunds: [] as unknown[][], counted: new Map<string, number>(), down: false }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/ai/render-spend", () => ({ refundAllowance: async (...a: unknown[]) => void h.refunds.push(a) }));
vi.mock("@/lib/ai/slots", () => ({
  takeMonthly: async (scope: string, metric: string, cap: number) => {
    if (h.down) throw new Error("db down");
    const n = (h.counted.get(`${scope} ${metric}`) ?? 0) + 1;
    if (n > cap) return false;
    h.counted.set(`${scope} ${metric}`, n);
    return true;
  },
}));

import { giveBackSpeech, SPEECH_GIVE_BACKS_PER_MONTH } from "@/lib/videoedit/queue";

beforeEach(() => {
  h.refunds = [];
  h.counted.clear();
  h.down = false;
});

describe("giving a speech reading back", () => {
  it("stops after the month's number, for each workspace on its own", async () => {
    expect(SPEECH_GIVE_BACKS_PER_MONTH).toBe(10);
    for (let i = 0; i < SPEECH_GIVE_BACKS_PER_MONTH + 3; i++) await giveBackSpeech("t1", 2, new Date());
    expect(h.refunds).toHaveLength(SPEECH_GIVE_BACKS_PER_MONTH);
    await giveBackSpeech("t2", 2, new Date());
    expect(h.refunds).toHaveLength(SPEECH_GIVE_BACKS_PER_MONTH + 1);
    expect([...h.counted.keys()]).toEqual(["t1 videoedit_speech_back", "t2 videoedit_speech_back"]);
  });

  it("an edit that read nothing uses up none of them", async () => {
    await giveBackSpeech("t1", 0, new Date());
    expect(h.counted.size).toBe(0);
    expect(h.refunds).toHaveLength(0);
  });

  it("gives nothing back when the count cannot be kept", async () => {
    h.down = true;
    await expect(giveBackSpeech("t1", 2, new Date())).resolves.toBeUndefined();
    expect(h.refunds).toHaveLength(0);
  });
});
