// ---------------------------------------------------------------------------
//  Text to speech for the shop's AI video ads and for a voice message the owner asks for.
// ---------------------------------------------------------------------------
//
//  Sorani: TTS_SORANI=eleven (the owner's choice, live since 2026-12-26 on the paid plan, which carries the commercial licence) reads
//  it with ElevenLabs, with Gemini behind it; TTS_SORANI=gemini turns the two round; without it Pawan.krd alone reads Sorani
//  (pkrd/tts-ku, an OpenAI-compatible API). Arabic and English go to Gemini 2.5 Flash TTS, with ElevenLabs behind it: Google's daily
//  limit stopped two videos in December 2026.
//  ElevenLabs: ELEVENLABS_API_KEY; ELEVENLABS_MODEL, ELEVENLABS_VOICE_MALE / _FEMALE override the defaults. Its plan is paid in advance
//  and has no extra charge: when the month's credit is used up it refuses, and Google reads.
//
//  Never throws for a provider failure on its own: the next provider is tried,
//  and SpeechUnavailable is thrown only when none produced audio.

export type VoiceLang = "ckb" | "ar" | "en";
export type VoiceGender = "male" | "female";
export type VoiceProvider = "pawan" | "gemini" | "eleven";

export interface Speech {
  audio: Buffer;
  mime: "audio/mpeg" | "audio/wav";
  provider: VoiceProvider;
}

export class SpeechUnavailable extends Error {
  constructor(public readonly reasons: string[]) {
    super(`No voice available: ${reasons.join("; ") || "no provider configured"}`);
  }
}

/** A Story Reel narration is a few sentences; anything longer is cut at a sentence end. */
export const SPEECH_MAX_CHARS = 1200;
const TIMEOUT_MS = 45_000;

const PAWAN_URL = "https://api.pawan.krd/v1/audio/speech";
const PAWAN_MODEL = "pkrd/tts-ku";
import { ScreenBlocked, screenOrThrow } from "../ai/screen";
import { cleanSpeed, isPawanVoice, SPEECH_SPEED, voiceGender, type PawanVoice } from "./voices";

export { cleanSpeed, isPawanVoice, PAWAN_VOICES, SPEECH_SPEED } from "./voices";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent";
const GEMINI_VOICE: Record<VoiceGender, string> = { male: "Charon", female: "Kore" };
/** The reading style that produced the approved samples. */
const GEMINI_STYLE: Record<VoiceLang, string> = {
  ckb: "Read this as a calm, professional TV news anchor, in Central Kurdish (Sorani):",
  ar: "Read this as a calm, professional TV news anchor, in Modern Standard Arabic:",
  en: "Read this as a calm, professional TV news anchor:",
};

/** What is read aloud: no links or hashtag signs, one line, at most SPEECH_MAX_CHARS (cut after a sentence when possible). */
export function speechText(s: string): string {
  const flat = s
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/#(\S+)/g, (_, w: string) => w.replace(/_/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= SPEECH_MAX_CHARS) return flat;
  const cut = flat.slice(0, SPEECH_MAX_CHARS);
  const end = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("؟"), cut.lastIndexOf("?"), cut.lastIndexOf("!"), cut.lastIndexOf("۔"));
  return end > SPEECH_MAX_CHARS / 2 ? cut.slice(0, end + 1) : cut;
}

/** Which providers to try, in order, given the keys that are set. Pawan.krd only speaks Kurdish, and reads it alone. */
export function providersFor(lang: VoiceLang, env: Record<string, string | undefined> = process.env): VoiceProvider[] {
  const gemini: VoiceProvider[] = env.GOOGLE_AI_API_KEY ? ["gemini"] : [];
  const eleven: VoiceProvider[] = env.ELEVENLABS_API_KEY?.trim() ? ["eleven"] : [];
  if (lang !== "ckb" || env.TTS_SORANI === "gemini") return [...gemini, ...eleven];
  if (env.TTS_SORANI === "eleven") return [...eleven, ...gemini];
  return env.PAWAN_API_KEY ? ["pawan"] : [];
}

/** A service that twice in a row did not answer in time is asked last for this long, after the others have failed: every call would wait again. */
const REST_MS = 3 * 60_000;
const slow = new Map<VoiceProvider, { times: number; until: number }>();
/** For tests: no service is resting. */
export const resetVoiceRest = (): void => slow.clear();
const isResting = (p: VoiceProvider): boolean => (slow.get(p)?.until ?? 0) > Date.now();
const isTimeout = (e: unknown): boolean => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
/** Only running out of time counts: any answer, a refusal too, shows that the service is there. */
function noteOutcome(p: VoiceProvider, e?: unknown): void {
  if (!isTimeout(e)) return void slow.delete(p);
  const times = (slow.get(p)?.times ?? 0) + 1;
  slow.set(p, { times, until: times >= 2 ? Date.now() + REST_MS : 0 });
}

