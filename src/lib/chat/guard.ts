// The rules that keep a model from doing more than the person meant, and from carrying a customer's words into the world.
// Pure functions only: the loop and the confirmation endpoint call them, and the tests pin every rule.

import { SUPPORT_WHATSAPP } from "@/lib/support";
import type { Risk } from "./types";

export type Decision = "run" | "confirm";

/**
 * Whether a tool's change runs at once or waits for the person's Confirm (owner order 2026-12-11: the chat is a conversation, so what the
 * person asks for is done, and the chat says so in words).
 *
 *   destructive                       always waits (a removal that cannot be brought back)
 *   a turn that read customer text or a web page (tainted), and a private message to a person the owner did not name
 *                                     waits (the words of a stranger may be steering the model)
 *   everything else                   runs: posts, replies, messages, scheduling, pictures, videos, edits, settings, ads, standing rules
 *
 * The autonomy setting (ASK / LOW / ALL) no longer holds anything back. The danger screen, the plan allowance, the role checks, the
 * idempotency of a run and the audit log are not in this function and are all still in force.
 */
export function decide(i: { risk: Risk; tainted?: boolean; /** This write sends a private message to a person the owner's own words do not name, or carries a phone, address or link the owner never wrote. */ toOther?: boolean }): Decision {
  if (i.risk === "destructive") return "confirm";
  if (i.tainted && i.toOther) return "confirm";
  return "run";
}

/** Writes that answer a comment in public under the person's own post: the owner asking to answer a post's comments names them. */
export const PUBLIC_REPLY_TOOLS: ReadonlySet<string> = new Set(["reply_to_comment", "reply_to_comments", "reply_to_instagram_mention"]);

/**
 * Whether a private message goes to a person the owner did not name. Public replies never count; a message with no recipient that can be read
 * from its card counts as "not named" (so it waits). A recipient is named when the owner's own words (the corpus) hold the name, or a
 * word of it of three letters or more.
 */
export function messageToOther(i: { tool: string; recipients: string[]; corpus: string }): boolean {
  if (PUBLIC_REPLY_TOOLS.has(i.tool)) return false;
  if (!i.recipients.length) return true;
  // Only what the owner said here names a person: a piece of one of their saved links does not.
  const said = i.corpus.replace(OWN_RE, "");
  const words = new Set(said.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  return !i.recipients.every((r) => {
    const name = foldForMatch(r).toLowerCase().trim();
    if (!name) return false;
    // A short name ("Ali") is a piece of many words ("quality"): it must stand as a word. A longer one may carry a suffix (Kurdish "...ەکە").
    if (name.length >= 4 ? said.includes(name) : words.has(name)) return true;
    return name.split(/[^\p{L}\p{N}]+/u).some((w) => w.length >= 3 && words.has(w));
  });
}

/** Field names that carry a phone number, address or link a buyer is sent to. */
const CONTACT_KEY = /^(?:phone|number|website|email|url|link|contact_phone|cta_url)$/i;

/**
 * In a turn that read customer text or a web page: whether a write's arguments carry a phone number, e-mail, link or handle (under a contact
 * field such as phone, number, website, email, url, link) that the owner's own words do not hold. Such a write could send buyers to a stranger,
 * so it waits for Confirm. Free-text fields are already cleaned by cleanOutbound; this covers the plain contact fields.
 */
export function foreignContact(args: unknown, corpus: string): boolean {
  const walk = (node: unknown, key: string): boolean => {
    if (typeof node === "string" || typeof node === "number") {
      if (!CONTACT_KEY.test(key)) return false;
      const v = String(node).trim();
      return !!v && cleanOutbound(v, corpus).replace(/\s+/g, "") !== v.replace(/\s+/g, "");
    }
    if (Array.isArray(node)) return node.some((x) => walk(x, key));
    if (node && typeof node === "object") return Object.entries(node as Record<string, unknown>).some(([k, v]) => walk(v, k));
    return false;
  };
  return walk(args, "");
}

/** Control characters, zero-width and bidirectional-override characters: nothing a person types on purpose in a caption. */
// Built from code points so that no invisible character is ever written into this source file.
const INVISIBLE_RANGES: [number, number][] = [[0, 8], [0x0b, 0x0c], [0x0e, 0x1f], [0x7f, 0x7f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x180e, 0x180e], [0x200b, 0x200b], [0x200e, 0x200f], [0x202a, 0x202e], [0x2060, 0x2060], [0x2066, 0x2069], [0xfeff, 0xfeff]];
const unicodeEscape = (n: number) => `${String.fromCharCode(92)}u${n.toString(16).padStart(4, "0")}`;
const INVISIBLE = new RegExp(`[${INVISIBLE_RANGES.map(([a, b]) => (a === b ? unicodeEscape(a) : `${unicodeEscape(a)}-${unicodeEscape(b)}`)).join("")}]`, "g");

export const stripInvisible = (s: string): string => s.replace(INVISIBLE, "");

/** The left-to-right and right-to-left marks: they order a line that mixes Kurdish or Arabic with Latin, so a post keeps them. */
const DIRECTION_MARKS = new Set([0x200e, 0x200f]);
/** stripInvisible, but the two direction marks stay. For text that is shown or posted, never for matching. */
export const stripHidden = (s: string): string => s.replace(INVISIBLE, (c) => (DIRECTION_MARKS.has(c.charCodeAt(0)) ? c : ""));

/** Arabic-Indic and Persian digits as ASCII digits, one character for one (so positions stay the same). */
export const toWesternDigits = (s: string): string =>
  s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10));

