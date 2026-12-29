// The bot collects an order's details from the buyer in DMs: name, phone, city,
// address and, when the product has several, the size/colour. The AI only pulls
// those fields out of what the buyer wrote; everything the bot sends is fixed
// copy plus values from the order and store rows, so it never invents a number.

import type { AiOptions } from "@/lib/ai/for-store";
import { completeJson } from "@/lib/ai/provider";
import { normalizePhone } from "@/lib/merchant/phone";
import { feeFor, type CardStore } from "@/lib/shop/compose";
import { cityLangOf, formatMoney, type Lang } from "@/lib/shop/money";
import { cityIn, cityLabel, isCityCode } from "./cities";
import { shownPhone } from "./phone-shown";

export type Field = "name" | "phone" | "city" | "address" | "variant";
export type Step = "ask" | "confirm" | "done";

export interface CollectOrder {
  customerName: string;
  phone: string | null;
  city: string | null;
  address: string | null;
  productName: string;
  variantLabel: string;
  amountMinor: number;
  currency: string;
  collect: string | null;
}

export interface Details {
  name?: string;
  phone?: string;
  city?: string;
  address?: string;
  variant?: string;
  /** A phone number was written but is not a valid mobile. */
  badPhone?: boolean;
  /** Outside Iraq: what the model says the message means for the order. Left out when it saw nothing of the kind. */
  stance?: Stance;
  /** Outside Iraq: the model could not be asked, so only plain matching and the fixed phrases count. */
  failed?: boolean;
}

/** "yes": agrees to the order as summed up. "keep": says not to cancel it, or only comments on it. */
const STANCES = ["yes", "cancel", "change", "keep", "question"] as const;
export type Stance = (typeof STANCES)[number];

type InStock = { label: string; amountMinor: number; currency: string }[];

interface Copy {
  ask: string;
  fields: Record<Field, string>;
  /** The address line of the summary, where the question's field name carries a hint that does not belong there. */
  addressLabel?: string;
  badPhone: string;
  summary: string;
  total: string;
  /** The product's price on its own, where the delivery fee is in another money and the two make no total (outside Iraq). */
  price: string;
  delivery: string;
  confirm: string;
  done: string;
}

const COPY: Record<Lang, Copy> = {
  ckb: {
    ask: "بۆ تەواوکردنی داواکارییەکەت تکایە ئەمانەمان بۆ بنووسە:",
    fields: { name: "ناوت", phone: "ژمارەی مۆبایل", city: "شار", address: "ناونیشانی وورد", variant: "قیاس/ڕەنگ" },
    badPhone: "ژمارەی مۆبایلەکە دروست نییە، تکایە دووبارە بینووسەوە.",
    summary: "داواکارییەکەت:",
    total: "کۆی گشتی",
    price: "نرخ",
    delivery: "گەیاندن",
    confirm: "ئەگەر هەمووی دروستە بنووسە «بەڵێ».",
    done: "سوپاس! داواکارییەکەت تۆمار کرا و بەم زووانە پەیوەندیت پێوە دەکەین 🌷",
  },
  kmr: {
    ask: "بۆ تمامکرنا داخوازیێ هیڤییە ڤان بۆ مە بنڤیسە:",
    fields: { name: "ناڤێ تە", phone: "ژمارا مۆبایلێ", city: "باژێر", address: "ناڤ و نیشان", variant: "قەبارە/ڕەنگ" },
    badPhone: "ژمارا مۆبایلێ نە دروستە، هیڤییە دووبارە بنڤیسە.",
    summary: "داخوازیا تە:",
    total: "کۆم",
    price: "بها",
    delivery: "گەهاندن",
    confirm: "ئەگەر هەمی دروستن بنڤیسە «بەلێ».",
    done: "سوپاس! داخوازیا تە هاتە تۆمارکرن و دێ زوو پەیوەندیێ ب تە کەین 🌷",
  },
  ar: {
    ask: "لإكمال طلبك يرجى إرسال:",
    fields: { name: "الاسم", phone: "رقم الموبايل", city: "المحافظة", address: "العنوان بالتفصيل", variant: "القياس/اللون" },
    badPhone: "رقم الموبايل غير صحيح، يرجى كتابته مرة أخرى.",
    summary: "طلبك:",
    total: "المجموع",
    price: "السعر",
    delivery: "التوصيل",
    confirm: "إذا كان كل شيء صحيحاً اكتب «نعم».",
    done: "شكراً! تم تسجيل طلبك وسنتواصل معك قريباً 🌷",
  },
  ku_latn: {
    ask: "Bo tewawkirdinî dawakariyeket tikaye emaneman bo binûse:",
    fields: { name: "Nawit", phone: "Jimarey mobayl", city: "Shar", address: "Nawnîshan", variant: "Qiyas/Reng" },
    badPhone: "Jimarey mobayleke durust nîye, tikaye dubare bînûsewe.",
    summary: "Dawakariyeket:",
    total: "Koy gishtî",
    price: "Nirx",
    delivery: "Geyandin",
    confirm: "Eger hemûy durste binûse \"bełê\".",
    done: "Spas! Dawakariyeket tomar kira 🌷",
  },
  en: {
    ask: "To complete your order, please send us:",
    fields: { name: "Your name", phone: "Mobile number", city: "City", address: "Full address", variant: "Size/colour" },
    badPhone: "That mobile number isn't valid, please write it again.",
    summary: "Your order:",
    total: "Total",
    price: "Price",
    delivery: "Delivery",
    confirm: "If everything is right, reply \"yes\".",
    done: "Thank you! Your order is recorded and we'll contact you soon 🌷",
  },
  es: {
    ask: "Para completar tu pedido, envíanos:",
    fields: { name: "Tu nombre", phone: "Celular o WhatsApp", city: "Ciudad", address: "Dirección completa (calle, número, ciudad, código postal)", variant: "Talla/color" },
    addressLabel: "Dirección",
    badPhone: "Ese número no es válido. Escríbelo otra vez, por favor.",
    summary: "Tu pedido:",
    total: "Total",
    price: "Precio",
    delivery: "Envío",
    confirm: "Si todo está bien, responde \"sí\".",
    done: "¡Gracias! Tu pedido quedó registrado y pronto te contactaremos 🌷",
  },
  pt: {
    ask: "Para finalizar seu pedido, envie pra gente:",
    fields: { name: "Seu nome", phone: "Celular ou WhatsApp", city: "Cidade", address: "Endereço completo (rua, número, cidade, CEP)", variant: "Tamanho/cor" },
    addressLabel: "Endereço",
    badPhone: "Esse número não é válido. Pode escrever de novo, por favor?",
    summary: "Seu pedido:",
    total: "Total",
    price: "Preço",
    delivery: "Entrega",
    confirm: "Se estiver tudo certo, responda \"sim\".",
    done: "Obrigado! Seu pedido foi registrado e logo entraremos em contato 🌷",
  },
};

