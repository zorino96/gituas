import type { AiOptions } from "@/lib/ai/for-store";
import { completeJson } from "@/lib/ai/provider";
import { classifyByRules } from "./classify-rules";
import { IRAQ_LANGS, LANGS, type Lang } from "./money";
import { COMMENT_TYPES, INTENTS, type Classification, type CommentType, type Intent } from "./policy";

export const CLASSIFY_SYSTEM = `You label comments and direct messages that buyers send to small shops in Iraqi Kurdistan on Facebook and Instagram.
Return JSON only: {"type": "...", "intent": "...", "language": "...", "confidence": 0.0-1.0}. Never write anything else.

type:
- QUESTION: asks about the product — price, size, colour, delivery, where the shop is, whether it is available. e.g. "چەندە؟", "بە چەندە", "قیاسی L هەیە؟", "بكم", "شكد السعر", "گەیاندنتان هەیە بۆ دهۆک؟", "price?"
- ORDER: wants to buy or asks how to order. e.g. "دەمەوێت", "یەکێکم بۆ بنێرە", "اريد واحد", "ez dixwazim"
- PRAISE: praise, thanks, emoji only, or tagging a friend with no question. e.g. "زۆر جوانە", "😍😍", "@aram"
- NEGOTIATION: asks for a discount or haggles. e.g. "هەرزانتری نییە؟", "خصم؟"
- COMPLAINT: a problem with an order or the shop, or doubts that the product is genuine.
- ABUSE: insults or harassment.
- SPAM: ads, links, other sellers, scams.
- OTHER: anything else.

intent — for QUESTION and ORDER only, otherwise "none": price | delivery | size_colour | address | hours | availability | none

language: ckb = Central Kurdish (Sorani) in Arabic script; kmr = Badini (Northern Kurdish) in Arabic script; ar = Arabic; ku_latn = Kurdish in Latin letters; en = English. Emoji only: "ckb".

confidence: how sure you are about "type".`;

/**
 * The same labels for a shop outside Iraq, whose buyers write in any language. A text of its own, so that the one above stays as it is.
 */
export const CLASSIFY_SYSTEM_OUTSIDE = `You label comments and direct messages that buyers send to small shops on social media and chat apps. Buyers write in any language.
Return JSON only: {"type": "...", "intent": "...", "language": "...", "confidence": 0.0-1.0, "stop": true or false}. Never write anything else.

type:
- QUESTION: asks about the product — price, size, colour, delivery, where the shop is, whether it is available. e.g. "price?", "¿precio?", "quanto custa?", "do you ship to Berlin?"
- ORDER: wants to buy or asks how to order. e.g. "I want one", "lo quiero" (es), "eu quero" (pt), "lo voglio" (it), "je le prends" (fr)
- PRAISE: praise, thanks, emoji only, or tagging a friend with no question. e.g. "so nice", "😍😍", "@anna"
- NEGOTIATION: asks for a discount or haggles. e.g. "any discount?", "¿me haces un descuento?"
- COMPLAINT: a problem with an order or the shop, or doubts that the product is genuine.
- ABUSE: insults or harassment.
- SPAM: ads, links, other sellers, scams.
- OTHER: anything else.

intent — for QUESTION and ORDER only, otherwise "none": price | delivery | size_colour | address | hours | availability | none

language: the language of the buyer's message itself, not of the product name. ckb = Central Kurdish (Sorani) in Arabic script; kmr = Badini (Northern Kurdish) in Arabic script; ar = Arabic; ku_latn = Kurdish in Latin letters; en = English; es = Spanish; pt = Portuguese; any other language = its ISO 639-1 two-letter code, e.g. fr, de, it, tr. Tell close languages apart by their own words: "lo voglio" is Italian; "lo quiero" and "me la quedo" are Spanish; "eu quero" is Portuguese. Use ku_latn only when the message really is Kurdish: a short word that another language also has does not make it Kurdish. Emoji only: "en".

confidence: how sure you are about "type".

stop: true only when the writer clearly asks the shop to stop sending them messages at all, in any language, e.g. "please don't message me again", "dejad de escribirme", "bitte keine Nachrichten mehr". false for everything else: asking to wait ("stop, wait"), refusing or changing one item, colour or size ("don't send the red one", "no me mandes la talla M"), cancelling an order, or saying when to write ("don't text me before 9").`;

/**
 * Null when the answer does not fit. A shop `outside` Iraq also accepts Spanish and Portuguese, and any other language: that one reads
 * English fixed texts and keeps its own code in `tongue`, so that what the AI writes is in it.
 */
export function parseClassification(d: unknown, outside = false): Classification | null {
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  const intent = o.intent ?? "none";
  const confidence = typeof o.confidence === "number" ? o.confidence : NaN;
  if (!COMMENT_TYPES.includes(o.type as CommentType)) return null;
  if (!INTENTS.includes(intent as Intent)) return null;
  const known = (outside ? LANGS : IRAQ_LANGS).includes(o.language as Lang);
  const tongue = !known && outside && typeof o.language === "string" && /^[a-z]{2}$/.test(o.language) ? o.language : undefined;
  if (!known && !tongue) return null;
  if (!Number.isFinite(confidence)) return null;
  const language = tongue ? "en" : (o.language as Lang);
  const stop = outside && o.stop === true;
  return { type: o.type as CommentType, intent: intent as Intent, language, ...(tongue ? { tongue } : {}), confidence: Math.min(1, Math.max(0, confidence)), ...(stop ? { stop } : {}) };
}

/** Labels only — the model never writes text for the buyer here. Null on empty input or any failure. */
export async function classifyText(
  text: string,
  ctx: { channel: "comment" | "dm"; productName?: string; ai?: AiOptions; outside?: boolean },
): Promise<Classification | null> {
  const t = text.trim().slice(0, 600);
  if (!t) return null;
  // An emoji-only reaction and a plain price question need no model; the same rules answer when the AI is away.
  const quick = classifyByRules(t, ctx.outside);
  if (quick) return quick;
  const about = ctx.productName ? ` on a post about: ${ctx.productName.slice(0, 80)}` : "";
  const user = `${ctx.channel === "dm" ? "Direct message" : "Comment"}${about}\n"""${t}"""`;
  try {
    // A label is always Haiku, on every plan: it is a short, high-volume job and Opus adds nothing to it.
    const system = ctx.outside ? CLASSIFY_SYSTEM_OUTSIDE : CLASSIFY_SYSTEM;
    const read = (d: unknown) => parseClassification(d, ctx.outside);
    return (await completeJson({ system, user, strength: "fast", tier: "haiku", meter: ctx.ai?.meter, essential: true, maxTokens: 160 }, read)).data;
  } catch {
    return null;
  }
}
