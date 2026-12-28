// ---------------------------------------------------------------------------
//  Speech to text: buyers' voice messages, so the shop's AI can read them.
// ---------------------------------------------------------------------------
//
//  Engines (all keys stay on the server):
//    pawan-asr  Pawan.Krd's Kurdish model (pkrd/asr-ku-large) on api.pawan.krd (PAWAN_API_KEY). kurd.gg
//               lists it but answers "does not support STT" (2026-10-12), so it is not used for audio.
//    whisper    OpenAI Whisper large-v3 on api.pawan.krd (PAWAN_API_KEY)
//    gemini     Gemini 2.5 Flash with the audio inline (GOOGLE_AI_API_KEY)
//    gemini3    Gemini 3.x Flash through kurd.gg's chat API (OpenAI "input_audio" part); accurate, slower
//    gemini38   Gemini 3.8 Flash (STT_MODEL, default "google/gemini-3.8-flash") with the audio inline: through OpenRouter
//               (OPENROUTER_API_KEY, "input_audio" part) or, when STT_MODEL has no "vendor/" part, Google direct
//               (GOOGLE_AI_API_KEY). The owner's choice (2026-12-07) for INPUT voice only: it understands every language.
//
//  transcribe() is what the product uses: the order in STT_ORDER when it is set; otherwise Gemini 3.8 Flash first
//  (gemini38, else gemini3 through kurd.gg = the same model) and the old order (Pawan) behind it as the fallback;
//  STT_PROVIDER=old is the kill switch back to the old order alone. In the default order the Gemini that leads is tried a
//  second time before the fallback (a failed try starts the next at once, a slow one gets the next beside it). The first
//  answer with words wins; null when none could. Never throws. Text to speech and voice cloning are not here (tts.ts, clone.ts).

import { OPENROUTER_FEE } from "@/lib/ai/models";
import { RENDER_USD } from "@/lib/billing/economics";

export type SttEngine = "pawan-asr" | "whisper" | "gemini" | "gemini3" | "gemini38";

export interface Transcript {
  text: string;
  engine: SttEngine;
  model: string;
  ms: number;
  /**
   * What this reading cost us, in USD (billedUsd); from transcribe() also every other try that was paid for: answered with no words,
   * timed out, unreadable, or left behind when this one won.
   */
  costUsd: number;
}

/** A higher figure than this for one recording is a wrong answer, not a bill (four minutes measured $0.012). */
const SILLY_COST_USD = 0.25;

/** What one answered call is taken to have cost: the provider's own figure (only OpenRouter gives one) with its fee, else the pessimistic price of a note. */
export function billedUsd(reported: unknown): number {
  return typeof reported === "number" && reported >= 0 && reported <= SILLY_COST_USD ? reported * (1 + OPENROUTER_FEE) : RENDER_USD.note;
}

/**
 * WhatsApp/Instagram voice notes are short (a minute of speech is about 100 KB); anything bigger is not read.
 * The price of reading one is assumed per note, so the size is what keeps a long recording from costing more.
 */
export const STT_MAX_BYTES = 1024 * 1024;
/**
 * A voice note is answered after it is read, and the webhook run is limited to 60 s: a slow engine
 * must not hold the buyer's reply. Each engine gets what its normal answer takes (the 2026-10-12
 * comparison) with room to spare, and all of them together get STT_BUDGET_MS.
 */
const ENGINE_TIMEOUT_MS: Record<SttEngine, number> = { "pawan-asr": 10_000, whisper: 10_000, gemini: 8_000, gemini3: 14_000, gemini38: 15_000 };
export const STT_BUDGET_MS = 28_000;
const MIN_ATTEMPT_MS = 3_000;
/** A try that has not answered after this long gets the next one started beside it. */
export const STT_SLOW_MS = 12_000;