const YES_WORD = "بەڵێ|بەلێ|بلێ|ئا|ئەرێ|ئەری|باشە|دروستە|بەڵی|نعم|اي|ايه|إي|أكيد|تمام|yes|yeah|yep|ok|okay|bele|bełê|ere|👍|✅";
/** Polite words that may follow a yes. Alone they confirm nothing. */
const COURTESY = "زۆر سوپاس|سوپاس|سپاس|دەستت خۆش|دەستخۆش|شكرا|شكراً|شكرًا|شکرا|thank you|thanks|please";
const SEP = "[\\s.!,،🌷🙏❤️]";
/** The whole message: a yes, then only more yes and polite words. "Yes, but …" never matches. */
const YES = new RegExp(`^(?:${YES_WORD})(?:${SEP}+(?:${YES_WORD}|${COURTESY}))*${SEP}*$`, "iu");

// A shop `outside` Iraq also hears the yes of other languages. Never in Iraq: there these are not answers to the summary.
const YES_PHRASES = "de\\s+acuerdo|todo\\s+correcto|pode\\s+confirmar|tudo\\s+certo|isso\\s+mesmo|that['’]s\\s+right|c['’]est\\s+bon|d['’]accord|passt|stimmt|va\\s+bene|tutto\\s+ok|doğru";
const YES_ABROAD = `${YES_WORD}|${YES_PHRASES}|si|sí|sì|claro|vale|correcto|confirmo|confirmar|confermo|sim|isso|certo|oui|ja|evet|tamam`;
/** "it's fine" and "all good" say yes only after a yes: alone they may only be a greeting. */
const AFTER_YES = "(?:está|esta)\\s+(?:bien|correcto)|todo\\s+bien|all\\s+good|correct";
const COURTESY_ABROAD = `${COURTESY}|${AFTER_YES}|gracias|obrigado|obrigada|merci|danke|grazie|por favor|bitte|gerne|lütfen|s['’]il\\s+(?:vous|te)\\s+pla[iî]t`;
const OUTSIDE_YES = new RegExp(`^(?:${YES_ABROAD})(?:${SEP}+(?:${YES_ABROAD}|${COURTESY_ABROAD}))*${SEP}*$`, "iu");
/** "ja ja ja" is a Spanish buyer laughing, not agreeing: an order is money, so a repeated "ja" confirms nothing. */
const LAUGH = /(?<!\p{L})ja(?!\p{L}).*(?<!\p{L})ja(?!\p{L})/isu;

/** The buyer agreed to the summary. */
export function isYes(text: string, outside = false): boolean {
  if (!outside) return YES.test(text.trim());
  // A phone may send "sí" as a letter plus a separate accent, a thumb with a skin tone, and Spanish opens an exclamation with "¡".
  const t = text.normalize("NFC").replace(/\p{Emoji_Modifier}/gu, "").trim().replace(/^¡+\s*/, "");
  return OUTSIDE_YES.test(t) && !LAUGH.test(t);
}

