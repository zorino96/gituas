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
  /** Outside Iraq: the number was found by plain matching although the model answered and gave none. */
  phoneGuessed?: boolean;
}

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

// ---- A refusal in words (outside Iraq) ------------------------------------------------------------------------------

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

/** Words that may stand before a refusal ("no, ya no lo quiero") and after it ("ya no quiero, gracias"). */
const BEFORE_NO = "(?:(?:no|não|nao|non|nein|nope|hayır|hayir|sorry|perdón|perdon|desculpa|scusa|désolé|pardon|lo siento|al final|mejor|por favor|please|bitte) )*";
const AFTER_NO = "(?: (?:(?:muchas )?gracias|por favor|porfa|thanks|thank you|please|obrigad[oa]|merci|s'il (?:vous|te) plaît|danke|bitte|grazie|per favore|teşekkürler|teşekkür ederim|lütfen|sorry))*";

/** The whole message refuses or cancels, by the language of its words. */
const REFUSALS: readonly (readonly [code: string, re: RegExp])[] = (
  [
    ["es", "(?:ya )?no (?:(?:lo|la|los|las) )?(?:quiero|voy a querer)(?: ya| más| mas| nada| el pedido| mi pedido)?|ya no"],
    ["es", "(?:(?:quiero|quisiera|deseo) )?(?:canc[eé]l(?:a|e|en|ar)|an[uú]l(?:a|e|en|ar))(?:lo|la)?(?: (?:el|mi|este|ese|la|todo))?(?: pedido| compra| orden)?"],
    ["pt", "(?:já )?(?:não|nao) (?:(?:o|a) )?(?:quero|vou querer)(?: mais)?(?: o pedido| isso| esse pedido)?|desisti|desisto"],
    ["pt", "(?:(?:quero|gostaria de|pode) )?cancel(?:a|e|ar)(?: (?:o|a))?(?: (?:meu|minha))?(?: pedido| compra)?"],
    ["it", "(?:(?:voglio|vorrei) )?(?:annull(?:a|are|ate|alo)|cancella(?:re)?)(?: (?:l'ordine|il mio ordine|l'ordinazione|ordine|tutto))?|non (?:(?:lo|la|li|le) )?voglio(?: più| piu)?"],
    // "j'en veux plus" is left out: it can also ask for more.
    ["fr", "(?:je (?:veux|voudrais|souhaite) )?annul(?:er|ez|e)(?: (?:la|ma))?(?: commande)?|je (?:ne (?:(?:le|la|les) )?veux (?:plus|pas)|n'en veux (?:plus|pas)|(?:(?:le|la|les) )?veux pas)|j'en veux pas"],
    ["de", "(?:stornieren|storniere|storno|abbrechen)(?: sie)?|(?:die |meine )?bestellung (?:bitte )?(?:stornieren|abbrechen)|ich (?:möchte|will) (?:(?:es|das|sie|ihn|die bestellung|meine bestellung) )?(?:(?:doch )?nicht(?: mehr)?|stornieren)|doch nicht"],
    ["tr", "(?:sipariş(?:i|imi) )?iptal(?: (?:et|edin|edelim|ediyorum|etmek istiyorum))?|(?:artık )?istemiyorum(?: artık)?|vazgeçtim"],
    ["en", "(?:(?:i (?:want|need|would like) to|i'd like to) )?cancel(?: (?:it|that|this|my order|the order|order))?|i (?:don't|dont|do not) want (?:it|this|that|them|the order|my order)(?: anymore| any more| any longer)?|(?:i )?no longer want (?:it|this|that|them|the order)"],
    ["es", "no (?:muchas )?gracias"],
    ["en", "no (?:thanks|thank you)"],
    ["pt", "(?:não|nao) obrigad[oa]"],
    ["fr", "non merci"],
    ["de", "nein danke"],
    ["it", "no grazie"],
    ["tr", "(?:hayır|hayir) (?:teşekkürler|teşekkür ederim)"],
  ] as const
).map(([code, core]) => [code, new RegExp(`^${BEFORE_NO}(?:${core})${AFTER_NO}$`, "u")] as const);

/** "no cancela", "não cancela": do not cancel. With a comma after the "no" it is a refusal. */
const DO_NOT_CANCEL = /^(?:no|não|nao|non|nein)\s+(?:(?:lo|la)\s+)?(?:canc|anu|annu|storn)/u;

