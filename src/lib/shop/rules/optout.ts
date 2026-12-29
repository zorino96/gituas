// Does this message tell the shop to stop writing to the person? Pure: a short list of phrases in Sorani, Arabic, Kurdish in Latin
// letters (Badini and Sorani), English, Spanish and Portuguese, matched on the folded text (fold.ts), so a keyboard's spelling differences are erased on
// both sides exactly as they are for the owner's keywords.
//
// Why it exists: a buyer who writes "stop messaging me about the price" matches a rule on "price", and a rule that answers it with a
// canned text answers a person who just asked not to be answered. A message like this never gets a rule's reply (the engine gives the
// reason opt_out). It is a safeguard that errs on the quiet side: a false hit only means one canned reply is not sent.
//
// Phrases are whole tokens in a row, never a loose substring: "bus stop" and "non-stop" do not match "stop messaging" or "stop".
// A bare word that is common in ordinary sentences ("stop", "enough", the Sorani/Arabic "just/only") counts only when it is the
// WHOLE message.
//
// This file holds Arabic-script text as ordinary characters (no invisible or bidi characters); the folding does the rest.

import type { Classification } from "../policy";
import { fold, tokens } from "./fold";

/** Phrases that mean "stop writing to me" wherever they stand in the message. Written as people type them. */
const ANYWHERE: readonly string[] = [
  // English ("don't" folds to "dont")
  "stop messaging", "stop texting", "stop sending", "stop contacting", "stop writing", "stop replying", "stop spamming", "stop it", "please stop",
  "unsubscribe", "opt out", "optout", "remove me", "leave me alone", "no more messages", "no more texts",
  "dont message me", "dont text me", "dont contact me", "dont write me", "dont write to me", "dont send me",
  "do not message", "do not text", "do not contact", "do not send me",
  // Sorani (Arabic letters): "enough", "don't send / don't write to me", "leave me alone", "I don't want messages"
  "بەس بکە", "بەس بکەن", "مەنێرە بۆم", "مەنێرن بۆم", "پەیام مەنێرە", "نامە مەنێرە", "پەیامم بۆ مەنێرە", "نامەم بۆ مەنێرە", "ئیتر مەنێرە",
  "مەنووسە بۆم", "مەنووسن بۆم", "ئیتر مەنووسە", "وازم لێ بێنە", "وازم لێبێنە", "وازم لێ بهێنە", "دەست هەڵگرە", "دەست لێ هەڵگرە",
  "نامەوێت پەیام", "نامەوێ پەیام", "نامەوێت نامە", "نامەوێ نامە",
  // Arabic: "don't send / write / call me", "stop the messages", "unsubscribe", "leave me alone", "I don't want messages"
  "لا ترسل لي", "لا ترسلي", "لا ترسلوا لي", "لا تراسلني", "لا تراسلوني", "لا تكلمني", "لا تتصل بي", "لا تتواصل معي",
  "توقف عن", "توقفوا عن", "اوقف الرسائل", "ايقاف الرسائل", "الغاء الاشتراك", "احذفني", "ازل رقمي", "احذف رقمي",
  "اتركني", "دعني وشأني", "دعني بحالي", "كفى رسائل", "كفى ارسال", "لا اريد رسائل", "ما اريد رسائل", "لا اريد استقبال",
  // Kurdish in Latin letters, Sorani and Badini: "stop it", "don't send / write to me", "leave me alone", "I don't want messages"
  "bes bke", "bes ke", "bes bike", "bes bka", "bas bke", "bas ke", "peyam menere", "pyam menere", "nama menere", "menere bom", "menusa bom",
  "wazm le bene", "wazm lebene", "dest helgre", "dest ji min berde", "dev ji min berde", "mesaj neshine", "peyam neshine", "nenivise", "nenvise",
  "naxwazim mesaj", "naxwazim peyam", "ez naxwazim mesaj", "ez naxwazim peyam",
];

/** Messages that are a stop request only when they are the whole message (the word is too common to count inside a sentence). */
const ALONE: readonly string[] = [
  "stop", "stop please", "enough", "unsubscribe",
  "بەس", "بەسە", "بوەستە", "ڕاگرە", "وەستان", "ڕاگرتن",
  "توقف", "كفى", "ايقاف", "إيقاف", "إلغاء", "الغاء",
  "bes", "bas", "bese", "bes e", "bas e",
];