// ---- Yes and cancel outside Iraq ------------------------------------------------------------------------------------
// The model reads what a message means for the order (its "stance"). Fixed lists only take whole messages: word lists for
// "yes" and "cancel" in seven languages never ended ("no quiero cancelar" cancelled an order). An order is money, so the
// model alone neither records nor cancels one: a wrong "yes" recorded "no, gracias" and a wrong "cancel" took "don't cancel".

/** Lower case, without emoji and outer punctuation. "?" stays: "cancelar?" is a question, not a cancel. */
const plainWords = (text: string) =>
  text
    .normalize("NFC")
    .replace(/İ/g, "i")
    .toLowerCase()
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]/gu, "")
    .replace(/’/g, "'")
    .replace(/^[\s¡!.]+|[\s!.,…]+$/g, "");

/** "no" alone after the summary is no cancel: the buyer is asked what to change. */
const BARE_NO = /^(?:no|não|nao|non|nein|nope|hayır|hayir)$/u;
export const isBareNo = (text: string): boolean => BARE_NO.test(plainWords(text));

/** Whole messages that can only mean "cancel the order". Nothing is added here to hear more phrasings: that is the model's job. */
const SURE_CANCELS: readonly (readonly [code: string, phrases: readonly string[]])[] = [
  ["es", ["cancelar", "cancelar pedido", "cancelar el pedido", "cancelar mi pedido", "cancela el pedido", "cancela mi pedido", "cancélalo", "quiero cancelar", "quiero cancelar el pedido", "quiero cancelar mi pedido", "ya no lo quiero"]],
  ["pt", ["cancelar o pedido", "cancelar meu pedido", "cancele meu pedido", "cancela meu pedido", "quero cancelar", "quero cancelar meu pedido", "não quero mais"]],
  ["it", ["annulla l'ordine", "annulla il mio ordine", "annullare l'ordine"]],
  ["fr", ["annuler", "annuler la commande", "annuler ma commande", "annulez ma commande"]],
  ["de", ["stornieren", "storno", "bestellung stornieren", "bitte stornieren", "bitte die bestellung stornieren"]],
  ["tr", ["iptal", "iptal edin", "siparişi iptal et", "siparişimi iptal edin"]],
  ["en", ["cancel", "cancel it", "cancel order", "cancel the order", "cancel my order"]],
];
const POLITE_BEFORE = ["", "please ", "por favor ", "bitte "];
const POLITE_AFTER = ["", " please", " por favor", " bitte", " lütfen"];
const SURE_CANCEL = new Map(
  SURE_CANCELS.flatMap(([code, phrases]) => phrases.flatMap((p) => POLITE_BEFORE.flatMap((b) => POLITE_AFTER.map((a) => [`${b}${p}${a}`, code] as const)))),
);

/** The language of a whole message that is unmistakably a cancel, else null. */
export function sureCancelOf(text: string): string | null {
  return SURE_CANCEL.get(plainWords(text).replace(/[\s,;:.!…]+/g, " ").trim()) ?? null;
}

/** What one buyer message says about the order, as read for a shop outside Iraq. */
export interface Reading {
  text: string;
  /** The whole message is one of the fixed yes phrases (isYes). */
  yes: boolean;
  /** The whole message is an unmistakable cancel (sureCancelOf). */
  cancel: boolean;
  /** undefined: the model was not asked or failed. null: it answered and saw none of the five. */
  stance: Stance | null | undefined;
  /** The model or plain matching found a detail in the message. */
  newDetail: boolean;
}

/**
 * "confirm": record the order. "cancel": as the Cancel button does. "summary": show the summary again, record nothing.
 * "again": the words do not prove what the model heard, or the two disagree: nothing is done, the buyer is asked for the
 * word and the owner is told. "none": neither.
 */
export type Verdict = "confirm" | "cancel" | "summary" | "again" | "none";

const QUESTION = /[?？؟¿]/u;
/** A longer message says more than yes. */
const YES_MAX = 60;

/** The one table that decides. Where the phrases and the model disagree, nothing is confirmed and nothing is cancelled. */
export function verdictOf(r: Reading): Verdict {
  if (r.yes) return !r.stance || r.stance === "yes" ? "confirm" : "again";
  const question = QUESTION.test(r.text);
  if (r.cancel && !question) return r.stance === undefined || r.stance === "cancel" ? "cancel" : "again";
  if (r.stance === "cancel") return question ? "none" : "again";
  if (r.stance !== "yes") return "none";
  return !question && !r.newDetail && !/\p{Nd}/u.test(r.text) && Array.from(r.text).length <= YES_MAX ? "again" : "summary";
}

