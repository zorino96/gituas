import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PAWAN_VOICES, pcmToWav, providersFor, resetVoiceRest, speak, SpeechUnavailable, speechText, SPEECH_MAX_CHARS } from "@/lib/voice/tts";

const both = { PAWAN_API_KEY: "p", GOOGLE_AI_API_KEY: "g" };

describe("voice routing", () => {
  it("sends Sorani to Pawan only, unless switched to Gemini", () => {
    expect(providersFor("ckb", both)).toEqual(["pawan"]);
    expect(providersFor("ckb", { ...both, TTS_SORANI: "gemini" })).toEqual(["gemini"]);
    expect(providersFor("ckb", { GOOGLE_AI_API_KEY: "g" })).toEqual([]);
  });
  it("TTS_SORANI=eleven reads Sorani with ElevenLabs, Gemini behind it; for the other languages it is the other way round", () => {
    const all = { ...both, ELEVENLABS_API_KEY: "e", TTS_SORANI: "eleven" };
    expect(providersFor("ckb", all)).toEqual(["eleven", "gemini"]);
    expect(providersFor("ckb", { ...both, TTS_SORANI: "eleven" })).toEqual(["gemini"]);
    expect(providersFor("ckb", { ...all, TTS_SORANI: "gemini" })).toEqual(["gemini", "eleven"]);
    expect(providersFor("ar", all)).toEqual(["gemini", "eleven"]);
    expect(providersFor("en", all)).toEqual(["gemini", "eleven"]);
    expect(providersFor("en", { ELEVENLABS_API_KEY: "e" })).toEqual(["eleven"]);
  });
  it("never sends Arabic or English to Pawan", () => {
    expect(providersFor("ar", both)).toEqual(["gemini"]);
    expect(providersFor("en", { PAWAN_API_KEY: "p" })).toEqual([]);
  });
});

describe("speechText", () => {
  it("drops links and hashtag signs", () => {
    expect(speechText("هەواڵ https://x.y/z  #هەولێر #Breaking_News")).toBe("هەواڵ هەولێر Breaking News");
  });
  it("cuts a long text after a sentence", () => {
    const s = `${"ا".repeat(800)}. ${"ب".repeat(800)}`;
    expect(speechText(s)).toBe(`${"ا".repeat(800)}.`);
    expect(speechText("x".repeat(3000))).toHaveLength(SPEECH_MAX_CHARS);
  });
});

describe("pcmToWav", () => {
  it("writes a 24 kHz mono 16-bit header", () => {
    const w = pcmToWav(Buffer.alloc(48_000));
    expect(w.toString("ascii", 0, 4)).toBe("RIFF");
    expect(w.readUInt32LE(24)).toBe(24_000);
    expect(w.readUInt32LE(40)).toBe(48_000);
    expect(w).toHaveLength(48_044);
  });
});

