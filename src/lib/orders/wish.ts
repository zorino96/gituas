// "My photo on the front, the name on the back": what a buyer wants made is no name, phone or address, so no field of the order
// held it and it stayed in the chat. Here their own words go on the order's note, where the shop reads them.

import { db } from "@/lib/db";
import type { Lang } from "@/lib/shop/money";
import { isYes } from "./collect";

const MARK = "💬 ";
/** The note's own limit (app/orders/actions.ts). */
const NOTE_MAX = 500;
const WISH_MAX = 160;
const WISHES = 5;

/** To be written or printed on the thing. "I'll write to you later" is not. */
const WRITE = String.raw`(?<!\p{L})(?:ب|ل[ەێ]? ?)?بنوو?س(?!ن?م|ە بۆ)|نوو?سین|چاپ|(?<!\p{L})[أا]?كتب(?:وا|ي|ولي|لي)?(?!\p{L})|(?<!\p{L})(?:ال)?كتاب[ةه]|مكتوب|(?<!\p{L})[أا]?طبع|طباع|\b(?:bn[uû]s|print|engrav|write (?!you|u\b|to\b|back|me\b|later|soon)|written|grab(?:ar|ado|en)|impri[mr]|escrito)`;
/** Words about how it is to look: a picture, a name, a text, a colour, a side. Whole words: "شلون" (how) holds "لون" (colour), and "ڕەنگە" is "maybe". */
const MAKE = new RegExp(WRITE, "iu");
const LOOK = new RegExp(
  WRITE + String.raw`|وێنە|[ڕر]ەسم|ناوی(?!ش)|لۆگۆ|لوگو|[ڕر]ەنگ(?!ە(?!ک))|پێشەوە|پشتەوە|دیزاین|نەخش|(?<!\p{L})[وب]?(?:ال)?(?:ص[وو]ر[ةه]|صورتي|رسم[ةه]|رسمتي|اسم|لون|شعار|تصميم)(?!\p{L}*م?\s*(?:ال)?توصيل)|\b(?:wena|rasm|naw[iî]|rang[iî]|di[zs]a[yi]n|design|logo|photo|picture|image|colou?r|on the (?:front|back)|foto|imagen|imagem|color|dise[nñ]o|desenho)\b`,
  "iu",
);
/** Giving the order up, and paying for it, are no wishes about it. */
const NOT_A_WISH = /نامەوێ|ناوێت|هە?[ڵل]ی? ?ب?وە?ش|پەشیمان|الغ|إلغ|ألغ|ما ?[اأ]ريد|وەس[ڵل]|پارە|حەواڵە|وصل|تحويل|دفع|حوالة|namawe|cancel|receipt|paid|payment|transfer|fast ?pay|zain ?cash|\bfib\b|pag(?:o|u|amento)\b/iu;

/** The line kept for this message, or null when it says nothing about the order. `picture`: the words came with a picture, which stays in the chat.
 * `any`: the order names no product, so whatever they ask for is kept; else only words on how it is to look. `first`: the message that
 * opened the order, where most words are about ordering: only a plain "write" or "print" counts. */
export function wishOf(text: string, picture: boolean, more: { outside?: boolean; any?: boolean; first?: boolean } = {}): string | null {
  // Square brackets are for our own marks on a note ("[needs review]"): a buyer cannot write one.
  const own = text.replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim();
  const words = own.split(" ").filter((w) => /\p{L}/u.test(w)).length;
  if (words < 2 || /[?؟¿]/.test(own) || isYes(own, !!more.outside) || NOT_A_WISH.test(own)) return null;
  if (!picture && !more.any && !(more.first ? MAKE : LOOK).test(own)) return null;
  return `${MARK}${picture ? "🖼 " : ""}${Array.from(own).slice(0, WISH_MAX).join("")}`;
}

/** True when the line is on the order. Never throws: the reply to the buyer matters more. */
export async function keepWish(orderId: string, line: string | null): Promise<boolean> {
  if (!line) return false;
  try {
    // Two tries: the write is refused when someone edited the note between the read and the write.
    for (let attempt = 0; attempt < 2; attempt++) {
      const order = await db.order.findUnique({ where: { id: orderId }, select: { note: true } });
      if (!order) return false;
      const lines = (order.note ?? "").split("\n");
      if (lines.includes(line)) return true;
      const note = order.note ? `${order.note}\n${line}` : line;
      // What the owner wrote is never cut to make room.
      if (lines.filter((l) => l.startsWith(MARK)).length >= WISHES || Array.from(note).length > NOTE_MAX) return false;
      if ((await db.order.updateMany({ where: { id: orderId, note: order.note }, data: { note } })).count) return true;
    }
  } catch (e) {
    console.error("[shop] keeping the buyer's wish failed:", e instanceof Error ? e.message : "unknown error");
  }
  return false;
}

/** Said before the next question, so the buyer does not have to say it again. */
export const NOTED: Record<Lang, string> = {
  ckb: "ئەمەمان لەسەر داواکارییەکەت نووسی ✅",
  kmr: "مە ئەڤە ل سەر داخوازیا تە نڤیسی ✅",
  ar: "سجّلنا هذا على طلبك ✅",
  ku_latn: "Emaman lesar dawakaryekat nusi ✅",
  en: "Noted on your order ✅",
  es: "Anotado en tu pedido ✅",
  pt: "Anotado no seu pedido ✅",
};