/** What the order still lacks. The name counts as missing while it is only the platform handle. */
export function missingFields(o: CollectOrder, handle: string | null, inStock: InStock, outside = false): Field[] {
  const out: Field[] = [];
  if (!o.customerName.trim() || (handle && o.customerName === handle)) out.push("name");
  if (!o.phone) out.push("phone");
  // `outside` Iraq there is no list of cities: the town is part of the full address.
  if (!o.city && !outside) out.push("city");
  if (!o.address?.trim()) out.push("address");
  if (inStock.length > 1 && !inStock.some((v) => v.label === o.variantLabel)) out.push("variant");
  return out;
}

const westernDigits = (s: string) => s.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 0xf));

/** A US postcode with its +4 and a date have as many digits as a phone number. */
const NOT_A_PHONE = /^(\d{5}-\d{4}|\d{4}[-.]\d{1,2}[-.]\d{1,2}|\d{1,2}[-.]\d{1,2}[-.]\d{4})$/;
/** A Brazilian postcode (CEP, also written 01.310-100) and tax number (CPF). Taken out first, so a house number next to one is not glued to it. */
const BRAZIL_NUMBERS = /(?<![\d.-])(?:\d{5}-\d{3}|\d{2}\.\d{3}-\d{3}|\d{3}\.\d{3}\.\d{3}-\d{2})(?![\d-])/g;

/** A Portuguese postcode (1000-205). */
const PORTUGAL_NUMBERS = /(?<![\d.-])\d{4}-\d{3}(?![\d-])/g;
/** A house number and the postcode after it ("12 28013"). Only beside words: alone it is a number the buyer sent as their own. */
const HOUSE_AND_POSTCODE = /^\d{1,4}(?: | - )\d{4,5}$/;

/** A sum or an ID number written in thousands (1.265.000, 1.023.456.789, 1 500 000) has as many digits as a phone. Taken out first. */
const THOUSANDS = /(?<![\d.+])(?:\d{1,3}(?:\.\d{3})+(?!\d|\.\d)|\d{1,2}(?: \d{3})* 000(?! ?\d))/g;

// A number beside money, or after a word for a total, a price or an ID, is that and not a phone (es, pt, it, fr, de, en).
const MONEY = "(?:[$€£¥₺₱₩₹₪]|(?<!\\p{L})(?:S/|zł|usd|eur|gbp|chf|sek|nok|dkk|pln|mxn|brl|cop|ars|clp|iqd)(?!\\p{L}))";
/** Codes that are also words, so only in capitals. */
const CAPITAL_CODES = "(?<!\\p{L})(?:CAD|AUD|TRY|PEN)(?!\\p{L})";
const MONEY_WORDS = "(?:pesos?|d[oó]lar(?:es)?|dollars?|euros?|reais|soles|libras?|pounds?|liras?|francs?|bucks)(?!\\p{L})";
const PRICE_WORDS = "total|totale|toplam|gesamt|gesamtpreis|endpreis|summe|insgesamt|preis|kostet|precio|preço|preco|prezzo|prix|price|fiyatı?|valor|monto|importe|cuesta|custa|costa|coûte|costs?";
const ID_WORDS =
  "c[eé]dula|c\\.?c|dni|nit|nie|nif|rut|ruc|curp|rfc|cuit|cuil|documento|identificaci[oó]n|identificação|identidad|identidade|pasaporte|passaporte|passaporto|passeport|passport|cpf|rg|cnpj|codice fiscale|partita iva|" +
  "carta d['’]identit[aà]|carte d['’]identit[eé]|pi[eè]ce d['’]identit[eé]|cni|ausweis(?:nummer)?|personalausweis(?:nummer)?|reisepass|steuernummer|kimlik|id|identification|identity|ssn";
/** What may stand between such a word and its number. A comma or a new line may not. */
const LINK = "(?:[ :#=()\\-]|n[°º]\\.?|(?<!\\p{L})(?:es|é|is|est|è|ist|de|do|da|del|of|number|número|numero|num|no|nro|nr|el|la|numarası|numaram|card|carte)(?!\\p{L})\\.?)*";
// A sign that follows a number ("30€ 612...") belongs to it, and one before a number ("612... $30") to that one.
const LABEL_BEFORE = new RegExp(`(?:(?<!\\d ?)${MONEY}[ :]*|(?<!\\p{L})(?:${PRICE_WORDS}|${ID_WORDS})(?!\\p{L})\\.?${LINK})$`, "iu");
const LABEL_AFTER = new RegExp(`^ ?(?:${MONEY}(?! ?\\d)|${MONEY_WORDS}|(?:(?:en|in|au|de) )?(?:total|totale|insgesamt)(?!\\p{L}| ?[:\\d$€£]))`, "iu");
const CODE_BEFORE = new RegExp(`(?<!\\d ?)${CAPITAL_CODES}[ :]*$`, "u");
const CODE_AFTER = new RegExp(`^ ?${CAPITAL_CODES}(?! ?\\d)`, "u");