/** How long one engine may take given what is left of the overall budget; null when too little is left. */
export function attemptTimeout(engine: SttEngine, leftMs: number): number | null {
  const t = Math.min(ENGINE_TIMEOUT_MS[engine], leftMs);
  return t >= MIN_ATTEMPT_MS ? t : null;
}
const KURDGG_BASE = () => (process.env.KURDGG_BASE_URL?.trim() || "https://api.kurd.gg/v1").replace(/\/$/, "");
const PAWAN_BASE = "https://api.pawan.krd/v1";
const OPENROUTER_CHAT = "https://openrouter.ai/api/v1/chat/completions";
const GEMINI38_DEFAULT = "google/gemini-3.8-flash";
/** The model of the gemini38 engine (env override STT_MODEL). A "vendor/model" slug goes through OpenRouter; a bare id goes to Google direct. */
export function sttModel(env: Record<string, string | undefined> = process.env): string {
  const m = env.STT_MODEL?.trim();
  return m && /^[\w][\w.:+@/-]{0,99}$/.test(m) && !m.includes("..") ? m : GEMINI38_DEFAULT;
}
const GEMINI3_MODEL = () => process.env.STT_GEMINI3_MODEL?.trim() || "ag/gemini-3.8-flash";

/** For the gemini38 engine: verbatim, original language and script, no translation, no commentary, empty for silence. */
const PROMPT38 =
  "Transcribe this audio verbatim, in the original language and script of the speaker. Do not translate, summarise, explain or add anything. " +
  "Central Kurdish (Sorani) and Kurmanji/Badini are written in the Kurdish Arabic script; Arabic in Arabic script; English in English; " +
  "if the speaker mixes languages keep each word in its own language. Output only the transcript. " +
  "If there is silence, noise or no speech at all, output an empty string.";

const PROMPT =
  "Transcribe this voice message word for word. It is usually Central Kurdish (Sorani): write it in the Kurdish Arabic script. " +
  "If it is Badini/Kurmanji, write it in the Kurdish Arabic script too. If it is Arabic or English, write it in that language. " +
  "Output only the transcript, nothing else.";

/** For a shop outside Iraq, on every Gemini engine: nothing is assumed about the language, or a Spanish note comes back in Kurdish letters. */
const PROMPT_OUTSIDE =
  "Transcribe this audio verbatim, in the original language and script of the speaker. Do not translate, summarise, explain or add anything. " +
  "If the speaker mixes languages keep each word in its own language. Output only the transcript. " +
  "If there is silence, noise or no speech at all, output an empty string.";

/** `outside`: the shop is outside Iraq, so the speaker's own language is asked for and Pawan's Kurdish model is not. */
export interface SttOptions {
  outside?: boolean;
}

/**
 * The default order, from the 2026-10-12 comparison (10 WhatsApp-quality Sorani voice notes, read by a
 * Pawan voice and a Gemini voice, live keys): Pawan pkrd/asr-ku-large 98 % of characters right in
 * ~2.7 s; Gemini 3.8 Flash (kurd.gg) also 98 % but ~6 s with a timeout; Gemini 2.5 Flash 83 % in
 * ~1.6 s. This is the OLD order, now the fallback: since 2026-12-07 sttOrder() puts Gemini 3.8 Flash in front of it
 * (owner's choice, every language understood); STT_PROVIDER=old brings back Pawan alone. The privacy page's voice
 * item names Gemini through OpenRouter, with Pawan.Krd as the fallback.
 */
export const DEFAULT_ORDER: SttEngine[] = ["pawan-asr"];

export function sttOrder(env: Record<string, string | undefined> = process.env): SttEngine[] {
  const all: SttEngine[] = ["pawan-asr", "whisper", "gemini", "gemini3", "gemini38"];
  const wanted = (env.STT_ORDER ?? "").split(",").map((s) => s.trim()).filter((s): s is SttEngine => (all as string[]).includes(s));
  // An explicit STT_ORDER is obeyed as written. Otherwise Gemini 3.8 Flash leads and the old order is the fallback behind it;
  // STT_PROVIDER=old (the kill switch) drops the Gemini lead.
  const order = wanted.length ? wanted : env.STT_PROVIDER?.trim().toLowerCase() === "old" ? DEFAULT_ORDER : [...geminiLead(env), ...DEFAULT_ORDER];
  return order.filter((e) => engineReady(e, env));
}

/** The Gemini 3.8 Flash engine to lead with: the direct/OpenRouter one when it is ready, else the same model through kurd.gg. */
function geminiLead(env: Record<string, string | undefined>): SttEngine[] {
  if (engineReady("gemini38", env)) return ["gemini38"];
  return engineReady("gemini3", env) ? ["gemini3"] : [];
}

