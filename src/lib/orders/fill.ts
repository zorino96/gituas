// An order opened before a product was known gets no step-by-step questions, so the address and phone the buyer writes next
// would be lost. Here they go into that order's empty fields. Nothing is sent, and a field with a value is never changed.

import type { AiOptions } from "@/lib/ai/for-store";
import { db } from "@/lib/db";
import { normalizePhone } from "@/lib/merchant/phone";
import type { CommentType, Intent } from "@/lib/shop/policy";
import { extractDetails, parseDetails } from "./collect";
import { keepWish, wishOf } from "./wish";

const DAY = 86_400_000;
/** A phone number however it is spaced, taken out of the buyer's words to leave the address. */
const NUMBER_RUN = /\+?[\d٠-٩۰-۹][\d٠-٩۰-۹ \-.()]{5,}[\d٠-٩۰-۹]/g;
/** In Iraq a number counts only when it is written as a mobile: "75000 - 70000" is a price and "70 75 80 85 90" are sizes. */
const MOBILE = /(?<!\d)(?:(?:\+|00)?964[ -]?0?|0)?7[3-9]\d[ -]?\d{3}[ -]?\d{2}[ -]?\d{2}(?!\d)/;
const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
/** Nothing in these is taken for the buyer's address, and a number in them may well be the shop's own. */
const NOT_THEIRS: readonly CommentType[] = ["QUESTION", "NEGOTIATION", "COMPLAINT", "PRAISE"];

interface Said {
  storeId: string;
  buyerKey: string;
  /** What the buyer typed. */
  text: string;
  type: CommentType | null;
  intent: Intent | null;
  outside: boolean;
  /** WhatsApp: the buyer's id is their own number. */
  whatsapp: boolean;
  /** The words came with a picture. */
  picture?: boolean;
  /** The shop's AI options when the assistant answers for this shop, else null: only plain matching reads the message. */
  ai: AiOptions | null;
}

/** Never throws: the reply to the buyer matters more than the bookkeeping. */
export async function fillBareOrder(s: Said): Promise<void> {
  try {
    if (s.type === "SPAM" || s.type === "ABUSE") return;
    const plain = parseDetails(null, s.text, [], s.outside);
    const mobile = s.outside ? null : (MOBILE.exec(latin(s.text))?.[0] ?? null);
    const typed = mobile ? normalizePhone(mobile) : null;
    const written = s.outside ? plain.phone : typed?.ok ? typed.digits : undefined;
    const asked = /[?؟¿]/.test(s.text) || (!!s.type && NOT_THEIRS.includes(s.type));
    // A shared place or contact is written as a mark ("[location ...]"), which is no address in words.
    const marker = s.text.trimStart().startsWith("[");
    const own = s.text.replace(NUMBER_RUN, " ").replace(/\s+/g, " ").replace(/^[\s,،:;.-]+|[\s,،:;.-]+$/g, "");
    const words = own.split(" ").filter((w) => /\p{L}/u.test(w)).length;
    // An address often comes alone, and its label says nothing ("OTHER"): a model can tell it from small talk.
    const says = !asked && (s.type === "ORDER" || s.intent === "address" || (!s.outside && !!plain.city) || (!!s.ai && !marker && words > 1));
    if ((!written || s.type === "COMPLAINT") && !says) return;
    const order = await db.order.findFirst({
      where: { storeId: s.storeId, buyerKey: s.buyerKey, status: "NEW", productId: null, collect: null, createdAt: { gt: new Date(Date.now() - DAY) } },
      orderBy: { createdAt: "desc" },
      select: { id: true, phone: true, city: true, address: true },
    });
    if (!order) return;

    // The model is asked only where there may be an address to read: a bare number or "I want it" costs nothing.
    const askModel = !!s.ai && !asked && !order.address && !marker && (words > 1 || (words === 1 && s.intent === "address"));
    const read = askModel ? await extractDetails(s.text, [], s.ai!, s.outside) : null;
    const d = read ?? plain;

    const sender = s.whatsapp ? normalizePhone(`+${s.buyerKey}`) : null;
    const senderPhone = sender?.ok ? sender.digits : null;
    const phone = written ?? senderPhone ?? undefined;
    // With no model, only words known to be a place: "my number is 0750 ..." is none.
    const plainAddress = !marker && !asked && words > 1 && (s.intent === "address" || (!!written && !!plain.city));
    const address = read ? read.address : plainAddress ? Array.from(own).slice(0, 200).join("") : undefined;

    for (const [field, value] of Object.entries({ phone, city: s.outside ? undefined : d.city, address }) as ["phone" | "city" | "address", string | undefined][]) {
      // The WhatsApp number stood in for a number nobody had written: the one the buyer writes for the courier takes its place.
      const stoodIn = field === "phone" && !!written && !asked && !!senderPhone && order.phone === senderPhone && value !== senderPhone;
      if (!value || (order[field] && !stoodIn)) continue;
      // Quick messages are handled at the same time: the field is written only while it is still empty.
      await db.order.updateMany({ where: { id: order.id, collect: null, OR: [{ [field]: null }, { [field]: "" }, ...(stoodIn ? [{ phone: senderPhone }] : [])] }, data: { [field]: value } });
    }
    // The order names no product, so what they asked for is in their own words only.
    if (s.type === "ORDER" && !asked && ((!address && !written) || s.picture)) await keepWish(order.id, wishOf(s.text, !!s.picture, { outside: s.outside, any: true }));
  } catch (e) {
    console.error("[shop] filling the order failed:", e instanceof Error ? e.message : "unknown error");
  }
}