/** The first run of 7 to 15 digits written like a phone number (a postcode or a house number is shorter). */
function foreignPhoneIn(text: string): string | undefined {
  const flat = westernDigits(text).replace(BRAZIL_NUMBERS, "|").replace(PORTUGAL_NUMBERS, "|").replace(THOUSANDS, "|");
  for (const m of flat.matchAll(/\+?\(?\d[\d \-.()]{5,22}\d/g)) {
    const r = m[0];
    const n = r.replace(/\D/g, "").length;
    if (n < 7 || n > 15 || NOT_A_PHONE.test(r) || (HOUSE_AND_POSTCODE.test(r) && /\p{L}/u.test(flat))) continue;
    const before = flat.slice(0, m.index);
    const after = flat.slice(m.index + r.length);
    if (LABEL_BEFORE.test(before) || CODE_BEFORE.test(before) || LABEL_AFTER.test(after) || CODE_AFTER.test(after)) continue;
    return r;
  }
  return undefined;
}

/** Lower case without accents, so that "José García" is found in "jose garcia". */
const folded = (s: string) => westernDigits(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Scripts that put no spaces between words. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/** Outside Iraq: the buyer wrote this name or address: every number in it and most of its words are in their message. */
function written(value: string, text: string): boolean {
  if (/^(?:null|none|n\/a)$/i.test(value)) return false;
  const [v, t] = [folded(value), folded(text)];
  const numbers = new Set(t.match(/\d+/g) ?? []);
  if (!(v.match(/\d+/g) ?? []).every((n) => numbers.has(n))) return false;
  const words = new Set(t.match(/\p{L}+/gu) ?? []);
  const theirs = v.match(/\p{L}+/gu) ?? [];
  if (!theirs.length) return /\d/.test(v);
  return theirs.filter((w) => words.has(w) || (NO_SPACES.test(w) && t.includes(w))).length * 2 > theirs.length;
}

/**
 * Outside Iraq: the model's phone is one the buyer wrote, and not what the plain guess would pass over: a postcode, a sum, a
 * date, a number after a word for a price or an ID, or the house number and postcode of the address it read.
 */
function writtenPhone(phone: string, text: string, address: string | undefined): boolean {
  const flat = westernDigits(text);
  const all = westernDigits(phone).replace(/\D/g, "");
  const digits = all.replace(/^00/, "");
  if (!digits || !flat.replace(/\D/g, "").includes(digits)) return false;
  // Where the number stands in the message, however it is spaced.
  const at = (n: string) => [...flat.matchAll(new RegExp(`\\+?\\(?${n.split("").join("[ \\-.()/]*")}`, "g"))];
  let found = at(all);
  if (!found.length) found = at(digits);
  if (!found.length) return true;
  const bars = (m: string) => "|".repeat(m.length);
  const masked = flat.replace(BRAZIL_NUMBERS, bars).replace(PORTUGAL_NUMBERS, bars).replace(THOUSANDS, bars);
  return found.some((m) => {
    const r = m[0];
    const before = flat.slice(0, m.index);
    const after = flat.slice(m.index + r.length);
    if (masked.slice(m.index, m.index + r.length) !== r || NOT_A_PHONE.test(r)) return false;
    if (HOUSE_AND_POSTCODE.test(r) && address && westernDigits(address).includes(r)) return false;
    return !(LABEL_BEFORE.test(before) || CODE_BEFORE.test(before) || LABEL_AFTER.test(after) || CODE_AFTER.test(after));
  });
}

/**
 * Validates the AI's extraction and adds what plain matching finds, so a dead AI still gets phone and city. Outside Iraq a phone is
 * guessed by plain matching only when the AI did not answer: what it did not call a phone is a house number, a sum or an ID.
 * There, too, nothing the AI read is kept unless the buyer wrote it: an invented phone or address is never put on an order.
 */
export function parseDetails(ai: unknown, text: string, inStock: InStock, outside = false): Details {
  const a = (ai && typeof ai === "object" ? ai : {}) as Record<string, unknown>;
  const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? Array.from(v.trim()).slice(0, max).join("") : undefined);
  const d: Details = {};
  const name = s(a.name, 60);
  if (name && (!outside || written(name, text))) d.name = name;
  const address = s(a.address, 200);
  if (address && (!outside || written(address, text))) d.address = address;

  const read = s(a.phone, 30);
  const given = read && (!outside || writtenPhone(read, text, address)) ? read : undefined;
  const rawPhone = given ?? (!outside ? text.match(/[+0٠۰]?[\d٠-٩۰-۹][\d٠-٩۰-۹\s-]{8,16}/)?.[0] : ai && typeof ai === "object" ? undefined : foreignPhoneIn(text));
  if (rawPhone) {
    // Outside Iraq a local number is kept as the buyer wrote it, never given 964.
    const p = normalizePhone(rawPhone, { outside, buyer: true });
    if (p.ok) d.phone = p.digits;
    else d.badPhone = true;
  }

  const aiCity = s(a.city, 40);
  const city = outside ? null : aiCity && isCityCode(aiCity) ? aiCity : cityIn(aiCity ?? "") ?? cityIn(text);
  if (city) d.city = city;

  const aiVariant = s(a.variant, 40)?.toLowerCase();
  const wordOf = (label: string) => new RegExp(`(^|\\s)${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`, "i");
  // Outside Iraq the size the model read comes first: "L, not M" names both, and the first in the list is the old one.
  // When it named a size that is not in stock, another size in the message is not taken in its place.
  const named = outside ? inStock.find((v) => v.label && v.label.toLowerCase() === aiVariant) : undefined;
  const variant = named ?? inStock.find((v) => v.label && (v.label.toLowerCase() === aiVariant || (wordOf(v.label).test(text) && (!outside || !aiVariant || wordOf(v.label).test(aiVariant)))));
  if (variant) d.variant = variant.label;
  if (outside && (STANCES as readonly unknown[]).includes(a.stance)) d.stance = a.stance as Stance;
  return d;
}

const EXTRACT_SYSTEM = `A buyer is giving a small shop in Iraqi Kurdistan the details for an order, in Sorani, Badini, Arabic or English.
Return JSON only: {"name": string|null, "phone": string|null, "city": string|null, "address": string|null, "variant": string|null}.
- name: the person's own name, only when they state it. Never a product or a city.
- phone: the mobile number exactly as written.
- city: the Iraqi governorate as one of: erbil, sulaymaniyah, duhok, halabja, kirkuk, baghdad, basra, nineveh, anbar, babil, karbala, najaf, diyala, wasit, maysan, dhiqar, muthanna, qadisiyah, salahaddin. A town or district → its governorate.
- address: the street, district, landmark — whatever locates the house, without the governorate name.
- variant: the size or colour they chose, matching one of the options given.
Use null for anything they did not write. Never guess.`;

const EXTRACT_SYSTEM_OUTSIDE = `A buyer is giving a small shop the details for an order, in any language.
Return JSON only: {"name": string|null, "phone": string|null, "address": string|null, "variant": string|null, "stance": "yes"|"cancel"|"change"|"keep"|"question"|null}.
- name: the person's own name, only when they state it, in their own letters. Never a product or a town.
- phone: the phone number exactly as written. Never add a country code. A house number, a postcode, a price or an ID number is not a phone number.
- address: the whole delivery address as written: street, building, town or city, region, postcode and country. Copy the buyer's own words: never translate, complete or correct them.
- variant: the size or colour they chose, matching one of the options given.
- stance: what the message says about the order itself. "yes": they agree to the order as the shop summed it up and want it placed. "cancel": they give the whole order up. "change": they want something different in it, for example another size or address. "keep": they say not to cancel it, or only comment on it or thank. "question": they ask something. null: none of these, for example only details.
Answer "yes" only when the shop has just shown the summary and they agree to all of it as it is. When you are not sure of "yes" or "cancel", do not use it.
Use null, not the word "null", for anything they did not write. Never guess.`;

export function hasDetails(d: Details): boolean {
  return !!(d.name || d.phone || d.city || d.address || d.variant || d.badPhone);
}

/** What the model reading a buyer's answer (outside Iraq) is told about the shop's side: what it last asked for. */
export function shopAsked(collect: string | null | undefined, missing: Field[]): string {
  // The real model took "no, I'll leave it, thanks" for keeping the order.
  if (collect === "confirm") return `The shop just showed the buyer the summary of their order and asked: ${COPY.en.confirm} A polite way of not taking it after all ("no, I'll leave it, thanks") is "cancel", not "keep".`;
  // With nothing missing, "ask" is what follows a bare "no" to the summary.
  if (collect === "ask") return missing.length ? `The shop asked the buyer: ${questionText(missing, "en").split("\n• ").join("; ")}` : "The shop asked the buyer what to change in their order.";
  return "The buyer asked to order in a comment and the shop answered them in a private message. No summary of the order was shown yet.";
}

/**
 * The fields in one buyer message. Never throws: a failed AI call falls back to plain matching. `asked` (outside Iraq): shopAsked,
 * so that the model knows what a "yes" or a "no" would answer.
 */
export async function extractDetails(text: string, inStock: InStock, aiOpts?: AiOptions, outside = false, asked?: string): Promise<Details> {
  const t = text.trim().slice(0, 600);
  if (!t) return {};
  const options = inStock.map((v) => v.label).filter(Boolean);
  const user = `${options.length ? `Options: ${options.join(", ")}\n` : ""}${asked ? `${asked}\n` : ""}"""${t}"""`;
  let ai: unknown = null;
  try {
    ai = (await completeJson({ system: outside ? EXTRACT_SYSTEM_OUTSIDE : EXTRACT_SYSTEM, user, strength: "fast", tier: "haiku", meter: aiOpts?.meter, essential: true, maxTokens: 300, budgetMs: 20_000 })).data;
  } catch {
    // plain matching below
  }
  const d = parseDetails(ai, t, inStock, outside);
  return outside && !(ai && typeof ai === "object") ? { ...d, failed: true } : d;
}

/** The order with the new details on it. A variant choice also takes that variant's price. */
export function applyDetails<T extends CollectOrder>(o: T, d: Details, inStock: InStock): T {
  const v = d.variant ? inStock.find((x) => x.label === d.variant) : undefined;
  return {
    ...o,
    customerName: d.name ?? o.customerName,
    phone: d.phone ?? o.phone,
    city: d.city ?? o.city,
    address: d.address ?? o.address,
    ...(v ? { variantLabel: v.label, amountMinor: v.amountMinor, currency: v.currency } : {}),
  };
}

export function questionText(missing: Field[], lang: Lang, badPhone = false): string {
  const c = COPY[lang];
  return [badPhone ? c.badPhone : null, c.ask, ...missing.map((f) => `• ${c.fields[f]}`)].filter(Boolean).join("\n");
}

export function summaryText(o: CollectOrder, store: CardStore, lang: Lang, outside = false): string {
  const c = COPY[lang];
  const fee = feeFor(store, o.city);
  const money = (m: number) => formatMoney(m, o.currency, lang);
  const sameCurrency = o.currency === store.deliveryCurrency;
  // Outside Iraq a fee in another money makes no total: the price is called the price, and stands above the fee.
  const apart = outside && !!fee && !sameCurrency;
  return [
    c.summary,
    [o.productName, o.variantLabel].filter(Boolean).join(" — ") || null,
    `${c.fields.name}: ${o.customerName}`,
    `${c.fields.phone}: ${shownPhone(o.phone ?? "")}`,
    outside ? null : `${c.fields.city}: ${cityLabel(o.city, cityLangOf(lang))}`,
    `${c.addressLabel ?? c.fields.address}: ${o.address}`,
    apart && o.amountMinor > 0 ? `${c.price}: ${money(o.amountMinor)}` : null,
    fee != null ? `${c.delivery}: ${formatMoney(fee, store.deliveryCurrency, lang)}` : null,
    apart ? null : o.amountMinor > 0 && fee != null && sameCurrency ? `${c.total}: ${money(o.amountMinor + fee)}` : o.amountMinor > 0 ? `${c.total}: ${money(o.amountMinor)}` : null,
    "",
    c.confirm,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

const FOLLOWUP: Record<Lang, (product: string) => string> = {
  ckb: (p) => `سڵاو 🌷 هێشتا حەزت لە ${p} هەیە؟ ئەگەر بتەوێت داوای بکەیت، تەنها بنووسە «دەمەوێت».`,
  kmr: (p) => `سلاڤ 🌷 هێشتا تە ${p} دڤێت؟ ئەگەر تە بڤێت داخواز بکەی، تنێ بنڤیسە «دڤێت».`,
  ar: (p) => `مرحباً 🌷 هل ما زلت مهتماً بـ ${p}؟ إذا أردت الطلب اكتب فقط «أريد».`,
  ku_latn: (p) => `Silaw 🌷 Hêshta hezit le ${p} heye? Eger bitewêt dawa bikeyt, tenha binûse "demewêt".`,
  en: (p) => `Hi 🌷 Still interested in ${p}? If you'd like to order, just reply "I want it".`,
  es: (p) => `Hola 🌷 ¿Todavía te interesa ${p}? Si quieres pedirlo, solo responde "lo quiero".`,
  pt: (p) => `Oi 🌷 Você ainda tem interesse em ${p}? Se quiser pedir, é só responder "eu quero".`,
};

/** The one nudge to a buyer who asked about a product and went quiet. */
export function followupText(product: string, lang: Lang): string {
  return FOLLOWUP[lang](product);
}

const QUOTED_FEE = "Delivery fee told to the buyer:";

/**
 * The owner's note on an order outside Iraq. A fee in another money than the price is not on the order (it holds one money), so
 * the note keeps what the buyer was told, or the parcel is sent without it. Our own line is replaced; the owner's words stay.
 */
export function quotedFeeNote(note: string | null | undefined, fee: number | null, feeCurrency: string, orderCurrency: string): string | null {
  const kept = (note ?? "").split("\n").filter((l) => !l.startsWith(QUOTED_FEE));
  if (fee && feeCurrency !== orderCurrency) kept.push(`${QUOTED_FEE} ${formatMoney(fee, feeCurrency, "en")} (another currency than the price, so it is not in the order's total).`);
  return kept.join("\n").trim() || null;
}

/** The chosen size sold out before the order was recorded (outside Iraq only): what is left. */
const SIZE_GONE: Record<Lang, (gone: string, left: string) => string> = {
  ckb: (g, l) => `${g} نەماوە. ئەوەی ماوە: ${l}. کامەیان دەتەوێت؟ بۆمان بنووسە.`,
  kmr: (g, l) => `${g} نەمایە. یێ مایی: ${l}. کیژ تە دڤێت؟ بۆ مە بنڤیسە.`,
  ar: (g, l) => `${g} نفد. المتوفر: ${l}. أيها تريد؟ اكتبه لنا.`,
  ku_latn: (g, l) => `${g} nemawe. Ewey mawe: ${l}. Kameyan detewêt? Boman binûse.`,
  en: (g, l) => `${g} is sold out. Still available: ${l}. Which one would you like? Please write it.`,
  es: (g, l) => `${g} se agotó. Todavía hay: ${l}. ¿Cuál quieres? Escríbelo, por favor.`,
  pt: (g, l) => `${g} esgotou. Ainda temos: ${l}. Qual você quer? Escreva, por favor.`,
};

/** The one line that asks for the yes. */
export const confirmText = (lang: Lang): string => COPY[lang].confirm;

/**
 * Outside Iraq, when only the model heard a cancel: nothing is cancelled, and these words do (SURE_CANCELS hears them). Never
 * "cancel" alone: that is a WhatsApp and Telegram stop word too, and the shop could then not write to the buyer.
 */
const HOW_TO_CANCEL: Record<Lang, string> = {
  ckb: "بۆ هەڵوەشاندنەوەی داواکارییەکە بنووسە \"cancel order\".",
  kmr: "بۆ هەلوەشاندنا داخوازیێ بنڤیسە \"cancel order\".",
  ar: "لإلغاء الطلب اكتب \"cancel order\".",
  ku_latn: "Bo helweshandinewey dawakariyeke binûse \"cancel order\".",
  en: "To cancel the order, reply \"cancel order\".",
  es: "Para cancelar el pedido, responde \"cancelar\".",
  pt: "Para cancelar o pedido, responda \"cancelar\".",
};
export const cancelHowText = (lang: Lang): string => HOW_TO_CANCEL[lang];

/** After a bare "no" to the summary (outside Iraq only). */
const CHANGE: Record<Lang, string> = {
  ckb: "باشە، چی بگۆڕین؟ بۆمان بنووسە.",
  kmr: "باشە، چ بگوهۆڕین؟ بۆ مە بنڤیسە.",
  ar: "حسناً، ما الذي تريد تغييره؟",
  ku_latn: "Bashe, chî bigorîn? Boman binûse.",
  en: "No problem. What should we change?",
  es: "Está bien. ¿Qué quieres cambiar?",
  pt: "Tudo bem. O que você quer mudar?",
};
export const changeText = (lang: Lang): string => CHANGE[lang];

export function doneText(lang: Lang): string {
  return COPY[lang].done;
}

/**
 * One step of the conversation: the order after this message, the next state, and
 * what to send. New details always come first, so "yes, but the address is …" updates
 * the order and shows the summary again instead of confirming the old one.
 * Outside Iraq `yes` is what the pipeline decided (verdictOf), and `gone` are the product's sizes that are sold out.
 */
export function nextStep(
  o: CollectOrder,
  d: Details,
  text: string,
  ctx: { handle: string | null; inStock: InStock; store: CardStore; lang: Lang; outside?: boolean; yes?: boolean; gone?: string[] },
): { order: CollectOrder; step: Step; reply: string; soldOut?: boolean } {
  const changed = hasDetails(d);
  // A new order was priced at the first variant in stock; with several, the buyer has to pick one.
  const start = o.collect == null && ctx.inStock.length > 1 && !d.variant ? { ...o, variantLabel: "", amountMinor: 0 } : o;
  const order = applyDetails(start, d, ctx.inStock);
  const missing = missingFields(order, ctx.handle, ctx.inStock, ctx.outside);
  // The chosen size sold out while the order was waiting: it is never recorded. The order keeps its name until another is picked.
  const label = order.variantLabel;
  if (ctx.outside && o.collect !== "done" && label && ctx.gone?.includes(label) && !ctx.inStock.some((v) => v.label === label)) {
    const rest = missing.filter((f) => f !== "variant");
    const left = ctx.inStock.map((v) => v.label).filter(Boolean).join(", ");
    const reply = [SIZE_GONE[ctx.lang](label, left), rest.length ? questionText(rest, ctx.lang, d.badPhone) : null].filter(Boolean).join("\n");
    return { order: { ...order, collect: "ask" }, step: "ask", reply, soldOut: true };
  }
  if (missing.length) return { order: { ...order, collect: "ask" }, step: "ask", reply: questionText(missing, ctx.lang, d.badPhone) };
  // "done" here: a second message, handled at the same time, confirmed it first. A repeated yes must not reopen it.
  if (!changed && (o.collect === "done" || (o.collect === "confirm" && (ctx.yes ?? isYes(text, ctx.outside))))) return { order: { ...order, collect: "done" }, step: "done", reply: doneText(ctx.lang) };
  return { order: { ...order, collect: "confirm" }, step: "confirm", reply: summaryText(order, ctx.store, ctx.lang, ctx.outside) };
}