export function engineReady(e: SttEngine, env: Record<string, string | undefined> = process.env): boolean {
  if (e === "pawan-asr" || e === "whisper") return !!env.PAWAN_API_KEY?.trim();
  if (e === "gemini3") return !!env.KURDGG_API_KEY?.trim();
  if (e === "gemini38") {
    return sttModel(env).includes("/")
      ? !!env.OPENROUTER_API_KEY?.trim() && env.OPENROUTER_ENABLED?.trim() !== "0"
      : !!env.GOOGLE_AI_API_KEY?.trim();
  }
  return !!env.GOOGLE_AI_API_KEY?.trim();
}

/** A short, safe reason: the status and the provider's error type, never its free text (it can echo the request). */
async function failure(res: Response, what: string): Promise<Error> {
  let code = "";
  try {
    const b = (await res.json()) as { error?: { type?: string; code?: string } | string; message?: string };
    code = typeof b?.error === "object" ? String(b.error.type ?? b.error.code ?? "") : "";
    if (!code && typeof b?.message === "string" && /credit|quota|discord/i.test(b.message)) code = "no-credits";
  } catch {}
  return new Error(`${what} HTTP ${res.status}${code ? ` ${code}` : ""}`);
}

/** An answer came (HTTP 2xx) but no reading could be made of it: the provider billed it all the same. */
class BadAnswer extends Error {
  constructor(what: string, readonly reported?: unknown) {
    super(`${what} answered without a transcript`);
  }
}

/** Reads an answer that arrived: whatever goes wrong from here on was paid for. */
async function reading<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (e) {
    throw e instanceof BadAnswer ? e : new BadAnswer(what);
  }
}

/** What a failed try cost: an unreadable answer and a time-out were paid for; a refusal or no connection was not. */
function paidFor(e: unknown): number {
  if (e instanceof BadAnswer) return billedUsd(e.reported);
  const name = (e as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError" ? RENDER_USD.note : 0;
}

function extFor(mime: string): string {
  if (/ogg|opus/.test(mime)) return "ogg";
  if (/mpeg|mp3/.test(mime)) return "mp3";
  if (/mp4|m4a|aac/.test(mime)) return "m4a";
  if (/wav/.test(mime)) return "wav";
  if (/webm/.test(mime)) return "webm";
  return "bin";
}

async function openAiTranscription(base: string, key: string, model: string, audio: Buffer, mime: string, signal: AbortSignal): Promise<string> {
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `voice.${extFor(mime)}`);
  fd.append("model", model);
  fd.append("response_format", "json");
  const res = await fetch(`${base}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: fd, signal });
  if (!res.ok) throw await failure(res, model);
  const raw = await reading(model, () => res.text());
  try {
    const j = JSON.parse(raw) as { text?: unknown };
    if (typeof j.text === "string") return j.text;
  } catch {}
  // Some gateways answer plain text for response_format=json.
  if (raw.trim().startsWith("{")) throw new BadAnswer(model);
  return raw.trim();
}

async function geminiDirect(audio: Buffer, mime: string, signal: AbortSignal, prompt: string): Promise<string> {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", {
    method: "POST",
    headers: { "x-goog-api-key": process.env.GOOGLE_AI_API_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: audio.toString("base64") } }, { text: prompt }] }],
      generationConfig: { temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
    }),
    signal,
  });
  if (!res.ok) throw await failure(res, "gemini-2.5-flash");
  return reading("gemini-2.5-flash", async () => {
    const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    if (!j.candidates?.length) throw new BadAnswer("gemini-2.5-flash");
    return (j.candidates[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  });
}

/** Gemini 3.8 Flash with the audio inline: OpenRouter's "input_audio" part, or Google's generateContent when STT_MODEL is a bare id. */
async function gemini38(audio: Buffer, mime: string, signal: AbortSignal, prompt: string): Promise<{ text: string; cost?: unknown }> {
  const model = sttModel();
  if (!model.includes("/")) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GOOGLE_AI_API_KEY ?? "", "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mime, data: audio.toString("base64") } }, { text: prompt }] }],
        generationConfig: { temperature: 0 },
      }),
      signal,
    });
    if (!res.ok) throw await failure(res, model);
    return reading(model, async () => {
      const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      if (!j.candidates?.length) throw new BadAnswer(model);
      return { text: (j.candidates[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim() };
    });
  }
  const res = await fetch(OPENROUTER_CHAT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${(process.env.OPENROUTER_API_KEY ?? "").trim()}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.OPENROUTER_REFERER?.trim() || "https://gituas.com",
      "X-Title": "Gituas",
    },
    body: JSON.stringify({
      model,
      stream: false,
      temperature: 0,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "input_audio", input_audio: { data: audio.toString("base64"), format: extFor(mime) } },
          ],
        },
      ],
    }),
    signal,
  });
  if (!res.ok) throw await failure(res, model);
  return reading(model, async () => {
    const b = (await res.json()) as { choices?: { message?: { content?: unknown } }[]; usage?: { cost?: unknown } | null };
    const cost = b.usage?.cost;
    // Some gateways report a failure inside a 200: no choice at all is not the same as a silent recording.
    if (!b.choices?.length) throw new BadAnswer(model, cost);
    const c = b.choices[0]?.message?.content;
    if (typeof c === "string") return { text: c.trim(), cost };
    // Some gateways answer the content as parts.
    return { text: Array.isArray(c) ? c.map((p) => (p && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : "")).join("").trim() : "", cost };
  });
}

async function gemini3(audio: Buffer, mime: string, signal: AbortSignal, prompt: string): Promise<string> {
  const { sseContent } = await import("../ai/kurdgg");
  const res = await fetch(`${KURDGG_BASE()}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.KURDGG_API_KEY!.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: GEMINI3_MODEL(),
      stream: false,
      temperature: 0,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "input_audio", input_audio: { data: audio.toString("base64"), format: extFor(mime) } },
          ],
        },
      ],
    }),
    signal,
  });
  if (!res.ok) throw await failure(res, GEMINI3_MODEL());
  return reading(GEMINI3_MODEL(), async () => {
    const raw = await res.text();
    if (raw.trimStart().startsWith("data:")) return sseContent(raw).content.trim();
    const b = JSON.parse(raw) as { choices?: { message?: { content?: unknown } }[] };
    if (!b.choices?.length) throw new BadAnswer(GEMINI3_MODEL());
    const c = b.choices[0]?.message?.content;
    return typeof c === "string" ? c.trim() : "";
  });
}

