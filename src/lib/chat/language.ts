// The language a chat is really held in. The app's language (the cookie) is the screen's; an owner whose app is English may still write to the chat
// in Sorani, and then the notices that come back about his work (a video that could not be made, what a video request used) must be in the words
// he writes in, not in the screen's. Read from the script of his own latest messages; the app's language is the fallback.

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";

/** Letters only Sorani uses: none of them is Arabic or Persian. */
const SORANI_ONLY = /[ەێۆڕڵڤ]/gu;
/** The Persian/Kurdish forms of kaf and yeh (Arabic writes ك and ي). */
const KURDISH_FORMS = /[کی]/gu;
const ARABIC_FORMS = /[كي]/gu;

/** The fewest letters a message needs before its script says anything. */
const MIN_LETTERS = 8;
/** How many Sorani-only letters settle the language of a text, whatever else is in it. */
const SORANI_PROOF = 4;

/**
 * The language a text is written in: Sorani (its own letters, or the Kurdish forms of kaf and yeh), Arabic (Arabic script without them) or English
 * (mostly Latin letters). null when there are too few letters to tell ("ok", a number, an emoji).
 */
export function languageOfText(text: string | null | undefined): Lang | null {
  if (typeof text !== "string") return null;
  const letters = text.match(/\p{L}/gu) ?? [];
  const arabic = letters.filter((l) => /\p{Script=Arabic}/u.test(l)).length;
  const latin = letters.filter((l) => /\p{Script=Latin}/u.test(l)).length;
  if (arabic + latin < MIN_LETTERS) return null;
  const sorani = (text.match(SORANI_ONLY) ?? []).length;
  // Letters only Sorani has are proof of the owner's own words even inside a long Latin paste (German or English reports pasted with a short Sorani ask).
  if (sorani >= SORANI_PROOF) return "ckb";
  if (latin > arabic) return "en";
  if (sorani > 0) return "ckb";
  return (text.match(KURDISH_FORMS) ?? []).length > (text.match(ARABIC_FORMS) ?? []).length ? "ckb" : "ar";
}

/**
 * The language of one message for the model's own answer: as languageOfText, but a short one counts too when it has a letter only Sorani
 * uses (a greeting, a one-word ask). null = not clear.
 */
export function answerLanguageOf(text: string | null | undefined): Lang | null {
  const l = languageOfText(text);
  if (l || typeof text !== "string") return l;
  return (text.match(SORANI_ONLY) ?? []).length > 0 ? "ckb" : null;
}

/** The language of the first of these texts (newest first) that says one, else `fallback`. */
export function languageOfMessages(newestFirst: readonly string[], fallback: Lang): Lang {
  for (const text of newestFirst) {
    const l = languageOfText(text);
    if (l) return l;
  }
  return fallback;
}

/** How many of the owner's latest messages are read for the language. */
const LOOKBACK = 3;

/**
 * The language of this chat: the script of the owner's latest messages in the thread, else the app's language. Never throws (a thread that cannot
 * be read keeps the app's language).
 */
export async function chatLangOf(ctx: { threadId: string; lang: Lang }): Promise<Lang> {
  try {
    const rows = await db.chatMessage.findMany({ where: { threadId: ctx.threadId, role: "user" }, orderBy: { seq: "desc" }, take: LOOKBACK, select: { seq: true, role: true, content: true } });
    // (newest first, whatever order the rows came in)
    const own = rows.filter((r) => r.role === "user").sort((a, b) => b.seq - a.seq).slice(0, LOOKBACK).map((r) => r.content);
    return languageOfMessages(own, ctx.lang);
  } catch {
    return ctx.lang;
  }
}
