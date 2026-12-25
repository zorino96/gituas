// The speech part of the chat's video editor: the runner (which holds no speech keys by design) sends the app one small audio piece at a time,
// the app reads it (the same speech readers as a buyer's voice note) and counts the reading from the workspace's AI allowance, and the
// subtitle lines can be translated with the cheapest text model. Only what we pay for is counted: a
// silent piece was read, so it is; a reading no engine answered and a workspace with nothing left cost nothing, and a failed edit gives its
// readings back, a few times a month (queue.ts giveBackSpeech).

import { aiForTenant } from "@/lib/ai/for-store";
import { completeJson } from "@/lib/ai/provider";
import { takeDaily } from "@/lib/ai/slots";
import { realDeps, voiceToText, type VoiceFail } from "@/lib/chat/transcribe";
import { ASSUMPTIONS } from "@/lib/billing/economics";
import type { Lang } from "@/lib/i18n/lang";

/** Pieces one workspace may have read in a day: a five-minute video is about thirty, so this is about twenty videos. A fence against a loop, not a plan limit. */
export const SPEECH_PIECES_PER_DAY = 600;
const TRANSLATE_LINES_MAX = 300;
const TRANSLATE_LINE_CHARS = 300;

export type Piece = { ok: true; text: string; counted: boolean } | { ok: false; code: VoiceFail; counted: boolean };

/** Reads one audio piece. `counted` says whether a reading was billed (it may be billed even when no words were heard). */
export async function readSpeechPiece(who: { tenantId: string; userId: string }, audio: Buffer, mime: string): Promise<Piece> {
  let counted = false;
  const r = await voiceToText(who, audio, mime, null, {
    ...realDeps,
    take: (scope) => takeDaily(scope, "videoedit_speech_day", 1, SPEECH_PIECES_PER_DAY),
    spend: async (scope) => {
      counted = true;
      // A piece's fixed price, not this reading's cost: a failed edit gives its pieces back by their number (queue.ts).
      return realDeps.spend(scope, ASSUMPTIONS.asrUsdPerPiece);
    },
  });
  return r.ok ? { ok: true, text: r.text, counted } : { ok: false, code: r.code, counted };
}

const NAMES: Record<Lang, string> = {
  ckb: "Central Kurdish (Sorani), written in the Kurdish Arabic script with the letters ڕ ڵ ێ ۆ ە used correctly",
  ar: "Arabic",
  en: "English",
};

/** Subtitle lines in another language. Null when it could not be done (the subtitles then stay in the spoken language). */
export async function translateLines(tenantId: string, lines: string[], to: Lang): Promise<string[] | null> {
  if (!lines.length || lines.length > TRANSLATE_LINES_MAX) return null;
  try {
    const ai = await aiForTenant(tenantId);
    const r = await completeJson<{ lines: string[] }>(
      {
        system:
          `You translate subtitle lines into ${NAMES[to]}. Keep each line short and natural, keep names and numbers as they are, and never add or drop a line. ` +
          'Answer ONLY with JSON: {"lines": ["...", ...]} with exactly as many lines as you were given, in the same order.',
        user: JSON.stringify({ lines }),
        strength: "fast",
        tier: ai.tier,
        meter: ai.meter,
        maxTokens: Math.min(6000, 200 + lines.length * 120),
        budgetMs: 40_000,
      },
      (d) => {
        const l = (d as { lines?: unknown } | null)?.lines;
        return Array.isArray(l) && l.length === lines.length && l.every((x) => typeof x === "string" && x.trim()) ? { lines: l.map((x: string) => x.trim().slice(0, TRANSLATE_LINE_CHARS)) } : null;
      },
    );
    return r.data.lines;
  } catch (e) {
    console.error("[videoedit] translation failed:", e instanceof Error ? e.message.slice(0, 120) : "unknown");
    return null;
  }
}

export { TRANSLATE_LINES_MAX, TRANSLATE_LINE_CHARS };