/** One engine, for the comparison endpoint and for transcribe(). Throws on failure. `signal` stops it; on its own it stops at `timeoutMs`. */
export async function transcribeWith(engine: SttEngine, audio: Buffer, mime: string, timeoutMs: number = ENGINE_TIMEOUT_MS[engine], signal: AbortSignal = AbortSignal.timeout(timeoutMs), { outside }: SttOptions = {}): Promise<Transcript> {
  const t0 = Date.now();
  let text = "";
  let model = "";
  let cost: unknown;
  if (engine === "pawan-asr") {
    model = "pkrd/asr-ku-large";
    text = await openAiTranscription(PAWAN_BASE, process.env.PAWAN_API_KEY!.trim(), model, audio, mime, signal);
  } else if (engine === "whisper") {
    model = "openai/whisper-large-v3";
    text = await openAiTranscription(PAWAN_BASE, process.env.PAWAN_API_KEY!.trim(), model, audio, mime, signal);
  } else if (engine === "gemini") {
    model = "gemini-2.5-flash";
    text = await geminiDirect(audio, mime, signal, outside ? PROMPT_OUTSIDE : PROMPT);
  } else if (engine === "gemini38") {
    model = sttModel();
    ({ text, cost } = await gemini38(audio, mime, signal, outside ? PROMPT_OUTSIDE : PROMPT38));
  } else {
    model = GEMINI3_MODEL();
    text = await gemini3(audio, mime, signal, outside ? PROMPT_OUTSIDE : PROMPT);
  }
  return { text: cleanTranscript(text), engine, model, ms: Date.now() - t0, costUsd: billedUsd(cost) };
}