/** The language of a whole message that refuses or cancels the order, else null. A sentence that also changes something never matches. */
export function refusalOf(text: string): string | null {
  const t = plainWords(text);
  if (DO_NOT_CANCEL.test(t)) return null;
  const words = t.replace(/[\s,;:.!…]+/g, " ").trim();
  return REFUSALS.find(([, re]) => re.test(words))?.[0] ?? null;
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
  const flat = westernDigits(text).replace(BRAZIL_NUMBERS, "|").replace(THOUSANDS, "|");
  for (const m of flat.matchAll(/\+?\(?\d[\d \-.()]{5,22}\d/g)) {
    const r = m[0];
    const n = r.replace(/\D/g, "").length;
    if (n < 7 || n > 15 || NOT_A_PHONE.test(r)) continue;
    const before = flat.slice(0, m.index);
    const after = flat.slice(m.index + r.length);
    if (LABEL_BEFORE.test(before) || CODE_BEFORE.test(before) || LABEL_AFTER.test(after) || CODE_AFTER.test(after)) continue;
    return r;
  }
  return undefined;
}

/** Validates the AI's extraction and adds what plain matching finds, so a dead AI still gets phone and city. */
export function parseDetails(ai: unknown, text: string, inStock: InStock, outside = false): Details {
  const a = (ai && typeof ai === "object" ? ai : {}) as Record<string, unknown>;
  const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? Array.from(v.trim()).slice(0, max).join("") : undefined);
  const d: Details = {};
  const name = s(a.name, 60);
  if (name) d.name = name;
  const address = s(a.address, 200);
  if (address) d.address = address;

  const given = s(a.phone, 30);
  const rawPhone = given ?? (outside ? foreignPhoneIn(text) : text.match(/[+0٠۰]?[\d٠-٩۰-۹][\d٠-٩۰-۹\s-]{8,16}/)?.[0]);
  if (rawPhone) {
    if (outside && !given && ai && typeof ai === "object") d.phoneGuessed = true;
    // Outside Iraq a local number is kept as the buyer wrote it, never given 964.
    const p = normalizePhone(rawPhone, { outside, buyer: true });
    if (p.ok) d.phone = p.digits;
    else d.badPhone = true;
  }

  const aiCity = s(a.city, 40);
  const city = outside ? null : aiCity && isCityCode(aiCity) ? aiCity : cityIn(aiCity ?? "") ?? cityIn(text);
  if (city) d.city = city;

  const aiVariant = s(a.variant, 40)?.toLowerCase();
  const variant = inStock.find((v) => v.label && (v.label.toLowerCase() === aiVariant || new RegExp(`(^|\\s)${v.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`, "i").test(text)));
  if (variant) d.variant = variant.label;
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
Return JSON only: {"name": string|null, "phone": string|null, "address": string|null, "variant": string|null}.
- name: the person's own name, only when they state it. Never a product or a town.
- phone: the phone number exactly as written. Never add a country code.
- address: the whole delivery address as written: street, building, town or city, region, postcode and country.
- variant: the size or colour they chose, matching one of the options given.
Use null for anything they did not write. Never guess.`;

export function hasDetails(d: Details): boolean {
  return !!(d.name || d.phone || d.city || d.address || d.variant || d.badPhone);
}

/** A guessed number never replaces the phone the order already has. */
export function keepPhone(d: Details, o: { phone: string | null }): Details {
  return d.phoneGuessed && o.phone ? { ...d, phone: undefined, badPhone: undefined, phoneGuessed: undefined } : d;
}

/** The fields in one buyer message. Never throws: a failed AI call falls back to plain matching. */
export async function extractDetails(text: string, inStock: InStock, aiOpts?: AiOptions, outside = false): Promise<Details> {
  const t = text.trim().slice(0, 600);
  if (!t) return {};
  const options = inStock.map((v) => v.label).filter(Boolean);
  const user = `${options.length ? `Options: ${options.join(", ")}\n` : ""}"""${t}"""`;
  let ai: unknown = null;
  try {
    ai = (await completeJson({ system: outside ? EXTRACT_SYSTEM_OUTSIDE : EXTRACT_SYSTEM, user, strength: "fast", tier: "haiku", meter: aiOpts?.meter, essential: true, maxTokens: 300, budgetMs: 20_000 })).data;
  } catch {
    // plain matching below
  }
  return parseDetails(ai, t, inStock, outside);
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

/** The one line that asks for the yes. */
export const confirmText = (lang: Lang): string => COPY[lang].confirm;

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
 */
export function nextStep(
  o: CollectOrder,
  read: Details,
  text: string,
  ctx: { handle: string | null; inStock: InStock; store: CardStore; lang: Lang; outside?: boolean },
): { order: CollectOrder; step: Step; reply: string } {
  const d = keepPhone(read, o);
  const changed = hasDetails(d);
  // A new order was priced at the first variant in stock; with several, the buyer has to pick one.
  const start = o.collect == null && ctx.inStock.length > 1 && !d.variant ? { ...o, variantLabel: "", amountMinor: 0 } : o;
  const order = applyDetails(start, d, ctx.inStock);
  const missing = missingFields(order, ctx.handle, ctx.inStock, ctx.outside);
  if (missing.length) return { order: { ...order, collect: "ask" }, step: "ask", reply: questionText(missing, ctx.lang, d.badPhone) };
  // "done" here: a second message, handled at the same time, confirmed it first. A repeated yes must not reopen it.
  if (!changed && (o.collect === "done" || (o.collect === "confirm" && isYes(text, ctx.outside)))) return { order: { ...order, collect: "done" }, step: "done", reply: doneText(ctx.lang) };
  return { order: { ...order, collect: "confirm" }, step: "confirm", reply: summaryText(order, ctx.store, ctx.lang, ctx.outside) };
}