/** Links that may stay in text we write: WhatsApp support and our own site. */
const OURS = new RegExp(`^https://(wa\\.me/${SUPPORT_WHATSAPP}(\\?\\S*)?|(www\\.)?gituas\\.com(/\\S*)?)$`, "i");
/** Punctuation that ends a sentence, and so is not part of the link before it. */
const TRAILING = /[.,;:!?؟،؛…"'”»)\]]+$/;

const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'`«»\[\]()]+/gi;
const EMAIL_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const TLDS =
  "com|net|org|iq|krd|io|me|app|co|info|tv|shop|store|link|ly|ai|dev|xyz|site|online|top|click|ru|cn|tk|ml|ga|cf|gq|to|cc|ws|biz|us|uk|de|fr|in|pk|ir|tr|ae|sa|eg|lb|sy|gl|gd|by|page|live|club|vip|work|world|digital|website|space|fun|icu|cyou|win|bid|loan|men|stream|download|zip|mov";
const DOMAIN_RE = new RegExp(String.raw`(?<![A-Za-z0-9@/.-])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.(?:${TLDS})\b(?:/[^\s<>"'«»]*)?`, "giu");
const HANDLE_RE = /(?<![\p{L}\p{N}_.])@[\p{L}\p{N}_.]{2,}/gu;
/** A run of digits with up to three separators of any kind between them (spaces, dots, dashes, slashes, commas, brackets). */
const PHONE_RE = /(?<![0-9])[+(]?[0-9](?:[^\p{L}\p{N}]{0,3}[0-9]){6,}(?![0-9])/gu;
/** 2026-10-19, 19/10/2026, 2026-10-19 19:00: a date is not a phone number. */
/** 1,500,000 or 1.500.000.000: digits in groups of three. */

/** 08:00 - 20:00 and 9:30: opening hours are not phone numbers. */
const TIME_RANGE = /^\d{1,2}:\d{2}(?:\s*[-–—]\s*\d{1,2}:\d{2})*$/;
const DATE_LIKE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/;

/**
 * A text as it is compared, with the SAME length as the text itself so that a match can be cut out of the original: compatibility
 * forms folded when that keeps the length (full-width letters and digits) and digits as ASCII.
 */
export function foldForMatch(s: string): string {
  const n = s.normalize("NFKC");
  return toWesternDigits(n.length === s.length ? n : s);
}

// Pieces the owner saved or wrote in their shop's own texts (src/lib/shop/own-links.ts) count only WHOLE: a saved page lets exactly that
// address out, never a longer look-alike of it, and never a shorter piece of it. They travel inside the corpus between two private-use
// characters, after the free text, so that everything which takes a corpus reads them.
const OWN_OPEN = String.fromCharCode(0xe001);
const OWN_CLOSE = String.fromCharCode(0xe002);
/** Stands where an own link was while the passes run, so that none of them cuts a part out of it. */
const HOLE = String.fromCharCode(0xe000);
const HOLE_FIRST = 0xe100;
const MARKS = new RegExp(`[${HOLE}-${OWN_CLOSE}]`, "g");
const OWN_RE = new RegExp(`${OWN_OPEN}([^${OWN_CLOSE}]*)${OWN_CLOSE}`, "g");
const HELD_RE = new RegExp(`${HOLE}(.)${HOLE}${HOLE}`, "g");

export type OwnKind = "link" | "phone" | "handle";

/** A link as all its spellings share it: no scheme, no "www.", the host in lower case, no one trailing slash. The path keeps its case. */
export function linkKey(link: string): string {
  const bare = link.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
  const end = bare.search(/[/?#]/);
  return end < 0 ? bare.toLowerCase() : bare.slice(0, end).toLowerCase() + bare.slice(end);
}

const ownKey = (kind: OwnKind, value: string): string =>
  kind === "link" ? `L${linkKey(value)}` : kind === "phone" ? `P${toWesternDigits(value).replace(/\D/g, "")}` : `H${foldForMatch(value).toLowerCase().replace(/\.+$/, "")}`;

/** One of the owner's own pieces, as an entry of the corpus that matches whole pieces only. */
export function ownPiece(kind: OwnKind, value: string): string {
  return `${OWN_OPEN}${ownKey(kind, value).replace(MARKS, "")}${OWN_CLOSE}`;
}

const isOwnPiece = (s: string): boolean => s.startsWith(OWN_OPEN) && s.endsWith(OWN_CLOSE);

/** What may stand before a link without being a part of it: brackets and quotes. */
const LINK_OPENERS = /^[(\[{<«“‘"'*]+/u;
/**
 * A tail after a link that is no part of the address: emoji, or a zero-width non-joiner and a Kurdish ending. Nothing else may be in it:
 * a dot of any width, an @ or a Latin letter there would make the whole run another site's address.
 */
const LINK_ENDING = new RegExp(`[${String.fromCharCode(0x200c)}\\p{Extended_Pictographic}\\p{Regional_Indicator}][${String.fromCharCode(0x200c, 0x200d)}\\p{Extended_Pictographic}\\p{Regional_Indicator}\\p{Emoji_Modifier}\\p{M}\\p{Script=Arabic}]*$`, "u");

/** Puts every link that is exactly one of the owner's own aside (the whole run between two spaces, never a part of it). */
function holdOwnLinks(text: string, own: Set<string>, held: string[]): string {
  return text.replace(/\S+/g, (run) => {
    const lead = LINK_OPENERS.exec(run)?.[0] ?? "";
    const rest = run.slice(lead.length).replace(TRAILING, "");
    // A sign that a browser reads as a letter (a circled M, a trade mark) continues the address: then it is no ending.
    const tail = LINK_ENDING.exec(rest)?.[0] ?? "";
    const core = (tail && tail === tail.normalize("NFKC") ? rest.slice(0, -tail.length) : rest).replace(TRAILING, "");
    if (!core || held.length >= 500 || !own.has(`L${linkKey(core)}`)) return run;
    held.push(core);
    return `${lead}${HOLE}${String.fromCharCode(HOLE_FIRST + held.length - 1)}${HOLE}${HOLE}${run.slice(lead.length + core.length)}`;
  });
}

/** What the person typed themselves (and facts about their own shop): the only source of a link, number or handle in public text. */
export function ownerCorpus(texts: string[], extra: string[] = []): string {
  const all = [...texts, ...extra];
  const free = all.filter((t) => !isOwnPiece(t)).join("\n").replace(MARKS, "");
  return foldForMatch(stripInvisible(free)).toLowerCase() + all.filter(isOwnPiece).join("");
}

const digitsOnly = (s: string) => toWesternDigits(s).replace(/\D/g, "");

/** Replaces every match of `re` (found in the folded copy) in the original text by whatever `replace` says. */
function substitute(text: string, re: RegExp, replace: (original: string, folded: string) => string): string {
  const folded = foldForMatch(text);
  let out = "";
  let last = 0;
  for (const m of folded.matchAll(re)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    out += text.slice(last, start) + replace(text.slice(start, end), m[0]);
    last = end;
  }
  return out + text.slice(last);
}

/**
 * Free text that a buyer or the public will read, with every link, e-mail address, phone number, @handle and domain removed unless
 * the person typed it themselves (it is in `corpus`) or it is ours. A customer's message that smuggles "call 0750…" or "see
 * evil.example" into what the model writes can then not reach a post or a reply. The rest of the text is left exactly as it was
 * (its own digits and letters included); whitespace left by a removal is folded. Each piece taken out is added to `removed`.
 */
export function cleanOutbound(text: string, corpus: string, removed?: string[]): string {
  const gone: string[] = [];
  const out = cleanPieces(stripInvisible(text), corpus, gone);
  // Nothing to take out: the direction marks the writer put in stay. The text is checked with them as well, so that a mark cannot
  // hide an address from the passes above and show it on the platform.
  const marked = stripHidden(text);
  if (!gone.length && marked !== stripInvisible(text)) {
    const also: string[] = [];
    const kept = cleanPieces(marked, corpus, also);
    if (!also.length && stripInvisible(kept) === out) return kept;
  }
  removed?.push(...gone);
  return out;
}

function cleanPieces(text: string, corpus: string, removed: string[]): string {
  const own = new Set<string>();
  const free = corpus.replace(OWN_RE, (_, entry: string) => (own.add(entry), ""));
  // Hidden characters out, and the usual disguises of a dot ("[.]", "(dot)") turned back into one so that the domain is seen.
  let t = text.replace(MARKS, "").replace(/\s*[\[(]\s*(?:\.|dot)\s*[\])]\s*/gi, ".");
  const held: string[] = [];
  if (own.size) t = holdOwnLinks(t, own, held);
  const typed = (piece: string) => free.includes(foldForMatch(piece).toLowerCase());
  const gone = (piece: string, left = ""): string => (removed.push(piece.trim()), left);
  t = substitute(t, URL_RE, (orig, found) => {
    const tail = TRAILING.exec(found)?.[0] ?? "";
    const url = tail ? found.slice(0, -tail.length) : found;
    return OURS.test(url) || typed(url) ? orig : gone(orig.slice(0, orig.length - tail.length), orig.slice(orig.length - tail.length));
  });
  t = substitute(t, EMAIL_RE, (orig) => (typed(orig) ? orig : gone(orig)));
  t = substitute(t, DOMAIN_RE, (orig) => (typed(orig) ? orig : gone(orig)));
  t = substitute(t, HANDLE_RE, (orig) => (typed(orig) || own.has(ownKey("handle", orig)) ? orig : gone(orig)));
  const corpusDigits = digitsOnly(free);
  t = substitute(t, PHONE_RE, (orig, found) => {
    const d = digitsOnly(found);
    if (corpusDigits.includes(d) || own.has(`P${d}`) || DATE_LIKE.test(found.trim()) || TIME_RANGE.test(found.trim())) return orig;

    // A number with a leading 0 or + and at least 7 digits, or any run of 10 digits or more, is a phone number; a price such as
    // 1,250,000 (7 digits, no leading zero) is not.
    return d.length >= 10 || (d.length >= 7 && /^[+(]?\s*(?:\+|0)/.test(found.trim())) ? gone(orig) : orig;
  });
  return t
    .replace(HELD_RE, (_, i: string) => held[i.charCodeAt(0) - HOLE_FIRST] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Words the owner does not know. Gituas keeps a Facebook Page and an Instagram account together in a "shop"; a Sorani answer that says
 * "شاپ" (also written "شۆپ") means that group, and the owner reads it as something he never connected. It is said as "گروپ" (group), which
 * is what it is. A word the model is told not to use still slips out of a long chat that already holds it, so it is changed here for good.
 */
export const ownerWords = (text: string): string => text.replace(/ش[اۆ]پ/g, "گروپ");

/**
 * The model's words to the person: invisible characters out, the server's "[tools:" records out, cut to a sane length. A thread's title
 * also gets the word swap and loses every link except ours. The owner's own shop chat is free (`free`): no word is
 * swapped, and links are only stripped when `links` is set (the turn read text written by strangers, so a link in the answer may be theirs).
 */
export function cleanAnswer(text: string, max = 3_000, opts: { free?: boolean; links?: boolean } = {}): string {
  const clean = opts.free ? stripInvisible(text) : ownerWords(stripInvisible(text));
  const noLinks = opts.free && !opts.links ? clean : clean.replace(URL_RE, (found) => {
    const tail = TRAILING.exec(found)?.[0] ?? "";
    const url = tail ? found.slice(0, -tail.length) : found;
    return OURS.test(url) ? found : tail;
  });
  return noLinks
    .replace(/^\[tools:[^\n]*\]\s*$/gim, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

/** A thread's title from the first thing the person said: one line, no links, short. */
export function titleFrom(text: string): string {
  const line = cleanAnswer(text.replace(/\s+/g, " "), 200).slice(0, 60).trim();
  return line || "…";
}
