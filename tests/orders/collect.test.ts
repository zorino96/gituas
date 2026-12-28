import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));

const { followupText, isBareNo, isYes, missingFields, nextStep, parseDetails, refusalOf, summaryText } = await import("@/lib/orders/collect");

it("the nudge names the product and carries no number", () => {
  for (const l of ["ckb", "kmr", "ar", "ku_latn", "en"] as const) {
    const t = followupText("عەبا", l);
    expect(t).toContain("عەبا");
    expect(t).not.toMatch(/\d/);
  }
});

const inStock = [
  { label: "M", amountMinor: 25_000, currency: "IQD" },
  { label: "L", amountMinor: 27_000, currency: "IQD" },
];
const store = { deliveryFeeMinor: 5_000, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: { erbil: 3_000 } };
const fresh = { customerName: "ari.shop", phone: null, city: null, address: null, productName: "عەبا", variantLabel: "M", amountMinor: 25_000, currency: "IQD", collect: null };
const ctx = { handle: "ari.shop", inStock, store, lang: "en" as const };

describe("parseDetails", () => {
  it("keeps valid AI fields and normalises the phone", () => {
    const d = parseDetails({ name: "Aram", phone: "0750 123 4567", city: "erbil", address: "Ankawa, near the church", variant: "l" }, "", inStock);
    expect(d).toEqual({ name: "Aram", phone: "9647501234567", city: "erbil", address: "Ankawa, near the church", variant: "L" });
  });
  it("finds phone, city and size without the AI", () => {
    expect(parseDetails(null, "٠٧٥٠١٢٣٤٥٦٧ هەولێر قیاس L", inStock)).toEqual({ phone: "9647501234567", city: "erbil", variant: "L" });
  });
  it("flags a phone that is not a mobile, and ignores an unknown city code", () => {
    expect(parseDetails({ phone: "12345", city: "paris" }, "", inStock)).toEqual({ badPhone: true });
  });
});