/** 16-bit mono PCM (Gemini's output) wrapped as a WAV file. */
export function pcmToWav(pcm: Buffer, rate = 24_000): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// The Pawan plan allows ONE request at a time. Calls of this instance wait for each other (a video has several
// scenes), and an answer of "too many concurrent requests" (another instance is speaking) is waited out and the
// call is made again, instead of failing the whole video.
let pawanTail: Promise<unknown> = Promise.resolve();
const PAWAN_BUSY_WAITS_MS = [1_500, 3_000, 5_000, 7_000];

async function withBusyRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await call();
    } catch (e) {
      // Only the "concurrent requests" kind of 429 passes by waiting; a quota or credit answer does not.
      const busy = e instanceof Error && /^pawan 429\b[\s\S]*concurrent/i.test(e.message);
      if (!busy || i >= PAWAN_BUSY_WAITS_MS.length) throw e;
      await new Promise((r) => setTimeout(r, PAWAN_BUSY_WAITS_MS[i] + Math.floor(Math.random() * 500)));
    }
  }
}

export function pawanOneAtATime<T>(call: () => Promise<T>): Promise<T> {
  const run = pawanTail.then(() => withBusyRetry(call), () => withBusyRetry(call));
  pawanTail = run.catch(() => undefined);
  return run;
}

async function pawan(text: string, gender: VoiceGender, voice?: string, speed: number = SPEECH_SPEED.fallback): Promise<Speech> {
  const res = await fetch(PAWAN_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.PAWAN_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: PAWAN_MODEL,
      input: text,
      voice: isPawanVoice(voice) ? voice : gender,
      response_format: "mp3",
      speed: cleanSpeed(speed),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const audio = Buffer.from(await res.arrayBuffer());
  // A JSON body here is an error message, not audio.
  if (!res.ok || audio.length < 512 || /json/i.test(res.headers.get("content-type") ?? "")) {
    throw new Error(`pawan ${res.status}: ${audio.toString("utf8", 0, 160)}`);
  }
  return { audio, mime: "audio/mpeg", provider: "pawan" };
}

const ELEVEN_MODEL = "eleven_v4";
/** The voices of the owner's tutorial (male) and ElevenLabs' stock "Sarah" (female); the environment may name others. */
const ELEVEN_VOICE: Record<VoiceGender, string> = { male: "JBFqnCBsd6RMkjVDRZzb", female: "EXAVITQu4vr4xnSDxMaL" };
/**
 * The names a shop chooses from, each with a stock voice of its own (there are fewer women's voices than names, so three serve two names).
 * "male", "female" and "shilan" (the name every video starts with) are the two defaults above. On 2026-12-26 each voice read a Sorani
 * sentence that was then heard back right, 96 to 100 percent of its letters.
 */
const ELEVEN_BY_NAME: Partial<Record<PawanVoice, string>> = {
  aram: "bIHbv24MWmeRgasZH58o", // Will
  rebin: "TX3LPaxmHKxFdv7VOQHJ", // Liam
  shwan: "IKne3meq5aSn9XLyUdCD", // Charlie
  karwan: "cjVigY5qzO86Huf0OWal", // Eric
  hemin: "onwK4e9ZLuTAKqWW03F9", // Daniel
  soran: "iP95p4xoKVk53GoZ742B", // Chris
  bakhtiyar: "nPczCjzI2devNBz1zQrb", // Brian
  kamaran: "CwhRBWXzGAHq8TQ4Fs17", // Roger
  dilshad: "pNInz6obpgDQGcFmaJgB", // Adam
  rostam: "pqHfZKP75CvOlQylNhV4", // Bill
  lana: "cgSgspJ2msm6clMCkdW9", // Jessica
  rozhin: "FGY2WhTYpPnrIDTdsKH5", // Laura
  shno: "hpp4J3VqNfWAUOO0d1Us", // Bella
  hawnaz: "Xb7hH8MSUJpSbSDYk0k2", // Alice
  nazanin: "pFZP5JQG7iQjIQuC4Bku", // Lily
  kazhal: "XrExE9yKIg1WjnnlVkGX", // Matilda
  sozan: "hpp4J3VqNfWAUOO0d1Us", // Bella
  gulala: "cgSgspJ2msm6clMCkdW9", // Jessica
  shirin: "FGY2WhTYpPnrIDTdsKH5", // Laura
};

/** The plan answers three calls at once: a call over that is refused with 429 and is made again after a short wait. No credit left is a 401. */
const ELEVEN_BUSY_WAITS_MS = [1_500, 3_000, 5_000];

async function eleven(text: string, lang: VoiceLang, gender: VoiceGender, name?: string, speed?: number): Promise<Speech> {
  for (let i = 0; ; i++) {
    try {
      return await elevenOnce(text, lang, gender, name, speed);
    } catch (e) {
      if (i >= ELEVEN_BUSY_WAITS_MS.length || !(e instanceof Error && /^eleven 429\b/.test(e.message))) throw e;
      await new Promise((r) => setTimeout(r, ELEVEN_BUSY_WAITS_MS[i] + Math.floor(Math.random() * 500)));
    }
  }
}

async function elevenOnce(text: string, lang: VoiceLang, gender: VoiceGender, name?: string, speed: number = SPEECH_SPEED.fallback): Promise<Speech> {
  const own = isPawanVoice(name) ? ELEVEN_BY_NAME[name] : undefined;
  const voice = own ?? ((gender === "female" ? process.env.ELEVENLABS_VOICE_FEMALE : process.env.ELEVENLABS_VOICE_MALE)?.trim() || ELEVEN_VOICE[gender]);
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY?.trim() ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      model_id: process.env.ELEVENLABS_MODEL?.trim() || ELEVEN_MODEL,
      language_code: lang,
      voice_settings: { stability: 0.5, similarity_boost: 0.8, speed: Math.min(1.2, Math.max(0.7, cleanSpeed(speed))) },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const audio = Buffer.from(await res.arrayBuffer());
  // A JSON body here is an error (its status and detail code only: the text could echo the request).
  if (!res.ok || audio.length < 512 || /json/i.test(res.headers.get("content-type") ?? "")) {
    let code = "";
    try {
      const j = JSON.parse(audio.toString("utf8")) as { detail?: { status?: string; code?: string } };
      code = j.detail?.code ?? j.detail?.status ?? "";
    } catch {
      /* not JSON */
    }
    throw new Error(`eleven ${res.status}${code ? ` ${code}` : ""}`);
  }
  return { audio, mime: "audio/mpeg", provider: "eleven" };
}

/** Gemini does not officially speak Kurdish and now and then answers without audio; a second try usually speaks. */
const GEMINI_TRIES = 2;

async function gemini(text: string, lang: VoiceLang, gender: VoiceGender, style?: string): Promise<Speech> {
  let last: unknown;
  for (let i = 0; i < GEMINI_TRIES; i++) {
    try {
      return await geminiOnce(text, lang, gender, style);
    } catch (e) {
      last = e;
      // Only an answer without audio is worth repeating; a refused key or quota is not.
      if (!(e instanceof Error && /no audio/.test(e.message))) break;
    }
  }
  throw last;
}

async function geminiOnce(text: string, lang: VoiceLang, gender: VoiceGender, style?: string): Promise<Speech> {
  const res = await fetch(GEMINI_URL, {
    method: "POST",
    headers: { "x-goog-api-key": process.env.GOOGLE_AI_API_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `${style?.trim() || GEMINI_STYLE[lang]}\n${text}` }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_VOICE[gender] } } },
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const j = (await res.json().catch((e: unknown) => {
    if (isTimeout(e)) throw e;
    return null;
  })) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] }; finishReason?: string }[];
    error?: { message?: string };
  } | null;
  const b64 = j?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
  if (!res.ok || !b64) {
    const why = j?.error?.message ?? `no audio (${j?.candidates?.[0]?.finishReason ?? "no candidate"})`;
    throw new Error(`gemini ${res.status}: ${why.slice(0, 160)}`);
  }
  return { audio: pcmToWav(Buffer.from(b64, "base64")), mime: "audio/wav", provider: "gemini" };
}

