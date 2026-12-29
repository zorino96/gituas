import { beforeEach, describe, expect, it, vi } from "vitest";

// A shop outside Iraq: whether a message agrees to the order or gives it up is read by the model ("stance"), beside a few fixed
// whole-message phrases. Word lists for "yes" and "cancel" in seven languages never ended: "no quiero cancelar" cancelled an order.

vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { completeJson } from "@/lib/ai/provider";
import { isStopRequest } from "@/lib/shop/rules/optout";
import { isStopWord } from "@/lib/whatsapp/webhook";
import { cancelHowText, extractDetails, isYes, nextStep, parseDetails, shopAsked, sureCancelOf, verdictOf, type Reading, type Verdict } from "@/lib/orders/collect";

const ai = vi.mocked(completeJson);
beforeEach(() => {
  ai.mockReset();
});

const reading = (over: Partial<Reading>): Reading => ({ text: "mandalo asi", yes: false, cancel: false, stance: null, newDetail: false, ...over });

describe("the decision table", () => {
  const lines: [name: string, over: Partial<Reading>, verdict: Verdict][] = [
    // Exact whole-message yes phrases.
    ["an exact yes, no model", { text: "sí", yes: true, stance: undefined }, "confirm"],
    ["an exact yes, the model saw nothing", { text: "sí", yes: true, stance: null }, "confirm"],
    ["an exact yes, the model agrees", { text: "sí", yes: true, stance: "yes" }, "confirm"],
    ["an exact yes, the model says cancel", { text: "sí", yes: true, stance: "cancel" }, "again"],
    ["an exact yes, the model says change", { text: "sí", yes: true, stance: "change" }, "again"],
    ["an exact yes, the model says keep", { text: "sí", yes: true, stance: "keep" }, "again"],
    ["an exact yes, the model says question", { text: "sí", yes: true, stance: "question" }, "again"],
    // Stance yes.
    ["stance yes on a short plain message: the model alone never records", { text: "Ja, passt so", stance: "yes" }, "again"],
    ["stance yes with a question mark", { text: "Ja, passt so?", stance: "yes" }, "summary"],
    ["stance yes with an Arabic question mark", { text: "ماشي الحال؟", stance: "yes" }, "summary"],
    ["stance yes with a Spanish opening mark", { text: "¿mandalo", stance: "yes" }, "summary"],
    ["stance yes with a digit", { text: "mandame 2", stance: "yes" }, "summary"],
    ["stance yes with an Arabic digit", { text: "ابعت ٢", stance: "yes" }, "summary"],
    ["stance yes of 60 characters", { text: "a".repeat(60), stance: "yes" }, "again"],
    ["stance yes of 61 characters", { text: "a".repeat(61), stance: "yes" }, "summary"],
    ["stance yes with a new detail", { stance: "yes", newDetail: true }, "summary"],
    // Stance cancel.
    ["stance cancel: the model alone never cancels", { text: "ach nee, lass mal", stance: "cancel" }, "again"],
    ["stance cancel on a question", { text: "puedo cancelar?", stance: "cancel" }, "none"],
    // The short list of unmistakable cancels.
    ["a sure cancel, the model failed", { text: "cancelar", cancel: true, stance: undefined }, "cancel"],
    ["a sure cancel, the model agrees", { text: "cancelar", cancel: true, stance: "cancel" }, "cancel"],
    ["a sure cancel, the model says yes", { text: "cancelar", cancel: true, stance: "yes" }, "again"],
    ["a sure cancel, the model says keep", { text: "cancelar", cancel: true, stance: "keep" }, "again"],
    ["a sure cancel, the model says change", { text: "cancelar", cancel: true, stance: "change" }, "again"],
    ["a sure cancel, the model says question", { text: "cancelar", cancel: true, stance: "question" }, "again"],
    ["a sure cancel, the model saw nothing", { text: "cancelar", cancel: true, stance: null }, "again"],
    // Everything else confirms nothing and cancels nothing.
    ["stance change", { stance: "change" }, "none"],
    ["stance keep", { text: "no quiero cancelar", stance: "keep" }, "none"],
    ["stance question", { stance: "question" }, "none"],
    ["no stance", { stance: null }, "none"],
    ["the model failed and no phrase", { stance: undefined }, "none"],
  ];
  it.each(lines)("%s", (_name, over, verdict) => expect(verdictOf(reading(over))).toBe(verdict));

  // What a wrong model did in the review: each of these recorded an order.
  it.each([
    "no, gracias", "no thanks", "Nein danke", "non merci", "no grazie", "não, obrigado", "hayır teşekkürler", "todavía no, espera", "ok cancel it", "sí, cancela", "oui mais pas maintenant",
    "warte noch", "no no", "não quero", "ok pero en color rojo", "non confermo", "I don't want it anymore", "cuánto cuesta el envío", "ist mir zu teuer", "👎", "jajaja no", "ja ja ja",
  ])("a wrong stance yes records nothing: %s", (text) => {
    expect(verdictOf(reading({ text, yes: isYes(text, true), cancel: !!sureCancelOf(text), stance: "yes" }))).not.toBe("confirm");
  });
  // ... and each of these cancelled one.
  it.each([
    "no quiero cancelar", "don't cancel", "não cancele, por favor", "bitte nicht stornieren", "surtout n'annulez pas", "non annullare l'ordine", "sakın iptal etmeyin",
    "no lo cancelen, lo quiero", "sim, está ótimo", "puedo cancelar después", "cancel the old address, send to 5 Oak Road Leeds", "cancela la talla M, la quiero en L",
  ])("a wrong stance cancel cancels nothing: %s", (text) => {
    expect(verdictOf(reading({ text, yes: isYes(text, true), cancel: !!sureCancelOf(text), stance: "cancel" }))).not.toBe("cancel");
  });
});

