import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OPENROUTER_FEE } from "@/lib/ai/models";
import { RENDER_USD } from "@/lib/billing/economics";
import { engineReady, readAudio, readingPlan, sttModel, sttOrder, transcribe } from "@/lib/voice/stt";

const AUDIO = Buffer.from("fake-audio-bytes");
const KEYS = ["OPENROUTER_API_KEY", "OPENROUTER_ENABLED", "PAWAN_API_KEY", "KURDGG_API_KEY", "GOOGLE_AI_API_KEY", "STT_PROVIDER", "STT_MODEL", "STT_ORDER"];
const saved: Record<string, string | undefined> = {};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const orReply = (text: string) => json({ choices: [{ message: { content: text } }] });
const pawanReply = (text: string) => json({ text });

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.OPENROUTER_API_KEY = "or-key";
  process.env.PAWAN_API_KEY = "pawan-key";
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  for (const k of KEYS) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("voice input: Gemini 3.8 Flash first, old STT as the fallback", () => {
  it("uses Gemini through OpenRouter first and passes the transcript text through", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request) => orReply("سڵاو، نرخی ئەم کاڵایە چەندە؟"));
    vi.stubGlobal("fetch", fetchMock);
    const t = await transcribe(AUDIO, "audio/ogg");
    expect(t?.text).toBe("سڵاو، نرخی ئەم کاڵایە چەندە؟");
    expect(t?.engine).toBe("gemini38");
    expect(t?.model).toBe("google/gemini-3.8-flash");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("google/gemini-3.8-flash");
    const parts = body.messages[0].content as { type: string; text?: string; input_audio?: { data: string; format: string } }[];
    expect(parts.find((p) => p.type === "input_audio")?.input_audio).toEqual({ data: AUDIO.toString("base64"), format: "ogg" });
    expect(parts.find((p) => p.type === "text")?.text).toMatch(/verbatim/);
    expect(parts.find((p) => p.type === "text")?.text).toMatch(/empty string/);
  });

  it("asks Gemini a second time when it fails, and only then the old Pawan engine", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => (String(url).includes("openrouter.ai") ? json({ error: { type: "server_error" } }, 502) : pawanReply("hello there")));
    vi.stubGlobal("fetch", fetchMock);
    const t = await transcribe(AUDIO, "audio/ogg");
    expect(t?.engine).toBe("pawan-asr");
    expect(t?.text).toBe("hello there");
    expect(fetchMock.mock.calls.map((c) => (String(c[0]).includes("openrouter.ai") ? "gemini" : "pawan"))).toEqual(["gemini", "gemini", "pawan"]);
  });

  it("falls back when Gemini times out", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("openrouter.ai")) throw new DOMException("The operation timed out", "TimeoutError");
      return pawanReply("marhaba");
    });
    vi.stubGlobal("fetch", fetchMock);
    expect((await transcribe(AUDIO, "audio/ogg"))?.engine).toBe("pawan-asr");
  });

  it("outside Iraq the speaker's own language is asked for and Pawan's Kurdish model is not; in Iraq nothing changed", async () => {
    const env = { OPENROUTER_API_KEY: "o", PAWAN_API_KEY: "p" };
    expect(readingPlan(env)).toEqual(["gemini38", "gemini38", "pawan-asr"]);
    expect(readingPlan(env, true)).toEqual(["gemini38", "gemini38"]);
    expect(readingPlan({ ...env, STT_ORDER: "pawan-asr,whisper" }, true)).toEqual(["whisper"]);
    expect(readingPlan({ PAWAN_API_KEY: "p" }, true)).toEqual([]);

    const fetchMock = vi.fn(async (_url: string | URL | Request) => json({ error: { type: "server_error" } }, 502));
    vi.stubGlobal("fetch", fetchMock);
    expect((await readAudio(AUDIO, "audio/ogg", process.env, { outside: true })).heard).toBeNull();
    expect(fetchMock.mock.calls.map((c) => String(c[0]).includes("openrouter.ai"))).toEqual([true, true]);
    const asked = (i: number) => {
      const [, init] = fetchMock.mock.calls[i] as unknown as [string, RequestInit];
      return (JSON.parse(String(init.body)).messages[0].content as { type: string; text?: string }[]).find((p) => p.type === "text")!.text!;
    };
    expect(asked(0)).toMatch(/original language and script/);
    expect(asked(0)).not.toMatch(/Kurd|Sorani/);
    await readAudio(AUDIO, "audio/ogg", process.env);
    expect(asked(2)).toMatch(/Sorani/);
  });

  it("outside Iraq, with Pawan as the only engine, the note is not read at all", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const fetchMock = vi.fn(async () => pawanReply("x"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await readAudio(AUDIO, "audio/ogg", process.env, { outside: true })).toEqual({ heard: null, unheardUsd: 0, silent: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("STT_PROVIDER=old never calls Gemini", async () => {
    process.env.STT_PROVIDER = "old";
    const fetchMock = vi.fn(async (_url: string | URL | Request) => pawanReply("old path"));
    vi.stubGlobal("fetch", fetchMock);
    const t = await transcribe(AUDIO, "audio/ogg");
    expect(t?.engine).toBe("pawan-asr");
    expect(fetchMock.mock.calls.every((c) => !String(c[0]).includes("openrouter.ai"))).toBe(true);
  });

  it("the model comes from STT_MODEL; a bare id goes to Google direct", async () => {
    expect(sttModel({})).toBe("google/gemini-3.8-flash");
    expect(sttModel({ STT_MODEL: "google/other" })).toBe("google/other");
    expect(sttModel({ STT_MODEL: "bad model!" })).toBe("google/gemini-3.8-flash");
    process.env.STT_MODEL = "gemini-x";
    process.env.GOOGLE_AI_API_KEY = "g-key";
    expect(engineReady("gemini38")).toBe(true);
    const fetchMock = vi.fn(async (_url: string | URL | Request) => json({ candidates: [{ content: { parts: [{ text: "direct text" }] } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const t = await transcribe(AUDIO, "audio/mp4");
    expect(t?.text).toBe("direct text");
    expect(String(fetchMock.mock.calls[0][0])).toContain("generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
  });

  it("without any Gemini key the order is the old one; with the kurd.gg key the same model leads through it", () => {
    expect(sttOrder({ PAWAN_API_KEY: "p" })).toEqual(["pawan-asr"]);
    expect(sttOrder({ PAWAN_API_KEY: "p", KURDGG_API_KEY: "k" })).toEqual(["gemini3", "pawan-asr"]);
    expect(sttOrder({ PAWAN_API_KEY: "p", OPENROUTER_API_KEY: "o", OPENROUTER_ENABLED: "0" })).toEqual(["pawan-asr"]);
  });

  it("an empty answer (silence) is not a transcript from Gemini; the next maker is tried and Gemini is not asked again", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => (String(url).includes("openrouter.ai") ? orReply("") : pawanReply("")));
    vi.stubGlobal("fetch", fetchMock);
    expect(await transcribe(AUDIO, "audio/ogg")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("the size limit still applies and nothing is called", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await transcribe(Buffer.alloc(1024 * 1024 + 1), "audio/ogg")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("text to speech is untouched: tts.ts does not use the STT engines", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["src/lib/voice/tts.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/gemini38|sttOrder|voice\/stt/);
    }
  });
});

describe("what a reading cost", () => {
  const billed = (text: string, cost: unknown) => json({ choices: [{ message: { content: text } }], usage: { cost } });
  const read = async (res: () => Response) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => (String(url).includes("openrouter.ai") ? res() : pawanReply("heard by pawan"))));
    return transcribe(AUDIO, "audio/ogg");
  };

  it("is what OpenRouter says it billed", async () => {
    expect((await read(() => billed("words", 0.0089)))?.costUsd).toBeCloseTo(0.0089 * (1 + OPENROUTER_FEE), 9); // its figure leaves out its fee
  });

  it("is the price of a note when the figure is missing, negative, silly or not a number", async () => {
    for (const cost of [undefined, null, -1, 0.26, "0.002", Number.NaN]) expect((await read(() => billed("words", cost)))?.costUsd, String(cost)).toBe(RENDER_USD.note);
    expect((await read(() => orReply("words")))?.costUsd).toBe(RENDER_USD.note);
    expect((await read(() => json({ choices: [{ message: { content: "words" } }], usage: null })))?.costUsd).toBe(RENDER_USD.note);
  });

  it("includes an engine that answered and heard no words, not one that failed", async () => {
    const heard = await read(() => billed("", 0.0015));
    expect(heard?.engine).toBe("pawan-asr");
    expect(heard?.costUsd).toBeCloseTo(0.0015 * (1 + OPENROUTER_FEE) + RENDER_USD.note, 9);
    expect((await read(() => json({ error: { type: "server_error" } }, 502)))?.costUsd).toBe(RENDER_USD.note);
  });
});