/** Quotes, a "Transcript:" label or surrounding whitespace some models add are taken off. */
export function cleanTranscript(s: string): string {
  return s
    .replace(/^\s*(transcript|transcription)\s*:\s*/i, "")
    .replace(/^["«“]+|["»”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The product path: the first engine in the configured order that hears words, or null. */
export async function transcribe(audio: Buffer, mime: string, env: Record<string, string | undefined> = process.env): Promise<Transcript | null> {
  return (await readAudio(audio, mime, env)).heard;
}

/** gemini38 and gemini3 are the same model: one maker, so silence from it is not asked for again. */
const makerOf = (e: SttEngine): string => (e.startsWith("gemini") ? "gemini" : e);

/**
 * What a voice note is asked of, in turn: the order, with a Gemini that leads it asked a second time before the fallback.
 * An STT_ORDER the owner wrote is followed as written. Outside Iraq Pawan's model is left out, since it hears everything as
 * Kurdish: with no other engine the note is not read, and the owner listens to it.
 */
export function readingPlan(env: Record<string, string | undefined>, outside = false): SttEngine[] {
  const order = sttOrder(env).filter((e) => !outside || e !== "pawan-asr");
  const lead = order[0];
  return !env.STT_ORDER?.trim() && (lead === "gemini38" || lead === "gemini3") ? [lead, ...order] : order;
}

/**
 * The same reading with what it cost either way: when no engine heard words, `unheardUsd` is what the tries were paid
 * (0 when none answered and none timed out). `silent` says an engine really answered with no words; without it the reading
 * failed. A failed try starts the next one at once, a slow one gets the next beside it (sooner when waiting longer would
 * cut the last engine's time), and all of them end inside STT_BUDGET_MS.
 */
export async function readAudio(audio: Buffer, mime: string, env: Record<string, string | undefined> = process.env, opts: SttOptions = {}): Promise<{ heard: Transcript | null; unheardUsd: number; silent: boolean }> {
  if (!audio.length || audio.length > STT_MAX_BYTES) return { heard: null, unheardUsd: 0, silent: false };
  const deadline = Date.now() + STT_BUDGET_MS;
  const waiting = readingPlan(env, opts.outside);
  // The full time of the engine asked last (Pawan in the default order), kept free for it.
  const reserve = ENGINE_TIMEOUT_MS[waiting[waiting.length - 1]];
  // The tries that have not answered yet, each as the call that stops it and its timers.
  const open = new Set<() => void>();
  const silent = new Set<string>();
  // What the tries without words were paid: it goes with the reading that did hear them.
  let spent = 0;
  let done = false;

  return new Promise((resolve) => {
    const end = (heard: Transcript | null) => {
      if (done) return;
      done = true;
      // The ones still running are stopped. They were asked, so they are counted.
      for (const stop of open) {
        stop();
        spent += RENDER_USD.note;
      }
      open.clear();
      const answeredSilent = silent.size > 0;
      resolve(heard ? { heard: { ...heard, costUsd: heard.costUsd + spent }, unheardUsd: 0, silent: answeredSilent } : { heard: null, unheardUsd: spent, silent: answeredSilent });
    };

    const next = () => {
      if (done) return;
      let engine = waiting.shift();
      while (engine && silent.has(makerOf(engine))) engine = waiting.shift();
      const ms = engine ? attemptTimeout(engine, deadline - Date.now()) : null;
      if (!engine || ms == null) {
        if (!open.size) end(null);
        return;
      }
      const ac = new AbortController();
      const limit = setTimeout(() => ac.abort(new DOMException("no answer in time", "TimeoutError")), ms);
      const slow = setTimeout(next, Math.min(STT_SLOW_MS, Math.max(0, deadline - Date.now() - reserve)));
      const stop = () => {
        clearTimeout(limit);
        clearTimeout(slow);
        ac.abort();
      };
      open.add(stop);
      const stopped = new Promise<never>((_, reject) => ac.signal.addEventListener("abort", () => reject(ac.signal.reason), { once: true }));
      const asked = engine;
      // A try that is no longer in `open` was left behind and is already counted.
      void Promise.race([transcribeWith(asked, audio, mime, ms, ac.signal, opts), stopped]).then(
        (t) => {
          if (!open.delete(stop)) return;
          stop();
          if (t.text) return end(t);
          spent += t.costUsd;
          silent.add(makerOf(asked));
          next();
        },
        (e) => {
          if (!open.delete(stop)) return;
          stop();
          spent += paidFor(e);
          console.error("[stt]", e instanceof Error ? e.message : "failed");
          next();
        },
      );
    };

    next();
  });
}