describe("how to cancel, told to a buyer the model heard cancelling", () => {
  it.each(["ckb", "kmr", "ar", "ku_latn", "en", "es", "pt"] as const)("in %s the quoted word is a sure cancel", (lang) => {
    const word = cancelHowText(lang).match(/"([^"]+)"/)![1];
    expect(sureCancelOf(word)).not.toBeNull();
    // A buyer who types what we asked for must not be taken for one who wants no more messages.
    expect([isStopWord(word), isStopWord(word, true), isStopRequest(word, true)]).toEqual([false, false, false]);
  });

  it("the one word \"cancel\" still cancels", () => {
    expect(sureCancelOf("cancel")).toBe("en");
    expect(sureCancelOf("Cancel.")).toBe("en");
  });
});

describe("what the model says the buyer wrote, outside Iraq", () => {
  const read = (ai: Record<string, unknown>, text: string) => parseDetails(ai, text, [], true);

  it.each([
    ["gracias!", { phone: "+1 555 010 9999" }],
    ["hola", { phone: "600111222" }],
    ["thanks", { address: "221B Baker Street, London" }],
    ["oi", { address: "Rua das Flores 10, Lisboa" }],
    ["merci", { name: "Jean Dupont" }],
    ["danke", { name: "null", address: "null", phone: "null" }],
    ["danke", { name: "None", address: "N/A" }],
    ["soy Ana", { name: "Ana García López" }],
    ["Calle Mayor, Madrid", { address: "Calle Mayor 14, Madrid" }],
  ])("is not taken when they did not write it: %s %o", (text, ai) => expect(read(ai, text)).toEqual({}));

  it.each([
    ["soy jose garcia", { name: "José García" }],
    ["calle mayor 1 madrid", { address: "Calle Mayor 1, Madrid" }],
    ["اسمي علي، العنوان شارع ٥ دبي", { name: "علي", address: "شارع 5 دبي" }],
    ["İstiklal Caddesi 5, İstanbul", { address: "Istiklal Caddesi 5, Istanbul" }],
    ["我的地址是北京路5号", { address: "北京路5号" }],
    ["send to 5 Oak Road Leeds please", { address: "5 Oak Road, Leeds, UK" }],
  ])("is taken in the buyer's own words: %s", (text, ai) => expect(read(ai, text)).toEqual(ai));

  it.each([
    ["call me on +44 7911 123456", "+447911123456", "447911123456"],
    ["0034 612 345 678", "+34612345678", "34612345678"],
    ["my number is 555 1234", "555 1234", "555 1234"],
    ["Tel: 0171/2345678", "0171 2345678", "0171 2345678"],
  ])("keeps the phone of %s", (text, phone, kept) => expect(read({ phone }, text)).toEqual({ phone: kept }));

  it.each([
    ["meu CEP é 01310-100", "01310-100"],
    ["pago 1.265.000 pesos", "1.265.000"],
    ["CPF 123.456.789-09", "123.456.789-09"],
    ["zip 62704-1234", "62704-1234"],
    ["el total es 1265000", "1265000"],
    ["mi cédula es 1023456789", "1023456789"],
    ["deliver on 2026-12-30", "2026-12-30"],
  ])("a number that is something else is no phone, even when the model says so: %s", (text, phone) => expect(read({ phone }, text)).toEqual({}));

  it("a house number and postcode that belong to the address are no phone", () => {
    expect(read({ phone: "12 28013", address: "Calle Mayor 12 28013 Madrid" }, "Calle Mayor 12 28013 Madrid")).toEqual({ address: "Calle Mayor 12 28013 Madrid" });
  });
  it("leaves an Iraqi shop's reading as it was", () => {
    expect(parseDetails({ name: "Aram", address: "Ankawa", phone: "07501234567" }, "سڵاو", [])).toEqual({ name: "Aram", address: "Ankawa", phone: "9647501234567" });
  });
});

