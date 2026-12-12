// Voice message to text for the chat box: checks (type, size, length, daily fence, allowance), one transcribe() call, the text back.
// The audio is held in memory for the call only; nothing is stored. The text is never sent by itself: the screen puts it in the box.

import { chooseTier, recordSpend } from "@/lib/ai/meter";
import { takeDaily } from "@/lib/ai/slots";
import { subscribedOf } from "@/lib/shop/tenant-plans";
import { STT_MAX_BYTES, transcribe, type Transcript } from "@/lib/voice/stt";

export const VOICE_MAX_SECONDS = 60;
/**
 * Readings one person may make in a day. Counted for shops too (review 2026-12-08): a reading that
 * hears no words (silence, noise) is tried on every speech engine in turn, each one billed, and comes back "failed", which is NOT
 * charged to the allowance; without this count a recording of silence could be sent again and again at our cost.
 */
export const VOICE_PER_DAY = 40;
/**
 * What one reading is charged as, in Haiku tokens: 4,000 at $1 per million is $0.004, the same figure the plans are priced with
 * (ASSUMPTIONS.asrUsdPerNote in src/lib/billing/economics.ts). It counts against the essential part of the allowance.
 */
const SPEND_TOKENS_IN = 4_000;

export type VoiceFail = "type" | "size" | "length" | "limit" | "allowance" | "plan" | "empty" | "failed";
export type VoiceResult = { ok: true; text: string } | { ok: false; code: VoiceFail };

const OK_TYPE = /^audio\/(webm|mp4|x-m4a|m4a|aac|ogg|mpeg|wav|x-wav)(;|$)/i;

export interface VoiceDeps {
  transcribe: (audio: Buffer, mime: string) => Promise<Transcript | null>;
  take: (scope: string, metric: string, wanted: number, cap: number) => Promise<number>;
  tier: (scope: string) => Promise<string | null>;
  spend: (scope: string) => Promise<unknown>;
  /** Speech is read by paid engines (OpenRouter, Pawan): only for a workspace on a plan above Free. */
  subscribed: (scope: string) => Promise<boolean>;
}

export const realDeps: VoiceDeps = {
  transcribe: (a, m) => transcribe(a, m),
  take: takeDaily,
  tier: (scope) => chooseTier({ scope }, "haiku", { essential: true }),
  spend: (scope) => recordSpend({ scope }, "haiku", SPEND_TOKENS_IN, 0),
  subscribed: subscribedOf,
};

export async function voiceToText(
  who: { tenantId: string; userId: string; kind?: "shop" },
  audio: Buffer,
  mime: string,
  seconds: number | null,
  deps: VoiceDeps = realDeps,
): Promise<VoiceResult> {
  if (!OK_TYPE.test(mime)) return { ok: false, code: "type" };
  if (audio.length === 0) return { ok: false, code: "empty" };
  if (audio.length > STT_MAX_BYTES) return { ok: false, code: "size" };
  if (seconds !== null && seconds > VOICE_MAX_SECONDS + 1) return { ok: false, code: "length" };
  if (!(await deps.subscribed(who.tenantId).catch(() => false))) return { ok: false, code: "plan" };
  if ((await deps.tier(who.tenantId).catch(() => null)) === null) return { ok: false, code: "allowance" };
  // Per person per day, for every workspace (VOICE_PER_DAY says why shops keep it): the counter is the workspace's, the metric names the person.
  if ((await deps.take(who.tenantId, `voice_in_day_${who.userId}`, 1, VOICE_PER_DAY).catch(() => 0)) < 1) return { ok: false, code: "limit" };
  const t = await deps.transcribe(audio, mime.split(";")[0]).catch(() => null);
  if (!t) return { ok: false, code: "failed" };
  await deps.spend(who.tenantId).catch(() => undefined);
  const text = t.text.trim();
  return text ? { ok: true, text } : { ok: false, code: "empty" };
}
