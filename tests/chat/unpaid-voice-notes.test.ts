import { beforeEach, describe, expect, it, vi } from "vitest";

// A workspace that is not charged for voice notes (Free, MCP only, older plans) hears them only within one monthly stop, shared by
// the owner's chat (voice-read.ts) and the files read for the AI apps (message-file.ts): a silent note would else be paid for on every call.

const rows: { id: string; externalMessageId: string; content: string; audioUrl: string; createdAt: Date }[] = [];
vi.mock("@/lib/db", () => ({ db: { conversationMessage: { findMany: async () => rows, update: async () => ({}) } } }));
const charge = vi.fn(async () => ({ ok: true, charged: false }));
vi.mock("@/lib/ai/render-spend", () => ({ chargeRender: () => charge(), refundRender: async () => undefined }));
vi.mock("@/lib/ai/note-cost", () => ({ settleNote: async () => undefined, bookUnheard: async () => undefined }));
const counted = new Map<string, number>();
const take = vi.fn(async (scope: string, metric: string, cap: number) => {
  const n = (counted.get(`${scope} ${metric}`) ?? 0) + 1;
  if (n > cap) return false;
  counted.set(`${scope} ${metric}`, n);
  return true;
});
vi.mock("@/lib/ai/slots", () => ({ takeMonthly: (scope: string, metric: string, cap: number) => take(scope, metric, cap) }));
vi.mock("@/lib/shop/voice-note", () => ({ downloadMetaAudio: async () => ({ audio: Buffer.from("x"), mime: "audio/mp4" }), voiceContent: (t: string) => `[audio] ${t}` }));
// A silent note: paid for, nothing heard, so nothing is stored and it would be heard again on the next ask.
const stt = vi.fn(async () => ({ heard: null, unheardUsd: 0.008 }));
vi.mock("@/lib/voice/stt", () => ({ readAudio: () => stt() }));

import { readVoiceNotes, UNPAID_SPEECH_PER_MONTH, voiceText } from "@/lib/chat/voice-read";

const ask = async () => (await readVoiceNotes("t", ["m1"], Date.now() + 60_000)).get("m1")!;

beforeEach(() => {
  rows.length = 0;
  rows.push({ id: "r1", externalMessageId: "m1", content: "[audio]", audioUrl: "https://x.fbsbx.com/a", createdAt: new Date() });
  counted.clear();
  vi.clearAllMocks();
});

describe("voice notes of a workspace that is not charged for them", () => {
  it("a silent note asked for again and again is heard at most the month's number of times", async () => {
    for (let i = 0; i < UNPAID_SPEECH_PER_MONTH; i++) expect((await ask()).state).toBe("unheard");
    const after = await ask();
    expect(after).toEqual({ state: "later" });
    expect((await ask()).state).toBe("later");
    expect(stt).toHaveBeenCalledTimes(UNPAID_SPEECH_PER_MONTH);
    expect(take).toHaveBeenLastCalledWith("t", "file_speech_month", UNPAID_SPEECH_PER_MONTH);
    // The words for it do not promise that asking again will read it.
    expect(voiceText(after)).toContain("cannot be read for now");
  });

  it("a count that cannot be kept sends nothing to the speech service", async () => {
    take.mockRejectedValueOnce(new Error("db down"));
    expect((await readVoiceNotes("t", ["m1"], Date.now() + 60_000)).get("m1")).toBeUndefined();
    expect(stt).not.toHaveBeenCalled();
  });

  it("a charged note is not counted against the stop", async () => {
    charge.mockResolvedValueOnce({ ok: true, charged: true });
    await ask();
    expect(take).not.toHaveBeenCalled();
    expect(stt).toHaveBeenCalledTimes(1);
  });
});
