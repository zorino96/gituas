// A story told FROM THE OWNER'S OWN TEXT. When the owner pastes the facts (news reports, a long brief), that text is the source of truth of
// the story: it is not forced onto a Wikipedia article, no article is looked up, and the writer may use only what the text says. Pure helpers: the
// writer (write.ts), the preparation (prepare.ts), the create action and the screens read the same rule.
//
// What counts as pasted facts: a story idea of at least OWNER_TEXT_MIN_CHARS characters and OWNER_TEXT_MIN_WORDS words (a wish or a topic is a
// line or two; reports are paragraphs). Anything shorter goes the usual way (a named case is read from Wikipedia, else Gituas chooses one).

import { cutAtParagraph, EXTRACT_MAX, isRecentCase, splitSuggestedCase, type ResolvedSubject } from "./subject";

/** The least a pasted text has: characters and words. */
export const OWNER_TEXT_MIN_CHARS = 500;
export const OWNER_TEXT_MIN_WORDS = 70;
/** The most of a pasted text a story keeps (the writer reads at most EXTRACT_MAX of it). */
export const OWNER_TEXT_MAX = 6000;
/** The longest name the card shows for such a story. */
const NAME_MAX = 80;

const chars = (s: string): string[] => Array.from(s);

/**
 * The owner's pasted text, tidied (one space between words, blank lines kept as single line breaks), when the idea is long enough to be facts and
 * not a wish; otherwise null. The reviewer's "Suggested case" line is not part of the owner's words.
 */
export function ownerFactsOf(topic: string | null | undefined): string | null {
  if (typeof topic !== "string") return null;
  const text = splitSuggestedCase(topic)
    .text.replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  if (chars(text).length < OWNER_TEXT_MIN_CHARS) return null;
  if ((text.match(/\S+/g) ?? []).length < OWNER_TEXT_MIN_WORDS) return null;
  return chars(text).slice(0, OWNER_TEXT_MAX).join("");
}

/** The share of the letters of a text that are Latin (0 to 1; 0 when it has no letters). */
export function latinShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return 0;
  return letters.filter((l) => /\p{Script=Latin}/u.test(l)).length / letters.length;
}

/**
 * Whether the names in a story can be checked against the owner's text. The check compares Latin names; a text in Arabic letters (Sorani or
 * Arabic reports) has none to compare with, so only its numbers are checked.
 */
export const namesCheckable = (text: string): boolean => latinShare(text) >= 0.5;

/** The card's name for a story told from the owner's text: its first line, cut short. */
export function ownerTextName(text: string): string {
  const first = (text.split("\n").find((l) => l.trim()) ?? "").replace(/\s+/g, " ").trim();
  const cut = chars(first).slice(0, NAME_MAX).join("").trim().replace(/[,;:\-–—]+$/, "");
  return cut || "Owner text";
}

/**
 * The subject of a story told from the owner's text: the text IS the source (no article, no link), and the story is flagged ownText so the card, the
 * caption and the writer say so. A case that reads as recent (people in it may be alive) is flagged recent: the writer accuses no one by name and the
 * story waits as a draft for the owner, like any recent case.
 */
export function ownerSubject(text: string): ResolvedSubject {
  const extract = cutAtParagraph(text, EXTRACT_MAX);
  const name = ownerTextName(extract);
  return {
    name,
    wiki: "",
    url: "",
    chosen: false,
    source: { title: name, url: "", extract, images: [] },
    ownText: true,
    ...(isRecentCase(extract) ? { recent: true as const } : {}),
  };
}
