// Voice message to text for the chat box: checks (type, size, length, daily fence, allowance), one transcribe() call, the text back.
// The audio is held in memory for the call only; nothing is stored. The text is never sent by itself: the screen puts it in the box.

import { chooseTier, recordCostUsd } from "@/lib/ai/meter";
import { takeDaily } from "@/lib/ai/slots";
import { subscribedOf } from "@/lib/shop/tenant-plans";
import { readAudio, STT_MAX_BYTES } from "@/lib/voice/stt";
import { isOutsideShop } from "@/lib/workspace/outside";

export const VOICE_MAX_SECONDS = 60;
/**
 * Readings one person may make in a day. Counted for shops too (review 2026-12-08). A recording with no words in it (silence, noise)
 * is tried on every speech engine in turn and each one is billed, so it is charged to the allowance like any other (2026-12-24); only a
 * reading that was paid nothing (every engine refused or could not be reached) is free.
 */
export const VOICE_PER_DAY = 40;
export type VoiceFail = "type" | "size" | "length" | "limit" | "allowance" | "plan" | "empty" | "failed";
export type VoiceResult = { ok: true; text: string } | { ok: false; code: VoiceFail };

const OK_TYPE = /^audio\/(webm|mp4|x-m4a|m4a|aac|ogg|mpeg|wav|x-wav)(;|$)/i;

export interface VoiceDeps {
  /** The words and what the reading cost; "" when paid but without words, `silent: false` when no engine really answered. Null when nothing was paid. */
  transcribe: (audio: Buffer, mime: string, scope: string) => Promise<{ text: string; costUsd: number; silent?: boolean } | null>;
  take: (scope: string, metric: string, wanted: number, cap: number) => Promise<number>;
  tier: (scope: string) => Promise<string | null>;
  spend: (scope: string, costUsd: number) => Promise<unknown>;
  /** Speech is read by paid engines (OpenRouter, Pawan): only for a workspace on a plan above Free. */
  subscribed: (scope: string) => Promise<boolean>;
}

export const realDeps: VoiceDeps = {
  transcribe: async (a, m, scope) => {
    // Outside Iraq the speaker's own language is asked for, not Kurdish.
    const r = await readAudio(a, m, process.env, { outside: await isOutsideShop(scope) });
    return r.heard ?? (r.unheardUsd > 0 ? { text: "", costUsd: r.unheardUsd, silent: r.silent } : null);
  },
  take: takeDaily,
  tier: (scope) => chooseTier({ scope, essential: true }, "haiku"),
  // What the reading really cost: out of the allowance first, what goes past it out of the top-up balance.
  spend: (scope, costUsd) => recordCostUsd({ scope, essential: true }, costUsd),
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
  const t = await deps.transcribe(audio, mime.split(";")[0], who.tenantId).catch(() => null);
  if (!t) return { ok: false, code: "failed" };
  await deps.spend(who.tenantId, t.costUsd).catch(() => undefined);
  const text = t.text.trim();
  if (text) return { ok: true, text };
  // Paid tries that all timed out or were unreadable are a failed reading, not a silent recording.
  return { ok: false, code: t.silent === false ? "failed" : "empty" };
}
