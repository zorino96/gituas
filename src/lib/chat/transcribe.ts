// Voice message to text for the chat box: checks (type, size, length, daily fence, allowance), one transcribe() call, the text back.
// The audio is held in memory for the call only; nothing is stored. The text is never sent by itself: the screen puts it in the box.

import { chooseTier, recordSpend } from "@/lib/ai/meter";
import { takeDaily } from "@/lib/ai/slots";
import { STT_MAX_BYTES, transcribe, type Transcript } from "@/lib/voice/stt";

export const VOICE_MAX_SECONDS = 60;
export const VOICE_PER_DAY = 40;
/** What one reading is charged as, in Haiku tokens (about a tenth of a cent): it counts against the essential part of the allowance. */
const SPEND_TOKENS_IN = 3_000;

export type VoiceFail = "type" | "size" | "length" | "limit" | "allowance" | "empty" | "failed";
export type VoiceResult = { ok: true; text: string } | { ok: false; code: VoiceFail };

const OK_TYPE = /^audio\/(webm|mp4|x-m4a|m4a|aac|ogg|mpeg|wav|x-wav)(;|$)/i;

export interface VoiceDeps {
  transcribe: (audio: Buffer, mime: string) => Promise<Transcript | null>;
  take: (scope: string, metric: string, wanted: number, cap: number) => Promise<number>;
  tier: (scope: string) => Promise<string | null>;
  spend: (scope: string) => Promise<unknown>;
}

export const realDeps: VoiceDeps = {
  transcribe: (a, m) => transcribe(a, m),
  take: takeDaily,
  tier: (scope) => chooseTier({ scope }, "haiku", { essential: true }),
  spend: (scope) => recordSpend({ scope }, "haiku", SPEND_TOKENS_IN, 0),
};

export async function voiceToText(
  who: { tenantId: string; userId: string },
  audio: Buffer,
  mime: string,
  seconds: number | null,
  deps: VoiceDeps = realDeps,
): Promise<VoiceResult> {
  if (!OK_TYPE.test(mime)) return { ok: false, code: "type" };
  if (audio.length === 0) return { ok: false, code: "empty" };
  if (audio.length > STT_MAX_BYTES) return { ok: false, code: "size" };
  if (seconds !== null && seconds > VOICE_MAX_SECONDS + 1) return { ok: false, code: "length" };
  if ((await deps.tier(who.tenantId).catch(() => null)) === null) return { ok: false, code: "allowance" };
  // Per person per day: the counter is the workspace's, the metric names the person.
  if ((await deps.take(who.tenantId, `voice_in_day_${who.userId}`, 1, VOICE_PER_DAY).catch(() => 0)) < 1) return { ok: false, code: "limit" };
  const t = await deps.transcribe(audio, mime.split(";")[0]).catch(() => null);
  if (!t) return { ok: false, code: "failed" };
  await deps.spend(who.tenantId).catch(() => undefined);
  const text = t.text.trim();
  return text ? { ok: true, text } : { ok: false, code: "empty" };
}
