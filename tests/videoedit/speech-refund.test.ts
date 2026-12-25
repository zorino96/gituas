// B3 (the refund half): a failed edit gives back exactly what its readings took, no more.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => (await import("../ai/fake-billing-db")).fakeDbModule());
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), takeMonthly: vi.fn(async () => true) }));
// A dear reading: a piece is still booked at its fixed price.
const stt = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/lib/voice/stt", () => ({ STT_MAX_BYTES: 1024, readAudio: vi.fn(async () => stt.answer) }));

import { CREDIT_PAID, TOTAL } from "@/lib/ai/meter";
import { ASSUMPTIONS } from "@/lib/billing/economics";
import { giveBackSpeech, SPEECH_PIECE_USD } from "@/lib/videoedit/queue";
import { readSpeechPiece } from "@/lib/videoedit/transcribe";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";
import { balance, count, key, onPlan, reset, st } from "../ai/fake-billing-db";

beforeEach(() => {
  reset({ ...onPlan("BASIC"), aiCreditUsd: 5 });
  stt.answer = { heard: { text: "words", engine: "gemini38", model: "m", ms: 1, costUsd: 0.0089 }, unheardUsd: 0 };
});

const readPiece = () => readSpeechPiece({ tenantId: "t1", userId: "u1" }, Buffer.from("x"), "audio/ogg");

describe("the refund of a piece and its charge", () => {
  it("are the same number (the charge is the one a piece's reading really records)", async () => {
    expect(await readPiece()).toEqual({ ok: true, text: "words", counted: true });
    expect(SPEECH_PIECE_USD).toBe(ASSUMPTIONS.asrUsdPerPiece);
    expect(count(TOTAL)).toBe(Math.round(SPEECH_PIECE_USD * 1e6));
  });

  it("a silent piece was read and billed, so it is counted; one no engine answered is not", async () => {
    stt.answer = { heard: null, unheardUsd: 0.0031 };
    expect(await readPiece()).toEqual({ ok: false, code: "empty", counted: true });
    expect(count(TOTAL)).toBe(Math.round(SPEECH_PIECE_USD * 1e6));
    stt.answer = { heard: null, unheardUsd: 0 };
    expect(await readPiece()).toEqual({ ok: false, code: "failed", counted: false });
    expect(count(TOTAL)).toBe(Math.round(SPEECH_PIECE_USD * 1e6));
  });

  it("thirty pieces given back leave the month's other spend and the balance as they were", async () => {
    st.usage.set(key(TOTAL), 1_000_000);
    for (let n = 0; n < 30; n++) await readPiece();
    await giveBackSpeech("t1", 30, new Date());
    expect(count(TOTAL)).toBe(1_000_000);
    expect(balance()).toBe(5);
  });

  it("pieces the balance paid for go back to the balance, to the cent", async () => {
    st.usage.set(key(TOTAL), AI_PLAN_LIMITS.BASIC.aiUsd * 1e6);
    for (let n = 0; n < 30; n++) await readPiece();
    await giveBackSpeech("t1", 30, new Date());
    expect(balance()).toBeCloseTo(5, 9);
    expect(count(CREDIT_PAID)).toBe(0);
  });
});
