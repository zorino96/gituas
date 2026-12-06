// How the danger filter (./screen.ts) reads text: one spelling for the many ways the same word is typed.
// Pure and synchronous. The rules (./screen-rules.ts) are folded with the same function, so both sides always agree.
//
// What it undoes: diacritics and accents, full-width and presentation-form letters (NFKD), upper case, invisible characters
// (zero-width, direction marks, soft hyphen), the stretched Arabic letter, the Arabic / Persian / Kurdish letter variants
// (ك ک ڪ گ are one letter here, ي ى ی ێ ئ another, ه ە ة ھ another, ۆ ؤ ۇ و another, and so on), Arabic-Indic digits, Cyrillic
// look-alikes, and (as a second reading) leetspeak ("b0mb", "s4rin").

/** Letters that are written differently by Arabic, Persian and Kurdish typists, folded to one. */
const GROUPS: [string, string][] = [
  ["ک", "كڪڭگݢ"],
  ["ی", "يىېێۍ"],
  ["ه", "ەةھہۀۂ"],
  ["و", "ۆۇۋۊۉ"],
  ["ل", "ڵ"],
  ["ر", "ڕ"],
  ["ف", "ڤ"],
  ["ب", "پ"],
  ["ج", "چ"],
  ["ز", "ژ"],
  ["ا", "ٱ"],
  ["i", "ıі"],
  ["a", "а"],
  ["e", "е"],
  ["o", "оο"],
  ["p", "р"],
  ["c", "с"],
  ["x", "х"],
  ["y", "у"],
  ["s", "ѕ"],
  ["h", "һ"],
  ["j", "ј"],
];
const MAP = new Map<string, string>();
for (const [to, from] of GROUPS) for (const ch of from) MAP.set(ch, to);

const TATWEEL = String.fromCharCode(0x0640);

/** Code points that print nothing: controls (not tab, line feed, carriage return), soft hyphen, zero-width, direction marks, joiners, filler. */
const INVISIBLE: [number, number][] = [
  [0, 8], [0x0b, 0x0c], [0x0e, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5],
  [0x180e, 0x180e], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0],
];
const invisible = (c: number) => INVISIBLE.some(([a, b]) => c >= a && c <= b);

/** The text without its invisible characters and tatweel. */
export function stripHidden(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (!invisible(c) && ch !== TATWEEL) out += ch;
  }
  return out;
}

/** One spelling per word: no diacritics, lower case, one letter for the look-alike letters, ASCII digits. */
export function fold(s: string): string {
  const t = s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  let out = "";
  for (const ch of t) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x0660 && c <= 0x0669) out += String.fromCharCode(48 + c - 0x0660);
    else if (c >= 0x06f0 && c <= 0x06f9) out += String.fromCharCode(48 + c - 0x06f0);
    else out += MAP.get(ch) ?? (ch === TATWEEL ? "" : ch);
  }
  return out;
}

const LEET: Record<string, string> = { "0": "o", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s" };

/**
 * A word typed with digits or symbols for letters ("b0mb", "s4rin", "nucl3ar", "k1ll") read as letters. The digit one is a letter i or
 * l, so two readings are made. Only a word that has Latin letters in it is touched, so "12 yo" and prices stay as they are.
 */
function leetReadings(text: string): string[] {
  if (!/[a-z]/.test(text) || !/[0-9@$]/.test(text)) return [text];
  const read = (one: string) =>
    text.replace(/\S{2,30}/g, (w) => (/[a-z]/.test(w) ? w.replace(/(?<=[a-z])[0-9@$]|[0-9@$](?=[a-z])/g, (m) => (m === "1" ? one : (LEET[m] ?? m))) : w));
  return [...new Set([text, read("i"), read("l")])];
}

/** Letters spaced out to hide a word ("s a r i n", "b.o.m.b") joined again. */
const spaced = (s: string) => s.replace(/(?<![\p{L}\p{N}])(?:[a-z][ .\-_*,]){3,}[a-z](?![\p{L}\p{N}])/gu, (m) => m.replace(/[ .\-_*,]/g, ""));

/**
 * The readings of a text the rules are run on: each is a list of sentences, each sentence the words (letters and digits only) joined by
 * one space. The plain reading first; a leetspeak reading only when the text has something to read that way.
 */
export function readings(text: string): string[][] {
  const base = fold(stripHidden(text));
  return leetReadings(base).map((r) =>
    spaced(r)
      .split(/[.!?؟۔…\n\r;]+/u)
      .map((x) => x.replace(/[^\p{L}\p{N}]+/gu, " ").trim())
      .filter(Boolean),
  );
}
