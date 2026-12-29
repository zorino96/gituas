/** Languages with fixed phrases: Sorani, Badini (Arabic script), Arabic, Kurdish in Latin letters, English, Spanish, Portuguese. */
export type Lang = "ckb" | "kmr" | "ar" | "ku_latn" | "en" | "es" | "pt";
export const LANGS: readonly Lang[] = ["ckb", "kmr", "ar", "ku_latn", "en", "es", "pt"];
/** The only languages a shop in Iraq is answered in. */
export const IRAQ_LANGS: readonly Lang[] = ["ckb", "kmr", "ar", "ku_latn", "en"];

const isLang = (code: string): code is Lang => (LANGS as readonly string[]).includes(code);
/** A language code we have no phrases for, as the classifier or a stored message writes it ("fr", "de"). */
const OTHER_CODE = /^[a-z]{2,3}$/;

/** The language the fixed phrases are written in for a stored or detected code. Another language reads English; nothing or nonsense is `unknown`. */
export function phraseLang(code: string | null | undefined, unknown: Lang): Lang {
  if (!code) return unknown;
  if (isLang(code)) return code;
  return OTHER_CODE.test(code) ? "en" : unknown;
}

/** The buyer's own language when there are no fixed phrases for it, so that only what the AI writes is in it. */
export function tongueOf(code: string | null | undefined): string | undefined {
  return code && !isLang(code) && OTHER_CODE.test(code) ? code : undefined;
}

/** The language city names are written in: there are only Arabic, Sorani and Latin-letter names. */
export function cityLangOf(lang: Lang): "ar" | "ckb" | "en" {
  return lang === "ar" ? "ar" : lang === "ckb" || lang === "kmr" ? "ckb" : "en";
}

/**
 * The language an answer is written in. A buyer who types Kurdish in Latin letters ("slaw, ba chanda") is answered in Sorani in its own
 * letters: asked for "Latin Kurdish" the model writes Kurmanji spelling, which Sorani buyers do not use (owner, 2026-12-13).
 * A shop `outside` Iraq keeps it: there Latin letters are how Kurdish is written.
 */
export const replyLang = (lang: Lang, outside = false): Lang => (lang === "ku_latn" && !outside ? "ckb" : lang);

/** The currencies a shop outside Iraq may price in; a shop in Iraq keeps IQD and USD. */
export const SHOP_CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "CHF", "SEK", "NOK", "DKK", "PLN", "TRY", "MXN", "BRL", "COP", "ARS", "CLP", "PEN", "IQD"] as const;
export type ShopCurrency = (typeof SHOP_CURRENCIES)[number];

const EXPONENT: Record<string, number> = { IQD: 0, USD: 2, CLP: 0 };
const ARABIC_SCRIPT = new Set<Lang>(["ckb", "kmr", "ar"]);
/** Signs that name one currency by themselves; the others keep their code. */
const SIGN: Record<string, string> = { EUR: "€", GBP: "£", BRL: "R$", PEN: "S/" };
/** Written "$250 MXN" by the people who use them: their own sign, and the code so that it is not read as dollars. */
const PESOS = new Set(["MXN", "COP", "ARS", "CLP"]);
/** Money of countries that write 1.250,50. Only a Spanish or Portuguese answer follows the country. */
const DECIMAL_COMMA = new Set(["EUR", "BRL", "COP", "ARS", "CLP", "SEK", "NOK", "DKK", "PLN", "TRY"]);

export function exponentOf(currency: string): number {
  return EXPONENT[currency.toUpperCase()] ?? 2;
}

/**
 * German, French, Italian and Turkish have no fixed texts of ours, but the facts the model copies write money as they do: the amount
 * first, a comma before the cents. Their thousands mark:
 */
const TONGUE_THOUSANDS = new Map([["de", "."], ["it", "."], ["tr", "."], ["fr", " "]]);
/** Turkish shops write "1.250 TL". */
const TONGUE_SIGN: Record<string, string> = { EUR: "€", GBP: "£", USD: "$", TRY: "TL" };

/** Null for every other language: formatMoney writes it. */
export function tongueMoney(amountMinor: number, currency: string, tongue: string | undefined): string | null {
  const thousands = TONGUE_THOUSANDS.get(tongue ?? "");
  if (!thousands) return null;
  const cur = currency.toUpperCase();
  const exp = exponentOf(cur);
  const value = amountMinor / 10 ** exp;
  const [whole, cents] = new Intl.NumberFormat("en-US", { minimumFractionDigits: Number.isInteger(value) ? 0 : exp, maximumFractionDigits: exp }).format(value).split(".");
  return `${whole.split(",").join(thousands)}${cents ? `,${cents}` : ""} ${TONGUE_SIGN[cur] ?? cur}`;
}

/** Arabic-Indic digits for Arabic-script languages, Western digits otherwise; decimals only when there are some. */
export function formatMoney(amountMinor: number, currency: string, lang: Lang): string {
  const cur = currency.toUpperCase();
  const exp = exponentOf(cur);
  const value = amountMinor / 10 ** exp;
  const arabic = ARABIC_SCRIPT.has(lang);
  const iberian = lang === "es" || lang === "pt";
  // Portuguese writes a comma for dollars and dinars too; Spanish in Latin America writes US$12.50.
  const comma = iberian && (DECIMAL_COMMA.has(cur) || (lang === "pt" && (cur === "USD" || cur === "IQD")));
  const whole = Number.isInteger(value);
  const n = new Intl.NumberFormat(arabic ? "ar-IQ" : comma ? "pt-BR" : "en-US", {
    numberingSystem: arabic ? "arab" : "latn",
    minimumFractionDigits: whole ? 0 : exp,
    maximumFractionDigits: exp,
  }).format(value);
  if (cur === "IQD") return arabic ? `${n} د.ع` : `${n} IQD`;
  if (cur === "USD") {
    // "$" alone reads as local money in Latin America.
    if (iberian) return lang === "es" ? `US$${n}` : `US$ ${n}`;
    return arabic ? `${n} $` : `$${n}`;
  }
  // Kurdish and Arabic: the number, then the sign or the code.
  if (lang !== "en" && !iberian) return `${n} ${SIGN[cur] ?? cur}`;
  if (PESOS.has(cur)) return `$${n} ${cur}`;
  if (cur === "EUR") return iberian ? `${n} €` : `€${n}`;
  if (cur === "GBP") return `£${n}`;
  if (cur === "BRL" || cur === "PEN") return `${SIGN[cur]} ${n}`;
  return `${n} ${cur}`;
}
