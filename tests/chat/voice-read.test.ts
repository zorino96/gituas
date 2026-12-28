import { beforeEach, describe, expect, it, vi } from "vitest";

const rows: { id: string; externalMessageId: string; content: string; audioUrl: string | null; createdAt: Date }[] = [];
const update = vi.fn(async () => ({}));
const tenant = vi.fn(async (): Promise<{ region: string | null } | null> => null);
vi.mock("@/lib/db", () => ({ db: { conversationMessage: { findMany: vi.fn(async () => rows), update: (...a: unknown[]) => update(...(a as [])) }, tenant: { findUnique: () => tenant() } } }));
const charge = vi.fn(async () => ({ ok: true, charged: true }));
const refund = vi.fn(async () => undefined);
vi.mock("@/lib/ai/render-spend", () => ({ chargeRender: () => charge(), refundRender: () => refund() }));
const settle = vi.fn(async () => undefined);
const unheard = vi.fn(async () => undefined);
vi.mock("@/lib/ai/note-cost", () => ({ settleNote: (...a: unknown[]) => settle(...(a as [])), bookUnheard: (...a: unknown[]) => unheard(...(a as [])) }));
vi.mock("@/lib/ai/slots", () => ({ takeMonthly: async () => true }));
const download = vi.fn(async () => ({ audio: Buffer.from("x"), mime: "audio/mp4" }));
vi.mock("@/lib/shop/voice-note", () => ({ downloadMetaAudio: () => download(), voiceContent: (t: string) => `[audio] ${t}` }));
const stt = vi.fn(async () => ({ text: "ئەم تابلۆیە بە چەندە" }));
// What the tries without words were paid, when `stt` answers nothing.
let unheardUsd = 0;
const sttOptions = vi.fn();
vi.mock("@/lib/voice/stt", () => ({ readAudio: async (...a: unknown[]) => (sttOptions(a[3]), { heard: await stt(), unheardUsd }) }));

import { readVoiceNotes, storedWords, voiceText } from "@/lib/chat/voice-read";

const later = () => Date.now() + 60_000;

beforeEach(() => {
  rows.length = 0;
  unheardUsd = 0;
  vi.clearAllMocks();
});

describe("voice notes in the owner's chat", () => {
  it("reads stored words without transcribing again", async () => {
    rows.push({ id: "r1", externalMessageId: "m1", content: "[audio] سڵاو", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });
    const out = await readVoiceNotes("t", ["m1"], later());
    expect(out.get("m1")).toEqual({ state: "heard", text: "سڵاو" });
    expect(stt).not.toHaveBeenCalled();
    expect(charge).not.toHaveBeenCalled();
  });

  it("transcribes a kept note once, charges it and stores the words", async () => {
    rows.push({ id: "r1", externalMessageId: "m1", content: "[audio]", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });
    const out = await readVoiceNotes("t", ["m1"], later());
    expect(out.get("m1")).toEqual({ state: "heard", text: "ئەم تابلۆیە بە چەندە" });
    expect(charge).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(voiceText(out.get("m1")!)).toBe("[voice note] ئەم تابلۆیە بە چەندە");
  });

  it("hands a charged note's real cost over to be settled, and nothing for one that was not charged", async () => {
    stt.mockResolvedValue({ text: "words", costUsd: 0.012 } as never);
    rows.push({ id: "r1", externalMessageId: "m1", content: "[audio]", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });
    await readVoiceNotes("t", ["m1"], later());
    expect(settle).toHaveBeenCalledWith("t", 0.012);
    settle.mockClear();
    charge.mockResolvedValueOnce({ ok: true, charged: false });
    await readVoiceNotes("t", ["m1"], later());
    expect(settle).not.toHaveBeenCalled();
    stt.mockResolvedValue({ text: "ئەم تابلۆیە بە چەندە" });
  });

  it("refunds when nothing could be heard", async () => {
    stt.mockResolvedValueOnce(null as never);
    rows.push({ id: "r1", externalMessageId: "m1", content: "[audio]", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });
    const out = await readVoiceNotes("t", ["m1"], later());
    expect(out.get("m1")?.state).toBe("unheard");
    expect(refund).toHaveBeenCalledTimes(1);
  });

  const note = () => rows.push({ id: "r1", externalMessageId: "m1", content: "[audio]", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });

  it("nothing heard with a cost: the note's price goes back and the paid tries are booked", async () => {
    stt.mockResolvedValueOnce(null as never);
    unheardUsd = 0.008;
    note();
    await readVoiceNotes("t", ["m1"], later());
    expect(refund).toHaveBeenCalledTimes(1);
    expect(unheard).toHaveBeenCalledWith("t", 0.008);
    expect(settle).not.toHaveBeenCalled();
  });

  it("nothing heard without a cost, and a reading that throws: given back, nothing to book", async () => {
    stt.mockRejectedValueOnce(new Error("boom"));
    unheardUsd = 0.008;
    note();
    expect((await readVoiceNotes("t", ["m1"], later())).get("m1")?.state).toBe("unheard");
    expect(refund).toHaveBeenCalledTimes(1);
    expect(unheard).toHaveBeenCalledWith("t", 0);
  });

  it("a workspace that is not charged for notes stays not charged when nothing is heard", async () => {
    stt.mockResolvedValueOnce(null as never);
    unheardUsd = 0.008;
    charge.mockResolvedValueOnce({ ok: true, charged: false });
    note();
    await readVoiceNotes("t", ["m1"], later());
    expect(refund).not.toHaveBeenCalled();
    expect(unheard).not.toHaveBeenCalled();
  });

  it("does not start a transcription without time left, and caps the notes per step", async () => {
    for (let i = 0; i < 5; i++) rows.push({ id: `r${i}`, externalMessageId: `m${i}`, content: "[audio]", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });
    const rushed = await readVoiceNotes("t", ["m0"], Date.now() + 5_000);
    expect([...rushed.values()].every((v) => v.state === "later")).toBe(true);
    expect(stt).not.toHaveBeenCalled();
    const out = await readVoiceNotes("t", rows.map((r) => r.externalMessageId), later());
    expect(stt).toHaveBeenCalledTimes(3);
    expect([...out.values()].filter((v) => v.state === "later")).toHaveLength(2);
  });

  it("an allowance that cannot cover it leaves the note for later", async () => {
    charge.mockResolvedValueOnce({ ok: false, charged: false } as never);
    rows.push({ id: "r1", externalMessageId: "m1", content: "[audio]", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });
    expect((await readVoiceNotes("t", ["m1"], later())).get("m1")?.state).toBe("later");
  });

  it("tells the reading whether the shop is outside Iraq", async () => {
    for (const [row, outside] of [[{ region: "outside" }, true], [{ region: "iraq" }, false], [{ region: null }, false], [null, false]] as const) {
      tenant.mockResolvedValueOnce(row);
      rows.length = 0;
      note();
      await readVoiceNotes("t", ["m1"], later());
      expect(sttOptions).toHaveBeenLastCalledWith({ outside });
    }
    // A region that cannot be read is Iraq, and the note is still heard.
    tenant.mockRejectedValueOnce(new Error("db down"));
    rows.length = 0;
    note();
    expect((await readVoiceNotes("t", ["m1"], later())).get("m1")?.state).toBe("heard");
    expect(sttOptions).toHaveBeenLastCalledWith({ outside: false });
  });

  it("storedWords only takes real words", () => {
    expect(storedWords("[audio]")).toBeNull();
    expect(storedWords("[audio]  hi ")).toBe("hi");
    expect(storedWords("hello")).toBeNull();
  });
});
