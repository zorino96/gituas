// What the owner's notice says when something failed for a person: one Sorani sentence per kind, and the one door the sources go through.
// A key is made of our own technical words only: never an id, a value, a person's words or a platform's message.
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import { classifyFailure } from "@/lib/publishers/failure";

import { reportFault } from "./fault";

export const FAULT_SENTENCES = {
  publish: "پۆستێک بڵاو نەبووەوە.",
  scheduled: "پۆستێکی کاتبۆدانراو لە کاتی خۆیدا بڵاو نەبووەوە.",
  outbox: "وەڵامێکی ئۆتۆماتیکی نەنێردرا.",
  rule: "یاسایەکی خۆکار کارەکەی تەواو نەکرد.",
  comments: "بەشێک لە وەڵامی کۆمێنتەکان نەنێردرا.",
  chat: "کارێک کە لە چاتەوە داواکرا سەرنەکەوت.",
  mcp: "کارێک کە بەرنامەی AI داوای کرد سەرنەکەوت.",
  video: "ڤیدیۆیەکی ڕیکلام تەواو نەبوو.",
  picture: "وێنەیەکی ڕیکلام تەواو نەبوو.",
  whatsapp: "نامەیەکی واتساپ نەگەیشت.",
  connection: "بەستنەوەی هەژمارێک کۆتایی هات و پێویستی بە نوێکردنەوەیە.",
  payment: "کێشەیەک لە پشکنینی پارەدانێکدا ڕوویدا.",
  email: "ئیمەیڵێک نەنێردرا.",
  cron: "کارێکی خۆکاری پشتەوە سەرنەکەوت.",
  notice: "ئاگادارییەکی داواکاری بۆ کڕیار نەنێردرا.",
} as const;

export type FaultKind = keyof typeof FAULT_SENTENCES;

/** Tells the owner's notice about one failure. Returns at once and never throws: the person's own answer does not depend on it. */
export function noteFault(kind: FaultKind, detail: string, tenantId?: string | null, n?: number): void {
  try {
    const key = `${kind} ${detail}`.replace(/[^A-Za-z0-9_ ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
    reportFault({ key, text: FAULT_SENTENCES[kind], ...(tenantId ? { tenantId } : {}), ...(n && n > 1 ? { n } : {}) });
  } catch {
    // the notice must never change what happens to the person
  }
}

const PLACES: Record<string, string> = { FB: "facebook", IG: "instagram", TT: "tiktok", YT: "youtube", TG: "telegram", META_FACEBOOK: "facebook", META_INSTAGRAM: "instagram", WHATSAPP: "whatsapp", TELEGRAM: "telegram" };
/** A platform as one plain word of a key. */
export const placeWord = (platform: string): string => PLACES[platform] ?? "other";

/** The words of a failed publish's key: the platform and the class of the failure, never the platform's own message. */
export const publishDetail = (target: string, error: string | null | undefined): string => `${placeWord(target)} ${classifyFailure(error)}`;

/** Chat and MCP tools whose failures the publish core has already told: they are not told a second time. */
export const TOLD_BY_PUBLISH: ReadonlySet<string> = new Set(["post_now", "post_instagram", "post_telegram", "post_youtube"]);

const WORDS = [ckb, ar, en];

/** A refusal that is the platform's ordinary rule, not a fault: the 24-hour messaging window. */
export function ordinaryRefusal(text: string): boolean {
  return WORDS.some((t) => text.includes(t.errors.window24h));
}

/** An ordinary daily limit of a platform (not Gituas's own app quota, which is our fault). */
const DAILY_LIMIT = /"error_subcode":2207042|"code":341\b|reached Facebook's limit|\[tiktok:(?:userCap|spamTooMany)\b/;

/** A publish that did not happen for the person's own choice or an ordinary limit: told to them at once, nothing to repair. */
export function ordinaryPublishRefusal(error: string | null | undefined): boolean {
  const text = (error ?? "").trim();
  if (DAILY_LIMIT.test(text)) return true;
  // The workspace's own day of YouTube uploads: the number inside the sentence varies.
  const bare = (s: string) => s.replace(/\d+/g, "");
  return WORDS.some((t) => {
    const p = t.actions.publish;
    return text === t.publish.blockPickAccount || text === p.ttNoSettings || text.startsWith(p.ttIncomplete("|").split("|")[0]) || bare(text) === bare(p.ytDayLimit(1));
  });
}
