import type { AiOptions } from "@/lib/ai/for-store";
import { completeJson, type JsonCall } from "@/lib/ai/provider";
import { hasDigit } from "./digits";
import type { Lang } from "./money";
import { knownTongue, readsNumbers } from "./smart";

export type Completer = (call: JsonCall) => Promise<unknown>;

export const MAX_REPLY = 300;

const LANG_NAME: Record<Lang, string> = {
  ckb: "Central Kurdish (Sorani) in Arabic script",
  kmr: "Badini (Northern Kurdish) in Arabic script",
  ar: "Iraqi Arabic",
  ku_latn: "Kurdish written in Latin letters",
  en: "English",
  es: "Spanish",
  pt: "Portuguese",
};

const TONGUES = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

const defaultCompleter: Completer = async (call) => (await completeJson(call)).data;

/**
 * Rewrite one of the merchant's samples so repeated replies do not read as a
 * bot (and are not flagged as spam). The rewrite must pass the guard — no
 * digits, at most MAX_REPLY characters — or the sample goes out verbatim. `tongue` is
 * the buyer's own language when there are no fixed phrases for it ("fr").
 */
export async function varySample(sample: string, lang: Lang, complete: Completer = defaultCompleter, ai?: AiOptions, tongue?: string): Promise<{ text: string; ai: boolean }> {
  const own = knownTongue(tongue);
  // A language the guard cannot read numbers in gets no words of the model's: the sample goes as it is.
  if (own && !readsNumbers(own)) return { text: sample, ai: false };
  const language = own ? TONGUES.of(own)! : LANG_NAME[lang];
  try {
    const data = await complete({
      system: `You rewrite a short reply that a shop posts on social media. Write it in ${language}. Keep the meaning and the warm tone, change the wording. One or two short sentences, at most one emoji. Never write any number, price, size or phone number. Return JSON {"text": "..."}.`,
      user: `"""${sample.slice(0, MAX_REPLY)}"""`,
      strength: "fast",
      tier: "haiku",
      meter: ai?.meter,
      maxTokens: 220,
    });
    const out = (data as { text?: unknown } | null)?.text;
    const text = typeof out === "string" ? out.trim() : "";
    if (text && text.length <= MAX_REPLY && !hasDigit(text)) return { text, ai: true };
  } catch {
    /* the merchant's own words are always a safe answer */
  }
  return { text: sample, ai: false };
}