/**
 * Phrases of the languages of shops outside Iraq count only as a whole message that says it in full. No single word does: "pare" and
 * "para" are Kurdish for money, "cancelar" cancels an order, and "baja" and "sair" are ordinary words. Other words for it are heard
 * by the label (classify.ts "stop"); this list is for where no label is asked.
 */
const IN_FULL: readonly string[] = [
  "no me escribas más", "no me escriba más", "no me escriban más", "no me mandes más mensajes", "no me manden más mensajes",
  "no me envíes más mensajes", "no me envíen más mensajes", "deja de escribirme", "deja de enviarme mensajes",
  "darme de baja", "quiero darme de baja", "cancelar suscripción", "cancelar la suscripción",
  "não me mande mais mensagens", "não me mande mais mensagem", "não me mande mensagem", "não me envie mais mensagens",
  "não me escreva mais", "pare de me mandar mensagens", "descadastrar", "quero me descadastrar", "cancelar inscrição",
  "ya no me manden mensajes", "ya no me mandes mensajes", "ya no me envíen mensajes", "ya no me escriban", "ya no me escribas",
  "no me manden mensajes", "no me mandes mensajes", "dejad de escribirme", "dejen de escribirme",
  "não quero mais receber mensagens", "não quero receber mais mensagens",
  "arrêtez de m'envoyer des messages", "arrête de m'envoyer des messages", "ne m'envoyez plus de messages", "ne m'écrivez plus",
  "keine Nachrichten mehr schicken", "schreiben Sie mir nicht mehr", "schreib mir nicht mehr",
  "non scrivetemi più", "non scrivermi più", "non mandatemi più messaggi",
  "bana mesaj atmayın", "bana mesaj atmayın artık", "artık bana mesaj atmayın", "bana bir daha mesaj atmayın",
  "don't message me", "don't message me again", "do not message me again", "don't text me again", "stop messaging me", "stop texting me",
];
const PLEASE = ["por favor", "porfa", "please", "pls", "bitte", "lütfen", "per favore", "svp"];
const FULL: ReadonlySet<string> = new Set(IN_FULL.flatMap((p) => [p, ...PLEASE.flatMap((w) => [`${p} ${w}`, `${w} ${p}`])]).map(fold));

/** The whole message is one of those requests to stop, accents and punctuation aside. */
export const isFullStopMessage = (text: string): boolean => FULL.has(fold(text));

const PHRASES: readonly string[][] = [...new Set(ANYWHERE.map(fold))].filter(Boolean).map(tokens);
const WHOLE: ReadonlySet<string> = new Set(ALONE.map(fold).filter(Boolean));

/** ConversationMessage.intent of a message that asked the shop to stop writing (outside Iraq): the later send refusals read it. */
export const STOP_MARK = "stop";

/** Types of message that are about an order or a product. */
const ABOUT_SHOPPING: ReadonlySet<Classification["type"]> = new Set(["ORDER", "QUESTION", "NEGOTIATION"]);

/**
 * The mark to store with a message, or null. `said`: the fixed list heard it. The label alone marks only a message that is about no
 * order or product: otherwise it gets no automatic reply and the owner looks, but later sends are not refused.
 */
export const stopMark = (said: boolean, c: Classification | null): string | null =>
  said || (c?.stop && c.intent === "none" && !ABOUT_SHOPPING.has(c.type)) ? STOP_MARK : null;

/** A text already folded and split into tokens (the engine folds once and reuses it). */
export interface FoldedText {
  folded: string;
  tokens: string[];
}

function hasRun(haystack: readonly string[], needle: readonly string[]): boolean {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length && ok; j++) ok = haystack[i + j] === needle[j];
    if (ok) return true;
  }
  return false;
}

/** True when the message tells the shop to stop writing to the person. */
export function isStopRequest(text: string | FoldedText, outside = false): boolean {
  const folded = typeof text === "string" ? fold(text) : text.folded;
  if (!folded) return false;
  // Spanish and Portuguese only for a shop outside Iraq: a shop in Iraq hears what it heard before.
  if (WHOLE.has(folded) || (outside && FULL.has(folded))) return true;
  const toks = typeof text === "string" ? tokens(folded) : text.tokens;
  return PHRASES.some((p) => hasRun(toks, p));
}