describe("the unmistakable cancels", () => {
  it.each([
    "cancel", "Cancel my order", "please cancel", "cancelar", "Cancela mi pedido", "cancélalo", "ya no lo quiero", "cancelar, por favor", "Cancele meu pedido", "não quero mais",
    "annulla l'ordine", "annulez ma commande", "bitte stornieren", "İptal edin lütfen",
  ])("%s", (t) => expect(sureCancelOf(t)).not.toBeNull());
  it.each([
    "no quiero cancelar", "no cancela", "não cancela", "cancelar?", "¿puedo cancelar?", "no", "no gracias", "no thanks", "cancel the blue one and send red", "cancelar suscripción",
    "stop", "sí", "ya no vivo ahí",
  ])("%s is not one", (t) => expect(sureCancelOf(t)).toBeNull());
  it("says which language the words are", () => {
    expect(["cancelar", "não quero mais", "annulla l'ordine", "annuler", "stornieren", "iptal", "cancel"].map(sureCancelOf)).toEqual(["es", "pt", "it", "fr", "de", "tr", "en"]);
  });
  it("no exact yes is a sure cancel", () => {
    for (const t of ["yes", "sí", "passt", "d'accord", "tudo certo"]) expect([isYes(t, true), sureCancelOf(t)], t).toEqual([true, null]);
  });
});

