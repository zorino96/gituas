/** Languages the shop answers in: Sorani, Badini (Arabic script), Arabic, Kurdish in Latin letters, English. */
export type Lang = "ckb" | "kmr" | "ar" | "ku_latn" | "en";
export const LANGS: readonly Lang[] = ["ckb", "kmr", "ar", "ku_latn", "en"];

/**
 * The language an answer is written in. A buyer who types Kurdish in Latin letters ("slaw, ba chanda") is answered in Sorani in its own
 * letters: asked for "Latin Kurdish" the model writes Kurmanji spelling, which Sorani buyers do not use (owner, 2026-12-13).
 * A shop `outside` Iraq keeps it: there Latin letters are how Kurdish is written.
 */
export const replyLang = (lang: Lang, outside = false): Lang => (lang === "ku_latn" && !outside ? "ckb" : lang);

const EXPONENT: Record<string, number> = { IQD: 0, USD: 2 };
const ARABIC_SCRIPT = new Set<Lang>(["ckb", "kmr", "ar"]);

export function exponentOf(currency: string): number {
  return EXPONENT[currency.toUpperCase()] ?? 2;
}

/** Arabic-Indic digits for Arabic-script languages, Western digits otherwise; decimals only when there are some. */
export function formatMoney(amountMinor: number, currency: string, lang: Lang): string {
  const cur = currency.toUpperCase();
  const exp = exponentOf(cur);
  const value = amountMinor / 10 ** exp;
  const arabic = ARABIC_SCRIPT.has(lang);
  const whole = Number.isInteger(value);
  const n = new Intl.NumberFormat(arabic ? "ar-IQ" : "en-US", {
    numberingSystem: arabic ? "arab" : "latn",
    minimumFractionDigits: whole ? 0 : exp,
    maximumFractionDigits: exp,
  }).format(value);
  if (cur === "USD") return arabic ? `${n} $` : `$${n}`;
  if (cur === "IQD") return arabic ? `${n} د.ع` : `${n} IQD`;
  return `${n} ${cur}`;
}
