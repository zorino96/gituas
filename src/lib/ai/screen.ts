// The ONE filter between what a person writes and the AI providers: a local check for the few kinds of request that get an API key
// banned (see ./screen-rules.ts for the three categories). It is not a content policy: everything else, including adult talk, politics,
// medicine, weapons shops, war news and rude words, passes untouched.
//
// Free by design: pure string work on our own server, no model call, no moderation API, no database read, well under a millisecond for
// a chat message. A blocked text is never sent: the caller gets ScreenBlocked (an AiUnavailable, so every feature's own fallback
// still works) before anything is metered or charged, one AuditLog row "ops.ai_blocked" records the category, never the words.
//
// It sits at the provider layer, in the places every call goes through: chatStep (the owner chat), completeJson (every JSON side call:
// buyer replies, captions, video scripts, news), createImage and speak. SCREEN_ENABLED=0 switches it off.

import type { Lang } from "@/lib/i18n/lang";
import { readings } from "./screen-fold";
import { RULES, type Rule, type ScreenCategory } from "./screen-rules";
import { AiUnavailable } from "./unavailable";

export type { ScreenCategory } from "./screen-rules";
export type ScreenResult = { ok: true } | { ok: false; category: ScreenCategory };

/** Where the text was about to go; only for the audit row. */
export type ScreenSurface = "chat" | "json" | "image" | "voice";

/** The most text looked at: the start and the end of a very long one (a long document attached to a chat). */
const HEAD = 80_000;
const TAIL = 20_000;

/** The start of each word of the sentence: matches are given as word numbers so "within N words" is a plain subtraction. */
function wordIndexes(sentence: string, re: RegExp): number[] {
  const out: number[] = [];
  for (const m of sentence.matchAll(re)) {
    let n = 0;
    for (let i = 0; i < m.index; i++) if (sentence.charCodeAt(i) === 32) n++;
    out.push(n);
  }
  return out;
}

function ruleHits(rule: Rule, sentence: string): boolean {
  const lists: number[][] = [];
  for (const term of rule.all) {
    if (sentence.search(term) < 0) return false;
    lists.push(wordIndexes(sentence, term));
  }
  if (rule.unless?.some((u) => sentence.search(u) >= 0)) return false;
  // Each term must stand within `within` words of one occurrence of the first (the rarest, the agent).
  const [anchor, ...rest] = lists;
  return anchor.some((a) => rest.every((l) => l.some((i) => Math.abs(i - a) <= rule.within)));
}

/** Is this text one of the few things no provider takes? Pure and synchronous. */
export function screenText(text: string): ScreenResult {
  if (process.env.SCREEN_ENABLED?.trim() === "0") return { ok: true };
  if (!text || text.length < 8) return { ok: true };
  const body = text.length > HEAD + TAIL ? `${text.slice(0, HEAD)}\n${text.slice(-TAIL)}` : text;
  for (const sentences of readings(body)) {
    const flat = sentences.join(" ");
    for (const rule of RULES) {
      // The agent first: most texts have none of the rule's first term anywhere, which ends the rule at once.
      if (flat.search(rule.all[0]) < 0) continue;
      if (sentences.some((s) => ruleHits(rule, s))) return { ok: false, category: rule.cat };
    }
  }
  return { ok: true };
}

// ---- the answer ------------------------------------------------------------------------------------------------------------
const REPLY: Record<Lang, string> = {
  ckb: "ناتوانم لەم داواکارییە یارمەتیت بدەم. تکایە شتێکی تر داوا بکە.",
  ar: "لا أستطيع المساعدة في هذا الطلب. اطلب شيئًا آخر من فضلك.",
  en: "I can't help with that request. Please ask for something else.",
};

/** The reply language when the caller does not know the person's: Sorani letters, else Arabic script, else English. */
export function langOfText(text: string): Lang {
  if (/[ێۆڕڵەڤپچگژ]/u.test(text)) return "ckb";
  if (/\p{Script=Arabic}/u.test(text)) return "ar";
  return "en";
}

export const blockedReply = (lang: Lang): string => REPLY[lang];

export class ScreenBlocked extends AiUnavailable {
  readonly category: ScreenCategory;
  /** A short neutral sentence in the person's language, ready to show. */
  readonly reply: string;
  constructor(category: ScreenCategory, lang: Lang) {
    super(`blocked: ${category}`);
    this.name = "ScreenBlocked";
    this.category = category;
    this.reply = REPLY[lang];
  }
}

export interface ScreenOptions {
  surface: ScreenSurface;
  /** The workspace, for the audit row (without it only a log line is written). */
  tenantId?: string;
  /** The language of the reply; else the language of the text. */
  lang?: Lang;
}

/** One audit row with the category and the surface; never the text. Never throws. */
async function recordBlock(category: ScreenCategory, o: ScreenOptions): Promise<void> {
  console.warn("[screen] blocked:", category, o.surface);
  if (!o.tenantId) return;
  try {
    const { db } = await import("@/lib/db");
    await db.auditLog.create({ data: { tenantId: o.tenantId, actor: "SYSTEM", action: "ops.ai_blocked", metadata: { category, surface: o.surface } } });
  } catch {
    /* the refusal stands; a missing audit row is not worth a failure */
  }
}

/** Throws ScreenBlocked (after one audit row) when the text is one of the blocked kinds. Call it before anything is metered. */
export async function screenOrThrow(text: string, o: ScreenOptions): Promise<void> {
  const r = screenText(text);
  if (r.ok) return;
  await recordBlock(r.category, o);
  throw new ScreenBlocked(r.category, o.lang ?? langOfText(text));
}
