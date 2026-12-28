import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/meter", () => ({ chooseTier: vi.fn(), recordCostUsd: vi.fn() }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn() }));
vi.mock("@/lib/shop/tenant-plans", () => ({ subscribedOf: vi.fn(async () => true) }));
const readAudio = vi.hoisted(() => vi.fn());
vi.mock("@/lib/voice/stt", () => ({ STT_MAX_BYTES: 1024 * 1024, readAudio }));
const isOutsideShop = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/lib/workspace/outside", () => ({ isOutsideShop }));

import { realDeps, voiceToText, VOICE_PER_DAY, type VoiceDeps } from "@/lib/chat/transcribe";
import { errorOfCode } from "@/app/app/assistant/use-voice-input";

const who = { tenantId: "t1", userId: "u1" };
const audio = Buffer.from("abc");
const deps = (over: Partial<VoiceDeps> = {}): VoiceDeps => ({
  transcribe: vi.fn(async () => ({ text: "  hello  ", engine: "pawan-asr" as const, model: "m", ms: 1, costUsd: 0.0021 })),
  take: vi.fn(async () => 1),
  tier: vi.fn(async () => "haiku"),
  spend: vi.fn(async () => 1),
  subscribed: vi.fn(async () => true),
  ...over,
});

describe("voiceToText", () => {
  it("a Free workspace is refused before any paid engine runs", async () => {
    const d = deps({ subscribed: vi.fn(async () => false) });
    expect(await voiceToText(who, audio, "audio/webm", 5, d)).toEqual({ ok: false, code: "plan" });
    expect(d.transcribe).not.toHaveBeenCalled();
    expect(errorOfCode("plan")).toBe("plan");
  });

  it("returns trimmed text and meters the spend", async () => {
    const d = deps();
    expect(await voiceToText(who, audio, "audio/webm;codecs=opus", 5, d)).toEqual({ ok: true, text: "hello" });
    expect(d.spend).toHaveBeenCalledWith("t1", 0.0021);
    expect(d.take).toHaveBeenCalledWith("t1", "voice_in_day_u1", 1, VOICE_PER_DAY);
  });
  it("rejects wrong type, oversize and over-length before any engine call", async () => {
    const d = deps();
    expect(await voiceToText(who, audio, "video/mp4", 5, d)).toEqual({ ok: false, code: "type" });
    expect(await voiceToText(who, Buffer.alloc(1024 * 1024 + 1), "audio/webm", 5, d)).toEqual({ ok: false, code: "size" });
    expect(await voiceToText(who, audio, "audio/webm", 90, d)).toEqual({ ok: false, code: "length" });
    expect(d.transcribe).not.toHaveBeenCalled();
  });
  it("stops at the daily fence and at a used-up allowance", async () => {
    const d1 = deps({ take: vi.fn(async () => 0) });
    expect(await voiceToText(who, audio, "audio/webm", 5, d1)).toEqual({ ok: false, code: "limit" });
    expect(d1.transcribe).not.toHaveBeenCalled();
    const d2 = deps({ tier: vi.fn(async () => null) });
    expect(await voiceToText(who, audio, "audio/webm", 5, d2)).toEqual({ ok: false, code: "allowance" });
  });
  it("keeps the daily fence for a shop too, and stops at a used-up allowance", async () => {
    const d = deps({ take: vi.fn(async () => 0) });
    expect(await voiceToText({ ...who, kind: "shop" }, audio, "audio/webm", 5, d)).toEqual({ ok: false, code: "limit" });
    expect(d.transcribe).not.toHaveBeenCalled();
    const spent = deps({ tier: vi.fn(async () => null) });
    expect(await voiceToText({ ...who, kind: "shop" }, audio, "audio/webm", 5, spent)).toEqual({ ok: false, code: "allowance" });
    expect(spent.transcribe).not.toHaveBeenCalled();
  });
  it("empty transcript is 'empty', engine failure is 'failed' and not metered", async () => {
    expect(await voiceToText(who, audio, "audio/webm", 5, deps({ transcribe: vi.fn(async () => ({ text: "  ", engine: "pawan-asr" as const, model: "m", ms: 1, costUsd: 0.0021 })) }))).toEqual({ ok: false, code: "empty" });
    const d = deps({ transcribe: vi.fn(async () => null) });
    expect(await voiceToText(who, audio, "audio/webm", 5, d)).toEqual({ ok: false, code: "failed" });
    expect(d.spend).not.toHaveBeenCalled();
  });
});

describe("a recording with no words in it", () => {
  it("was billed by the engines that read it, so it is charged; one no engine answered is not", async () => {
    readAudio.mockResolvedValueOnce({ heard: null, unheardUsd: 0.0062 });
    const d = deps({ transcribe: realDeps.transcribe });
    expect(await voiceToText(who, audio, "audio/webm", 5, d)).toEqual({ ok: false, code: "empty" });
    expect(d.spend).toHaveBeenCalledWith("t1", 0.0062);
    readAudio.mockResolvedValueOnce({ heard: null, unheardUsd: 0 });
    const none = deps({ transcribe: realDeps.transcribe });
    expect(await voiceToText(who, audio, "audio/webm", 5, none)).toEqual({ ok: false, code: "failed" });
    expect(none.spend).not.toHaveBeenCalled();
  });
});

describe("a recording no engine answered in time", () => {
  it("is 'failed', not 'empty', and what the tries cost is still booked", async () => {
    readAudio.mockResolvedValueOnce({ heard: null, unheardUsd: 0.012, silent: false });
    const d = deps({ transcribe: realDeps.transcribe });
    expect(await voiceToText(who, audio, "audio/webm", 5, d)).toEqual({ ok: false, code: "failed" });
    expect(d.spend).toHaveBeenCalledWith("t1", 0.012);
    readAudio.mockResolvedValueOnce({ heard: null, unheardUsd: 0.0062, silent: true });
    expect(await voiceToText(who, audio, "audio/webm", 5, deps({ transcribe: realDeps.transcribe }))).toEqual({ ok: false, code: "empty" });
  });
});

describe("the owner's own voice", () => {
  it("is read in the speaker's own language for a shop outside Iraq, and as before in Iraq", async () => {
    for (const outside of [true, false]) {
      isOutsideShop.mockResolvedValueOnce(outside);
      readAudio.mockResolvedValueOnce({ heard: { text: "hola", costUsd: 0.001 }, unheardUsd: 0, silent: false });
      expect(await voiceToText(who, audio, "audio/webm", 5, deps({ transcribe: realDeps.transcribe }))).toEqual({ ok: true, text: "hola" });
      expect(isOutsideShop).toHaveBeenLastCalledWith("t1");
      expect(readAudio).toHaveBeenLastCalledWith(audio, "audio/webm", process.env, { outside });
    }
  });
});

describe("errorOfCode", () => {
  it("maps server codes to screen messages", () => {
    expect(errorOfCode("empty")).toBe("empty");
    expect(errorOfCode("size")).toBe("tooBig");
    expect(errorOfCode("limit")).toBe("limit");
    expect(errorOfCode(undefined)).toBe("failed");
  });
});