describe("speak", () => {
  const env = { ...process.env };
  beforeEach(() => {
    resetVoiceRest();
    process.env.PAWAN_API_KEY = "p";
    process.env.GOOGLE_AI_API_KEY = "g";
    for (const k of ["TTS_SORANI", "ELEVENLABS_API_KEY", "ELEVENLABS_MODEL", "ELEVENLABS_VOICE_MALE", "ELEVENLABS_VOICE_FEMALE"]) delete process.env[k];
  });
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });

  it("uses Pawan's mp3 for Sorani, with the chosen voice", async () => {
    const fetchMock = vi.fn(async () => new Response(Buffer.alloc(2000, 1), { headers: { "content-type": "audio/mpeg" } }));
    vi.stubGlobal("fetch", fetchMock);
    const s = await speak({ text: "سڵاو", lang: "ckb", voice: "shilan" });
    expect(s).toMatchObject({ provider: "pawan", mime: "audio/mpeg" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.pawan.krd/v1/audio/speech");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "pkrd/tts-ku", input: "سڵاو", voice: "shilan", response_format: "mp3" });
  });

  it("never falls back to Google for Sorani when Pawan fails", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "quota" }), { status: 429, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(speak({ text: "سڵاو", lang: "ckb" })).rejects.toBeInstanceOf(SpeechUnavailable);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads Sorani with Gemini when switched, and returns a WAV", async () => {
    process.env.TTS_SORANI = "gemini";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: Buffer.alloc(4800).toString("base64") } }] } }] })),
      );
    vi.stubGlobal("fetch", fetchMock);
    const s = await speak({ text: "سڵاو", lang: "ckb", gender: "female" });
    expect(s).toMatchObject({ provider: "gemini", mime: "audio/wav" });
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Kore");
    expect(body.contents[0].parts[0].text).toMatch(/Central Kurdish \(Sorani\):\nسڵاو$/);
  });

  it("asks Gemini a second time when it answers without audio", async () => {
    process.env.TTS_SORANI = "gemini";
    const audio = { candidates: [{ content: { parts: [{ inlineData: { data: Buffer.alloc(4800).toString("base64") } }] } }] };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER" }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify(audio)));
    vi.stubGlobal("fetch", fetchMock);
    await expect(speak({ text: "سڵاو", lang: "ckb" })).resolves.toMatchObject({ provider: "gemini" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  const mp3 = () => new Response(Buffer.alloc(2000, 1), { headers: { "content-type": "audio/mpeg" } });
  const refused = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const calls = (f: { mock: { calls: unknown[][] } }) => f.mock.calls.map((c) => ({ url: String(c[0]), body: JSON.parse(String((c[1] as RequestInit).body)) }));

  it("reads Arabic with ElevenLabs, in Arabic, when Google's daily limit is reached", async () => {
    process.env.ELEVENLABS_API_KEY = "e";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValueOnce(refused(429, { error: { message: "You exceeded your current quota" } })).mockResolvedValueOnce(mp3());
    vi.stubGlobal("fetch", fetchMock);
    await expect(speak({ text: "أهلاً بكم", lang: "ar", gender: "female" })).resolves.toMatchObject({ provider: "eleven", mime: "audio/mpeg" });
    const [google, eleven] = calls(fetchMock);
    expect(google.url).toContain("generativelanguage.googleapis.com");
    expect(eleven.url).toContain("api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL");
    expect(eleven.body).toMatchObject({ text: "أهلاً بكم", language_code: "ar", model_id: "eleven_v4" });
  });

  it("gives every chosen Kurdish name a voice of its own kind, and a woman's name never a man's voice", async () => {
    process.env.ELEVENLABS_API_KEY = "e";
    process.env.TTS_SORANI = "eleven";
    const men = ["male", "aram", "rebin", "shwan", "karwan", "hemin", "soran", "bakhtiyar", "kamaran", "dilshad", "rostam"];
    const women = PAWAN_VOICES.filter((v) => !men.includes(v));
    const voiceOf = async (voice: string) => {
      const fetchMock = vi.fn(async () => mp3());
      vi.stubGlobal("fetch", fetchMock);
      await speak({ text: "سڵاو", lang: "ckb", voice });
      const [c] = calls(fetchMock);
      expect(c.body.language_code).toBe("ckb");
      return c.url.match(/text-to-speech\/([A-Za-z0-9]+)/)![1];
    };
    const m = new Set<string>();
    for (const v of men) m.add(await voiceOf(v));
    const w = new Set<string>();
    for (const v of women) w.add(await voiceOf(v));
    expect(m.size).toBe(men.length); // eleven names, eleven voices
    expect(w.size).toBe(7); // the seven women's voices the plan has
    expect([...w].filter((id) => m.has(id))).toEqual([]);
    expect(await voiceOf("shilan")).toBe("EXAVITQu4vr4xnSDxMaL");
  });

  it("reads a woman's name with a woman's voice at Google too", async () => {
    process.env.TTS_SORANI = "gemini";
    const audio = { candidates: [{ content: { parts: [{ inlineData: { data: Buffer.alloc(4800).toString("base64") } }] } }] };
    for (const [voice, google] of [["shilan", "Kore"], ["aram", "Charon"]]) {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(audio)));
      vi.stubGlobal("fetch", fetchMock);
      await speak({ text: "سڵاو", lang: "ckb", voice });
      expect(calls(fetchMock)[0].body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(google);
    }
  });

  it("waits and asks ElevenLabs again when too many calls are running, and goes to Google at once when its credit is used up", async () => {
    process.env.ELEVENLABS_API_KEY = "e";
    process.env.TTS_SORANI = "eleven";
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      const busy = vi.fn().mockResolvedValueOnce(refused(429, { detail: { status: "too_many_concurrent_requests" } })).mockResolvedValueOnce(mp3());
      vi.stubGlobal("fetch", busy);
      const said = speak({ text: "سڵاو", lang: "ckb" });
      await vi.advanceTimersByTimeAsync(2_100);
      await expect(said).resolves.toMatchObject({ provider: "eleven" });
      expect(busy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
    const audio = { candidates: [{ content: { parts: [{ inlineData: { data: Buffer.alloc(4800).toString("base64") } }] } }] };
    const empty = vi.fn().mockResolvedValueOnce(refused(401, { detail: { status: "quota_exceeded" } })).mockResolvedValueOnce(new Response(JSON.stringify(audio)));
    vi.stubGlobal("fetch", empty);
    await expect(speak({ text: "سڵاو", lang: "ckb" })).resolves.toMatchObject({ provider: "gemini" });
    expect(empty).toHaveBeenCalledTimes(2);
  });

  it("asks only the named service when a video already has its voice", async () => {
    process.env.ELEVENLABS_API_KEY = "e";
    const fetchMock = vi.fn(async () => mp3());
    vi.stubGlobal("fetch", fetchMock);
    await expect(speak({ text: "Hello", lang: "en", only: "eleven" })).resolves.toMatchObject({ provider: "eleven" });
    expect(calls(fetchMock).map((c) => new URL(c.url).host)).toEqual(["api.elevenlabs.io"]);
  });

  it("asks only a service that gives an MP3 for a voice message: never Google, and nobody when there is none", async () => {
    const env = { GOOGLE_AI_API_KEY: "g", ELEVENLABS_API_KEY: "e", TTS_SORANI: "gemini" };
    const fetchMock = vi.fn(async (_url: string) => mp3());
    vi.stubGlobal("fetch", fetchMock);
    for (const lang of ["ckb", "ar", "en"] as const) expect((await speak({ text: "hello", lang, env, mp3: true })).mime).toBe("audio/mpeg");
    expect(fetchMock.mock.calls.every(([url]) => url.includes("elevenlabs"))).toBe(true);
    await expect(speak({ text: "hello", lang: "ar", env: { GOOGLE_AI_API_KEY: "g" }, mp3: true })).rejects.toBeInstanceOf(SpeechUnavailable);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("leaves out a service that twice in a row did not answer in time, for three minutes, and a single slow answer changes nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const env = { GOOGLE_AI_API_KEY: "g", ELEVENLABS_API_KEY: "e", TTS_SORANI: "eleven" };
      const spoken = { candidates: [{ content: { parts: [{ inlineData: { data: Buffer.alloc(4_000).toString("base64") } }] } }] };
      const asked: string[] = [];
      let hangs = true;
      let googleFails = false;
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        const eleven = url.includes("elevenlabs");
        asked.push(eleven ? "eleven" : "google");
        if (eleven && hangs) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        if (!eleven && googleFails) return refused(429, { error: { message: "You exceeded your current quota" } });
        return eleven ? mp3() : new Response(JSON.stringify(spoken));
      }));
      const say = () => speak({ text: "سڵاو", lang: "ckb", env });
      hangs = false;
      await say();
      hangs = true;
      await say(); // one slow answer
      hangs = false;
      await say(); // it answers again: forgotten
      hangs = true;
      await say();
      await say(); // the second in a row
      expect(asked).toEqual(["eleven", "eleven", "google", "eleven", "eleven", "google", "eleven", "google"]);
      asked.length = 0;
      await say();
      expect(asked).toEqual(["google"]);
      await expect(speak({ text: "سڵاو", lang: "ckb", env, only: "eleven" })).rejects.toBeInstanceOf(SpeechUnavailable);
      expect(asked).toEqual(["google"]);
      hangs = false;
      // Google fails too: the resting one is asked after it, and it is back.
      googleFails = true;
      asked.length = 0;
      expect((await say()).provider).toBe("eleven");
      expect(asked).toEqual(["google", "eleven"]);
      googleFails = false;
      // An answer ends the rest; two more slow ones begin it again, and it is over after three minutes.
      hangs = true;
      await say();
      await say();
      asked.length = 0;
      await say();
      expect(asked).toEqual(["google"]);
      hangs = false;
      vi.setSystemTime(Date.now() + 181_000);
      expect((await say()).provider).toBe("eleven");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why when no provider produced audio", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(speak({ text: "Hello", lang: "en" })).rejects.toBeInstanceOf(SpeechUnavailable);
  });
});