describe("nextStep", () => {
  it("asks for everything a new order lacks, including the size when there are several", () => {
    const r = nextStep(fresh, {}, "I want it", ctx);
    expect(r.step).toBe("ask");
    expect(missingFields(r.order, "ari.shop", inStock)).toEqual(["name", "phone", "city", "address", "variant"]);
    expect(r.order.amountMinor).toBe(0);
    expect(r.reply).toContain("• Mobile number");
  });
  it("shows the summary with the city's fee once all is given, then confirms on yes", () => {
    const d = { name: "Aram", phone: "9647501234567", city: "erbil", address: "Ankawa", variant: "L" };
    const r = nextStep({ ...fresh, collect: "ask" }, d, "...", ctx);
    expect(r.step).toBe("confirm");
    expect(r.reply).toContain("Delivery: 3,000 IQD");
    expect(r.reply).toContain("Total: 30,000 IQD");
    const done = nextStep(r.order, {}, "yes", ctx);
    expect(done.step).toBe("done");
    expect(done.order.collect).toBe("done");
  });
  it("updates and shows the summary again when the buyer corrects a detail instead of saying yes", () => {
    const ready = { ...fresh, customerName: "Aram", phone: "9647501234567", city: "erbil", address: "Ankawa", variantLabel: "L", amountMinor: 27_000, collect: "confirm" };
    const r = nextStep(ready, { city: "duhok" }, "yes, but Duhok", ctx);
    expect(r.step).toBe("confirm");
    expect(r.reply).toContain("Delivery: 5,000 IQD");
  });
  it("says why when the phone is wrong", () => {
    expect(nextStep(fresh, { badPhone: true }, "123", ctx).reply).toMatch(/^That mobile number isn't valid/);
  });
});

it("knows yes in every language the shop answers in", () => {
  for (const y of ["بەڵێ", "باشە 🌷", "نعم", "تمام", "yes", "ok!", "👍"]) expect(isYes(y)).toBe(true);
  for (const n of ["نەخێر", "no", "بەڵێ بەڵام ناونیشانەکە گۆڕا"]) expect(isYes(n)).toBe(false);
});

// C6: a polite or doubled yes still confirms; a yes that goes on to change something never does.
it("takes courtesy words and a second yes-word as part of the yes", () => {
  for (const y of ["بەڵێ سوپاس", "بەڵێ دروستە", "بەڵێ، دەستت خۆش 🌷", "نعم شكرا", "نعم شكراً", "yes please", "Yes thank you!", "ok thanks 👍"]) expect(isYes(y), y).toBe(true);
  for (const n of ["سوپاس", "thank you", "please", "بەڵێ بەڵام ناونیشانەکە گۆڕا", "yes but change the address", "yes, thanks, and one more", "no thanks"]) expect(isYes(n), n).toBe(false);
});

// C2: a second message handled at the same time finds the order already confirmed.
it("keeps a confirmed order confirmed on a repeated yes", () => {
  const confirmed = { ...fresh, customerName: "Aram", phone: "9647501234567", city: "erbil", address: "Ankawa", variantLabel: "L", collect: "done" };
  const r = nextStep(confirmed, {}, "yes", ctx);
  expect(r.step).toBe("done");
  expect(r.order.collect).toBe("done");
});

// D1, D5: a buyer of a workspace opened outside Iraq.
describe("an order outside Iraq", () => {
  it("needs no city, shows none, and reaches done", () => {
    const d = { name: "John", phone: "12125550199", address: "12 Main Street, Chicago", variant: "L" };
    const r = nextStep({ ...fresh, collect: "ask" }, d, "...", { ...ctx, outside: true });
    expect(r.step).toBe("confirm");
    expect(r.reply).not.toContain("City");
    expect(r.reply).toContain("Mobile number: +12125550199");
    expect(nextStep(r.order, {}, "yes", { ...ctx, outside: true }).step).toBe("done");
    expect(missingFields({ ...fresh, collect: "ask" }, "ari.shop", inStock, true)).toEqual(["name", "phone", "address"]);
  });
  it("never takes a date or a postcode with its +4 for the phone", () => {
    expect(parseDetails({ phone: null }, "12 Main Street, Springfield 62704-1234", inStock, true).phone).toBeUndefined();
    expect(parseDetails({ phone: null }, "please deliver on 2026-12-30", inStock, true).phone).toBeUndefined();
    expect(parseDetails({ phone: null }, "Boston 02134-1000, 555-123-4567", inStock, true).phone).toBe("555-123-4567");
  });
  it("ignores Iraqi governorate names in the text", () => {
    expect(parseDetails({ city: "babil" }, "Babil Road, London", inStock, true).city).toBeUndefined();
  });
  it.each([
    ["07911 123456", "07911 123456"],
    ["(212) 555-0199", "(212) 555-0199"],
    ["5551234567", "555 1234567"],
    ["+44 7911 123456", "447911123456"],
    ["٠٧٩١١١٢٣٤٥٦", "07911123456"],
  ])("keeps %s as %s, never with 964", (written, kept) => {
    expect(parseDetails({ phone: written }, "", inStock, true)).toEqual({ phone: kept });
    expect(parseDetails(null, written, inStock, true).phone).toBe(kept);
  });
  it("does not read a house number or a postcode as a phone", () => {
    expect(parseDetails(null, "12 Main Street, 60601", inStock, true)).toEqual({});
    expect(parseDetails({ phone: "12345" }, "", inStock, true)).toEqual({ badPhone: true });
  });
  it("leaves an Iraqi shop's numbers as they were", () => {
    expect(parseDetails({ phone: "07911 123456" }, "", inStock).phone).toBe("9647911123456");
  });
});

describe("Spanish and Portuguese", () => {
  const usd = [{ label: "", amountMinor: 1250, currency: "USD" }];
  const away = { deliveryFeeMinor: 500, deliveryCurrency: "USD", deliveryTime: null };
  const full = { ...fresh, customerName: "Ana", phone: "5215512345678", address: "Calle 5 10, Puebla, 72000", productName: "Bolso", variantLabel: "", amountMinor: 1250, currency: "USD", collect: "confirm" };

  it("takes a clear yes only from a buyer outside Iraq", () => {
    const yes = ["si", "sí", "Sí!", "¡Sí!", "SÍ", "si\u0301", "claro", "vale", "correcto", "confirmo", "sim", "isso", "certo", "oui", "ja", "evet", "tamam", "sí, gracias", "sim, obrigada 🌷", "ja danke", "sí por favor", "yes", "ok"];
    for (const y of yes) expect(isYes(y, true), y).toBe(true);
    for (const y of ["si", "sí", "sim", "claro", "oui", "ja", "evet", "vale", "certo"]) expect(isYes(y), y).toBe(false);
  });
  it("never confirms on anything that is not clearly a yes", () => {
    const no = [
      "sí, pero cambia la dirección", "sim, mas troca o endereço", "si no", "si?", "¿sí?", "sim?", "no", "não", "no, gracias", "gracias", "obrigado", "por favor", "claro que no", "vale la pena?",
      "isso não", "ja ja", "ja ja ja", "jajaja", "Cancela mi pedido", "Cancele meu pedido", "cancelar", "lo quiero", "eu quero", "já não quero",
    ];
    for (const n of no) expect(isYes(n, true), n).toBe(false);
  });
  it("hears the yes of an Italian, German, French or Turkish buyer, and a thumb with a skin tone", () => {
    const yes = ["Sì", "Sì, confermo", "si\u0300", "Ja, bitte", "Ja gerne", "Oui s'il vous plaît", "Oui s’il vous plaît", "Oui, s'il te plaît", "Oui, s’il te plaît", "Evet lütfen", "👍🏻", "👍🏿", "Sí 👍🏻"];
    for (const y of yes) expect(isYes(y, true), y).toBe(true);
    // In Iraq none of them answers the summary.
    for (const y of yes) expect(isYes(y), y).toBe(false);
    const no = ["ja ja ja", "s'il vous plaît", "bitte", "gerne", "lütfen", "confermo?", "sì, ma in blu", "Ja, aber in blau", "oui mais en bleu", "evet ama mavi", "sí, pero en azul", "sim, mas quero outro", "👎🏻", "🏻"];
    for (const n of no) expect(isYes(n, true), n).toBe(false);
  });

  it("does not call the price the total when the fee is in another money", () => {
    const two = { deliveryFeeMinor: 500, deliveryCurrency: "EUR", deliveryTime: null };
    for (const [lang, price, fee] of [["en", "Price: $12.50", "Delivery: €5"], ["es", "Precio: US$12.50", "Envío: 5 €"], ["pt", "Preço: US$ 12,50", "Entrega: 5 €"]] as const) {
      const text = summaryText(full, two, lang, true);
      expect(text).toContain(`\n${price}\n${fee}\n`);
      expect(text).not.toContain("Total");
    }
    // Free delivery is in no money, and one money adds up.
    expect(summaryText(full, { ...two, deliveryFeeMinor: 0 }, "en", true)).toContain("Total: $12.50");
    expect(summaryText(full, away, "en", true)).toContain("Total: $17.50");
    // Iraq keeps its summary as it is.
    expect(summaryText(full, two, "en")).toContain("Total: $12.50");
  });

  it("summarises and confirms in the buyer's language", () => {
    for (const [lang, say, word] of [["es", "sí", "Dirección: "], ["pt", "sim", "Endereço: "]] as const) {
      const shown = nextStep({ ...full, collect: "ask" }, { name: "Ana" }, "Ana", { ...ctx, inStock: usd, store: away, lang, outside: true });
      expect(shown.step).toBe("confirm");
      expect(shown.reply).toContain("US$");
      expect(shown.reply).toContain(word);
      expect(shown.reply).toContain(`"${say}"`);
      expect(shown.reply).not.toMatch(/\p{Script=Arabic}/u);
      expect(nextStep(full, {}, say, { ...ctx, inStock: usd, store: away, lang, outside: true }).step).toBe("done");
      // In Iraq the same word does not confirm.
      expect(nextStep({ ...full, city: "erbil" }, {}, say, { ...ctx, inStock: usd, store: away, lang }).step).toBe("confirm");
      expect(followupText("Bolso", lang)).not.toMatch(/\d/);
    }
  });
  it("does not take a Brazilian postcode or tax number for the phone", () => {
    for (const t of ["Rua X 10, CEP 01310-100", "Av. Paulista 1000 - 01310-100", "CEP 01.310-100", "CPF 123.456.789-09"]) expect(parseDetails(null, t, usd, true).phone, t).toBeUndefined();
    expect(parseDetails(null, "Rua X 10, CEP 01310-100, (11) 91234-5678", usd, true).phone).toBe("(11) 91234-5678");
    expect(parseDetails(null, "11 91234-5678", usd, true).phone).toBe("11 91234-5678");
  });
});

describe("a sum or an ID number is not a phone (outside Iraq)", () => {
  const read = (text: string) => parseDetails(null, text, [], true).phone;
  // The number is stored in the form normalizePhone gives it; only its digits are compared here.
  const digits = (s?: string) => s?.replace(/\D/g, "");
  it.each([
    "$1.265.000 con envío?", "mi cédula es 1.023.456.789", "mi cédula es 1023456789", "Precio 1265000?", "1265000 COP", "son 1 500 000", "total: 1265000", "US$ 1265000",
    "1500000 pesos", "1265000 en total", "o valor é 1500000", "CPF 12345678909", "my ID is 123456789", "il totale è 1500000", "le prix est 1500000 ?", "Der Preis ist 1500000",
    "DNI: 12345678", "Passport no. 123456789", "1265000 €", "R$ 1.265.000",
  ])("%s", (text) => expect(read(text)).toBeUndefined());
  it.each([
    ["612 345 678", "612 345 678"],
    ["+57 300 123 4567", "+57 300 123 4567"],
    ["(11) 91234-5678", "(11) 91234-5678"],
    ["mi número es 3001234567", "3001234567"],
    ["cédula 1023456789, celular 3001234567", "3001234567"],
    ["Tel: 5551234567 DNI 12345678Z", "5551234567"],
    ["El total está bien, mi número: 612345678", "612345678"],
    ["total 30€ 612345678", "612345678"],
    ["612345678 $30", "612345678"],
    ["212.555.0199", "212.555.0199"],
  ])("%s keeps the phone", (text, phone) => expect(digits(read(text))).toBe(digits(phone)));

  it("never replaces the order's phone with a guess when the model answered and gave none", () => {
    const has = { ...fresh, customerName: "Ana", phone: "34612345678", address: "Calle 1", collect: "confirm" };
    const guess = parseDetails({ address: "Calle 2" }, "Calle 2, 987654321", [], true);
    expect(nextStep(has, guess, "Calle 2, 987654321", { ...ctx, inStock: [], outside: true }).order.phone).toBe("34612345678");
    // No phone yet: the guess is used. A dead model leaves plain matching as the only reading.
    expect(nextStep({ ...has, phone: null }, guess, "x", { ...ctx, inStock: [], outside: true }).order.phone).toBe(guess.phone);
    expect(nextStep(has, parseDetails(null, "987654321", [], true), "987654321", { ...ctx, inStock: [], outside: true }).order.phone).toBe(guess.phone);
  });
});

describe("a refusal in words (outside Iraq)", () => {
  it.each([
    "no, ya no lo quiero", "ya no quiero, gracias", "Ya no.", "cancelar", "Cancela mi pedido", "cancélalo", "quiero cancelar el pedido", "no gracias", "no quiero",
    "não quero mais", "nao quero mais, obrigado", "Cancele meu pedido", "pode cancelar", "annulla l'ordine", "non lo voglio più",
    "no, cancela", "annulez ma commande", "je n'en veux plus", "je ne le veux plus", "je veux annuler", "stornieren", "Bitte die Bestellung stornieren", "ich möchte es nicht mehr",
    "iptal", "İptal edin lütfen", "artık istemiyorum", "vazgeçtim", "I don't want it anymore", "I don’t want it anymore 🙏", "cancel my order", "please cancel", "no longer want it", "no thanks",
  ])("%s", (text) => expect(refusalOf(text)).not.toBeNull());
  it.each([
    "no", "não", "no, mejor en azul", "no quiero azul, quiero rojo", "cancelar?", "¿puedo cancelar?", "cancelar suscripción", "não quero azul", "cancel the blue one and send red",
    "I don't want the blue one", "não cancela", "no cancela", "no es el número correcto", "não, o endereço é outro", "annulla la M e manda la L", "gracias", "sí", "yes", "stop", "ya no vivo ahí", "ich will es nicht in Blau",
  ])("%s is not one", (text) => expect(refusalOf(text)).toBeNull());
  it("says which language the words are", () => {
    expect([refusalOf("ya no"), refusalOf("não quero mais"), refusalOf("annulla l'ordine"), refusalOf("je n'en veux plus"), refusalOf("stornieren"), refusalOf("iptal"), refusalOf("cancel it")]).toEqual(["es", "pt", "it", "fr", "de", "tr", "en"]);
  });
  it("tells a bare no from the rest", () => {
    for (const t of ["no", "No.", "não", "nao", "non", "nein", "hayır", "nope", "no 🙏"]) expect(isBareNo(t), t).toBe(true);
    for (const t of ["no?", "no gracias", "no, en azul", "yes"]) expect(isBareNo(t), t).toBe(false);
  });
});

it("hears a longer yes outside Iraq, and only as a whole message", () => {
  const yes = [
    "sí, está bien", "sí todo bien", "sí, está correcto", "todo correcto", "de acuerdo", "sim, pode confirmar", "sim, tudo certo", "isso mesmo", "tudo certo",
    "yes, correct", "yes, all good", "that's right", "that’s right", "oui c'est bon", "d'accord", "c'est bon", "ja, passt", "ja, stimmt", "passt", "va bene", "tutto ok", "evet doğru", "doğru",
  ];
  for (const y of yes) expect(isYes(y, true), y).toBe(true);
  for (const y of yes) expect(isYes(y), y).toBe(false);
  for (const n of ["está bien, pero en azul", "está bien", "todo bien", "all good", "tudo certo?", "passt nicht", "c'est pas bon", "va bene ma in blu", "not correct"]) expect(isYes(n, true), n).toBe(false);
});
