// B3 (the refund half): a failed edit gives back exactly what its readings took, no more.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => (await import("../ai/fake-billing-db")).fakeDbModule());

import { CREDIT_PAID, TOTAL } from "@/lib/ai/meter";
import { microUsd } from "@/lib/ai/models";
import { READING_TOKENS_IN } from "@/lib/billing/economics";
import { realDeps } from "@/lib/chat/transcribe";
import { giveBackSpeech, SPEECH_PIECE_USD } from "@/lib/videoedit/queue";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { balance, count, key, onPlan, reset, st } from "../ai/fake-billing-db";

beforeEach(() => reset({ ...onPlan("BASIC"), aiCreditUsd: 5 }));

describe("the refund of a piece and its charge", () => {
  it("are the same number (the charge is the one chat/transcribe.ts really records)", async () => {
    await realDeps.spend("t1");
    expect(count(TOTAL)).toBe(Math.round(SPEECH_PIECE_USD * 1e6));
    expect(count(TOTAL)).toBe(microUsd("haiku", READING_TOKENS_IN, 0));
  });

  it("thirty pieces given back leave the month's other spend and the balance as they were", async () => {
    st.usage.set(key(TOTAL), 1_000_000);
    for (let n = 0; n < 30; n++) await realDeps.spend("t1");
    await giveBackSpeech("t1", 30, new Date());
    expect(count(TOTAL)).toBe(1_000_000);
    expect(balance()).toBe(5);
  });

  it("pieces the balance paid for go back to the balance, to the cent", async () => {
    st.usage.set(key(TOTAL), AI_PLAN_LIMITS.BASIC.aiUsd * 1e6);
    for (let n = 0; n < 30; n++) await realDeps.spend("t1");
    await giveBackSpeech("t1", 30, new Date());
    expect(balance()).toBeCloseTo(5, 9);
    expect(count(CREDIT_PAID)).toBe(0);
  });
});
