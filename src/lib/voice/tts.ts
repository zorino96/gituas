// ---------------------------------------------------------------------------
//  Text to speech for the newsroom's videos (the Story Reel builds on this).
// ---------------------------------------------------------------------------
//
//  Sorani goes to Pawan.krd only (pkrd/tts-ku, an OpenAI-compatible API; the
//  owner has the provider's permission to use it inside Hawalnoos and chose its
//  voice). Arabic and English go to Gemini 2.5 Flash TTS. TTS_SORANI=gemini
//  switches Sorani to Gemini (its samples were approved too) without a code change.
//
//  Never throws for a provider failure on its own: the next provider is tried,
//  and SpeechUnavailable is thrown only when none produced audio.

export type VoiceLang = "ckb" | "ar" | "en";
export type VoiceGender = "male" | "female";
export type VoiceProvider = "pawan" | "gemini";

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
/** The private model that reads in the voice of a reference recording (ENTERPRISE desks, src/lib/voice/clone.ts). */
const PAWAN_CLONE_MODEL = "pkrd/tts-ku-private";

/** A desk's own voice: the reference recording as a data URI, its length and the words spoken in it. */
export interface CloneVoice {
  dataUri: string;
  seconds: number;
  text: string;
}
import { ScreenBlocked, screenOrThrow } from "../ai/screen";
import { cleanSpeed, isPawanVoice, SPEECH_SPEED } from "./voices";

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

/** Which providers to try, in order, given the keys that are set. Pawan.krd only speaks Kurdish. */
export function providersFor(lang: VoiceLang, env: Record<string, string | undefined> = process.env): VoiceProvider[] {
  const pawan = !!env.PAWAN_API_KEY;
  const gemini = !!env.GOOGLE_AI_API_KEY;
  if (lang !== "ckb") return gemini ? ["gemini"] : [];
  // The owner wants Pawan's voice for Sorani; Gemini reads Sorani only when TTS_SORANI=gemini.
  if (env.TTS_SORANI === "gemini") return gemini ? ["gemini"] : [];
  return pawan ? ["pawan"] : [];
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
      const busy = e instanceof Error && /^pawan(-clone)? 429\b[\s\S]*concurrent/i.test(e.message);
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

async function pawanClone(text: string, clone: CloneVoice, speed: number = SPEECH_SPEED.fallback): Promise<Speech> {
  const res = await fetch(PAWAN_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.PAWAN_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: PAWAN_CLONE_MODEL,
      input: text,
      response_format: "mp3",
      speed: cleanSpeed(speed),
      sample_rate: 24000,
      language: "ckb",
      voice_reference: clone.dataUri,
      voice_reference_length: clone.seconds,
      voice_reference_text: clone.text,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const audio = Buffer.from(await res.arrayBuffer());
  if (!res.ok || audio.length < 512 || /json/i.test(res.headers.get("content-type") ?? "")) {
    throw new Error(`pawan-clone ${res.status}: ${audio.toString("utf8", 0, 160)}`);
  }
  return { audio, mime: "audio/mpeg", provider: "pawan" };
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
  const j = (await res.json().catch(() => null)) as {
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
 * before the text (an ad is read warmly, a story like a storyteller); without it the news anchor style is used, so the
 * newsroom's reels sound as they always did. Pawan has no style and ignores it.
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

export async function speak(input: { tenantId?: string; text: string; lang: VoiceLang; gender?: VoiceGender; voice?: string; speed?: number; style?: string; clone?: CloneVoice | null; env?: Record<string, string | undefined> }): Promise<Speech> {
  const text = speechText(input.text);
  const gender = input.gender ?? "male";
  if (!text) throw new SpeechUnavailable(["empty text"]);
  await screenSpeech(text, input.tenantId);
  const reasons: string[] = [];
  // The desk's own voice first; when Pawan will not clone it (no access, no credits), the desk's
  // chosen ready-made voice reads instead, so a video is never lost to the clone.
  if (input.clone && input.lang === "ckb" && process.env.PAWAN_API_KEY) {
    try {
      return await pawanOneAtATime(() => pawanClone(text, input.clone!, input.speed));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      reasons.push(why);
      console.error("[voice]", why);
    }
  }
  for (const p of providersFor(input.lang, input.env)) {
    try {
      return p === "pawan" ? await pawanOneAtATime(() => pawan(text, gender, input.voice, input.speed)) : await gemini(text, input.lang, gender, input.style);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      reasons.push(why);
      console.error("[voice]", why);
    }
  }
  throw new SpeechUnavailable(reasons);
}

/** Only the desk's own voice (no fallback): for the preview, so the desk hears exactly that voice. */
export async function speakWithClone(text: string, clone: CloneVoice, speed?: number, tenantId?: string): Promise<Speech> {
  if (!process.env.PAWAN_API_KEY) throw new SpeechUnavailable(["no Pawan key"]);
  const t = speechText(text);
  if (!t) throw new SpeechUnavailable(["empty text"]);
  await screenSpeech(t, tenantId);
  return pawanOneAtATime(() => pawanClone(t, clone, speed));
}
