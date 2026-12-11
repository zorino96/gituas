// What may be written into a product from a web search, and what may not. Pure: no network, no database.
//   - A fact is kept only when the page it names is one of the pages the search really returned (the reply's citations). Anything else
//     (no page, a page that was not searched, a model's memory) goes to the "check" list for the owner.
//   - Price, phone number, address, delivery and links are NEVER written from the web: a fact that mentions one is dropped.

import type { Citation } from "./call";

export interface RawFact {
  text: string;
  url: string;
}

export interface Facts {
  /** The facts a returned page supports, shortest-first order kept as the model gave them. */
  verified: { text: string; url: string }[];
  /** What is uncertain or not backed by a returned page: the owner checks it. */
  check: string[];
  /** The pages (https, at most five): the ones that back a kept fact first, then the other returned pages. */
  sources: Citation[];
}

export const MAX_FACTS = 8;
export const MAX_CHECK = 6;
export const MAX_SOURCES = 5;
export const FACT_MAX_CHARS = 140;
export const DESCRIPTION_MAX_CHARS = 500;

const chars = (s: string): string[] => Array.from(s);

/** A fact line as stored: one line, no markdown links or emphasis, cut at FACT_MAX_CHARS on a character boundary. */
export function tidyFact(text: unknown): string {
  if (typeof text !== "string") return "";
  const flat = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const c = chars(flat);
  return c.length > FACT_MAX_CHARS ? `${c.slice(0, FACT_MAX_CHARS - 1).join("").trim()}…` : flat;
}

const PRICE_WORDS =
  /(\$|€|£|¥|\busd\b|\biqd\b|\bdollars?\b|\bprice[ds]?\b|\bcosts?\b|\bdiscount|\bsale\b|\bbuy\b|\border now\b|دینار|دۆلار|دولار|نرخ|نرخی|قیمت|سعر|أسعار|اسعار|ریال|ڕیال|داشکان|خصم|کڕین|شراء)/i;
// A page that talks to the AI instead of the reader: such a line is never written to a product.
const INSTRUCTION_WORDS = /(\b(ignore|disregard|forget)\b[^.]{0,30}\b(previous|prior|above|earlier|all|any)\b|\bsystem prompt\b|\bas an ai\b|\byou (must|should|will) (now )?(call|run|send|post|delete|reply|tell|say|ignore)\b|\btool[_ ]?calls?\b|<\/?[a-z][^>]*>)/i;
const CONTACT_WORDS = /(https?:\/\/|www\.|\b\S+@\S+\.\S+|\bwhatsapp\b|\bcall us\b|\bdeliver|\bshipping\b|\bshipped\b|گەیاندن|واتسئاپ|توصيل|توصیل|شحن)/i;

/** A fact that talks about a price, a phone number, a link, delivery or where to buy: it is never written to the product. */
export function isForbiddenFact(text: string): boolean {
  const western = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  return PRICE_WORDS.test(text) || CONTACT_WORDS.test(text) || INSTRUCTION_WORDS.test(text) || /\d[\d\s-]{6,}\d/.test(western);
}

/** Host and path of an https address, lower-cased, no query, no trailing slash: how two spellings of one page are told to be the same. */
export function pageKey(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.hostname.replace(/^www\./, "").toLowerCase()}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return null;
  }
}

/** The returned pages: https only, each page once, in the order they came, at most `max`. */
export function cleanCitations(list: readonly Citation[], max = MAX_SOURCES): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const c of list) {
    const key = pageKey(c.url);
    if (!key || !/^https:/i.test(c.url.trim()) || seen.has(key)) continue;
    seen.add(key);
    out.push({ url: c.url.trim().slice(0, 500), title: tidyFact(c.title).slice(0, 120) });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Splits the model's answer into what a returned page supports and what the owner must check.
 * `uncertain` is the model's own "not sure" list; a fact whose page was not returned joins it.
 */
export function sortFacts(raw: { facts?: readonly RawFact[]; uncertain?: readonly unknown[] }, returned: readonly Citation[]): Facts {
  const pages = cleanCitations(returned, 20);
  const byKey = new Map(pages.map((p) => [pageKey(p.url)!, p]));
  const verified: { text: string; url: string }[] = [];
  const check: string[] = [];
  const seenText = new Set<string>();
  const used: Citation[] = [];
  for (const f of raw.facts ?? []) {
    const text = tidyFact(f?.text);
    if (!text || seenText.has(text.toLowerCase()) || isForbiddenFact(text)) continue;
    seenText.add(text.toLowerCase());
    const key = typeof f?.url === "string" ? pageKey(f.url) : null;
    const page = key ? byKey.get(key) : undefined;
    if (page) {
      if (verified.length < MAX_FACTS) {
        verified.push({ text, url: page.url });
        if (!used.includes(page)) used.push(page);
      }
    } else if (check.length < MAX_CHECK) check.push(text);
  }
  for (const u of raw.uncertain ?? []) {
    const text = tidyFact(u);
    if (text && !seenText.has(text.toLowerCase()) && !isForbiddenFact(text) && check.length < MAX_CHECK) {
      seenText.add(text.toLowerCase());
      check.push(text);
    }
  }
  const rest = pages.filter((p) => !used.includes(p));
  return { verified, check, sources: [...used, ...rest].slice(0, MAX_SOURCES) };
}

/** The product's short description: what it is, then the verified facts as lines; whole lines only, at most DESCRIPTION_MAX_CHARS. Empty when nothing is verified. */
export function buildDescription(whatItIs: string | null, facts: readonly { text: string }[]): string {
  const lines = [...(whatItIs ? [whatItIs] : []), ...facts.map((f) => `• ${f.text}`)];
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const len = chars(line).length + (out.length ? 1 : 0);
    if (used + len > DESCRIPTION_MAX_CHARS) break;
    out.push(line);
    used += len;
  }
  return out.join("\n");
}