describe("the model is asked for the stance outside Iraq only", () => {
  const sent = () => ai.mock.calls[0][0];

  it("tells it what the shop asked, before the buyer's words", async () => {
    ai.mockResolvedValue({ data: { stance: "yes" } } as never);
    const d = await extractDetails("ja, passt so", [], undefined, true, shopAsked("confirm", []));
    expect(d).toEqual({ stance: "yes" });
    expect(sent().system).toContain('"stance"');
    for (const s of ["yes", "cancel", "change", "keep", "question"]) expect(sent().system).toContain(`"${s}"`);
    expect(sent().user).toMatch(/summary[^]*reply "yes"[^]*"""ja, passt so"""$/);
    expect(sent()).toMatchObject({ tier: "haiku", strength: "fast" });
  });
  it("names the missing details, and says when no summary was shown", () => {
    expect(shopAsked("ask", ["name", "phone"])).toMatch(/Your name; Mobile number/);
    expect(shopAsked("ask", [])).toMatch(/what to change/);
    expect(shopAsked(null, [])).toMatch(/No summary/);
  });
  it("takes a missing or unknown stance as none, and says when the model failed", async () => {
    ai.mockResolvedValue({ data: { stance: "maybe" } } as never);
    expect(await extractDetails("hm", [], undefined, true)).toEqual({});
    ai.mockRejectedValue(new Error("down"));
    expect(await extractDetails("hm", [], undefined, true)).toEqual({ failed: true });
    expect(await extractDetails("hm", [], undefined, false)).toEqual({});
  });
  it("reads no stance in Iraq", () => {
    expect(parseDetails({ stance: "cancel" }, "", [])).toEqual({});
  });
});

describe("the phone outside Iraq", () => {
  it("is never guessed when the model answered", () => {
    expect(parseDetails({ phone: null }, "my number is 612 345 678", [], true)).toEqual({});
    expect(parseDetails({}, "555-123-4567", [], true)).toEqual({});
  });
  it.each(["Calle Mayor 12 28013 Madrid", "Hauptstr 12 10115", "12 75008 Paris", "Rua do Sol 5 - 4000 Porto 1000-205", "Rua X, 1000-205", "1200 4567 Lisboa"])(
    "with a dead model, no house number, postcode or the like: %s",
    (t) => expect(parseDetails(null, t, [], true).phone).toBeUndefined(),
  );
  it("with a dead model a number that stands alone or is written like a phone is still read", () => {
    expect(parseDetails(null, "555-1234", [], true).phone).toBe("555-1234");
    expect(parseDetails(null, "my number is 555-1234", [], true).phone).toBe("555-1234");
    expect(parseDetails(null, "Rua X 10 1000-205, 912 345 678", [], true).phone).toBe("912 345 678");
  });
});

describe("the chosen size sold out before the yes (outside Iraq)", () => {
  const order = { customerName: "Ana", phone: "34612345678", city: null, address: "Calle 1", productName: "Dress", variantLabel: "M", amountMinor: 1000, currency: "USD", collect: "confirm" };
  const store = { deliveryFeeMinor: null, deliveryCurrency: "USD", deliveryTime: null };
  const left = [{ label: "L", amountMinor: 1200, currency: "USD" }];
  const ctx = { handle: "h", inStock: left, store, lang: "en" as const, outside: true, gone: ["M"] };

  it("is never recorded, and the buyer is told what is left", () => {
    const r = nextStep(order, {}, "yes", { ...ctx, yes: true });
    expect(r).toMatchObject({ step: "ask", soldOut: true, order: { collect: "ask" } });
    expect(r.reply).toMatch(/M is sold out[^]*L/);
    // Asked again, it is still not recorded.
    expect(nextStep(r.order, {}, "ok", { ...ctx, yes: true }).step).toBe("ask");
  });
  it("goes on with the size the buyer picks", () => {
    const r = nextStep({ ...order, collect: "ask" }, { variant: "L" }, "L", ctx);
    expect(r).toMatchObject({ step: "confirm", order: { variantLabel: "L", amountMinor: 1200 } });
  });
  it("leaves an Iraqi shop as it was", () => {
    expect(nextStep({ ...order, city: "erbil" }, {}, "yes", { ...ctx, outside: false }).step).toBe("done");
  });
  it("takes the yes the pipeline decided, not only the words", () => {
    const free = { ...ctx, gone: [], inStock: [{ label: "M", amountMinor: 1000, currency: "USD" }] };
    expect(nextStep(order, {}, "mandalo asi", { ...free, yes: true }).step).toBe("done");
    expect(nextStep(order, {}, "yes", { ...free, yes: false }).step).toBe("confirm");
  });
});