/**
 * Read `text` aloud in `lang`: the first provider that answers wins. `style` is the reading instruction Gemini is given
 * before the text (an ad is read warmly, a story like a storyteller); without it the news anchor style is used. Pawan has no style and ignores it.
 */
/** The one danger filter (../ai/screen.ts) before a text is sent to a voice provider: a blocked text is "no voice", nothing is sent. */
async function screenSpeech(text: string, tenantId?: string): Promise<void> {
  try {
    await screenOrThrow(text, { surface: "voice", tenantId });
  } catch (e) {
    if (e instanceof ScreenBlocked) throw new SpeechUnavailable(["blocked"]);
    throw e;
  }
}

export async function speak(input: { tenantId?: string; text: string; lang: VoiceLang; gender?: VoiceGender; voice?: string; speed?: number; style?: string; /** Only this provider: the voice the rest of a video already has. */ only?: VoiceProvider; /** Only a service that gives an MP3: a messenger does not take Google's WAV. */ mp3?: boolean; env?: Record<string, string | undefined> }): Promise<Speech> {
  const text = speechText(input.text);
  // A chosen name says whether it is a man's or a woman's voice; only Pawan and the table above know the names themselves.
  const gender = input.gender ?? voiceGender(input.voice) ?? "male";
  if (!text) throw new SpeechUnavailable(["empty text"]);
  await screenSpeech(text, input.tenantId);
  const reasons: string[] = [];
  const able = providersFor(input.lang, input.env).filter((p) => (!input.only || p === input.only) && !(input.mp3 && p === "gemini"));
  const awake = able.filter((p) => !isResting(p));
  if (input.only && able.length && !awake.length) reasons.push(`${input.only} is not answering`);
  for (const p of input.only ? awake : [...awake, ...able.filter(isResting)]) {
    try {
      const made =
        p === "pawan"
          ? await pawanOneAtATime(() => pawan(text, gender, input.voice, input.speed))
          : p === "eleven"
            ? await eleven(text, input.lang, gender, input.voice, input.speed)
            : await gemini(text, input.lang, gender, input.style);
      noteOutcome(p);
      return made;
    } catch (e) {
      noteOutcome(p, e);
      const why = e instanceof Error ? e.message : String(e);
      reasons.push(why);
      console.error("[voice]", why);
    }
  }
  throw new SpeechUnavailable(reasons);
}
