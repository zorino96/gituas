// What a shop in Iraq says and understands today, held still while the work for other countries goes on: every fixed text, price,
// button, prompt and verdict for the five languages of that time. The snapshot is never renewed to make a change pass (no -u):
// a difference here means an Iraqi shop would behave differently.
// The five codes are written out on purpose: the list of languages grows, this file does not.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { completeJson } from "@/lib/ai/provider";
import { extractDetails, doneText, followupText, isYes, nextStep, parseDetails, questionText, summaryText, type CollectOrder, type Field } from "@/lib/orders/collect";
import { noticeValues, type NoticeOrder } from "@/lib/orders/notice-rules";
import { AI_NOTICE, tellBuyer, withNotice } from "@/lib/shop/ai-notice";
import { CLASSIFY_SYSTEM, classifyText, parseClassification } from "@/lib/shop/classify";
import { classifyByRules } from "@/lib/shop/classify-rules";
import {
  alternativeLine, answerText, cityTerms, COPY, DEFAULT_SAMPLES, deliveryLine, dmText, fbCardElements, waText, type CardProduct, type CardStore,
} from "@/lib/shop/compose";
import type { JobSpec } from "@/lib/shop/jobs";
import { formatMoney, replyLang } from "@/lib/shop/money";
import { classificationFor, parsePayload, payloadFor, REPLY_WORDS, standardReplies, tapText } from "@/lib/shop/quick-replies";
import { pickText } from "@/lib/shop/rules/engine";
import { allowedNumbers, allowedWords, buildSystem, buildUser, checkReply, smartReply, type SmartFacts, type SmartInput, type SmartKind } from "@/lib/shop/smart";
import { deliveryFacts, productFacts } from "@/lib/shop/smart-glue";
import { varySample } from "@/lib/shop/vary";
import { CANCELLED_TEXT, ORDER_WORDS, orderButtons, orderId, parseOrderTap } from "@/lib/whatsapp/buttons";
import { isStopWord } from "@/lib/whatsapp/webhook";

const CODES = ["ckb", "kmr", "ar", "ku_latn", "en"] as const;
/** One value per language, under the language's code. */
const each = <T>(f: (lang: (typeof CODES)[number]) => T) => Object.fromEntries(CODES.map((l) => [l, f(l)]));

const PHOTOS = ["https://x/1.jpg", "https://x/2.jpg"];
const hoodie: CardProduct = {
  name: "Hoodie",
  photos: PHOTOS,
  variants: [
    { label: "M", amountMinor: 25000, currency: "IQD", inStock: true },
    { label: "L", amountMinor: 27000, currency: "IQD", inStock: false },
    { label: "XL", amountMinor: 1275000, currency: "IQD", inStock: true },
  ],
};
const bag: CardProduct = { name: "Bag", photos: PHOTOS, variants: [{ label: "", amountMinor: 1250, currency: "USD", inStock: true }] };
const gone: CardProduct = { name: "Cap", photos: [], variants: [{ label: "", amountMinor: 123450, currency: "USD", inStock: false }] };
const plain: CardStore = { deliveryFeeMinor: 5000, deliveryCurrency: "IQD", deliveryTime: "1-2 days" };
const free: CardStore = { deliveryFeeMinor: 0, deliveryCurrency: "IQD", deliveryTime: null };
const none: CardStore = { deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null };
const byCity: CardStore = { ...plain, deliveryCityFees: { erbil: 0, baghdad: 8000 }, deliveryCityTimes: { baghdad: "3 days", basra: "4 days" } };
const dollars: CardStore = { deliveryFeeMinor: 550, deliveryCurrency: "USD", deliveryTime: "2 days" };
const WA = "https://gituas.com/w/s?t=Hoodie";

const order: CollectOrder = {
  customerName: "Aram",
  phone: "9647501234567",
  city: "erbil",
  address: "Bakhtiari, near the park",
  productName: "Hoodie",
  variantLabel: "M",
  amountMinor: 25000,
  currency: "IQD",
  collect: "confirm",
};
const inStock = hoodie.variants.filter((v) => v.inStock);

const ai = vi.mocked(completeJson);
beforeEach(() => {
  ai.mockReset();
});
/** What the model was asked, without the counter object. */
const asked = () => ai.mock.calls.map(([call]) => ({ ...call, meter: undefined }));

describe("prices", () => {
  it("writes IQD and USD", () => {
    const amounts = [0, 1, 99, 100, 250, 1250, 1255, 25000, 100000, 123450, 1234567];
    for (const cur of ["IQD", "USD", "iqd", "usd"]) expect(each((l) => amounts.map((a) => formatMoney(a, cur, l)))).toMatchSnapshot(cur);
  });
  it("chooses the language of a reply", () => {
    expect(each((l) => [replyLang(l), replyLang(l, false), replyLang(l, true)])).toMatchSnapshot();
  });
});

describe("fixed tables", () => {
  it("has the same words", () => {
    expect(
      each((l) => ({
        copy: COPY[l],
        answer: DEFAULT_SAMPLES.answer[l],
        thanks: DEFAULT_SAMPLES.thanks[l],
        notice: AI_NOTICE[l],
        buttons: ORDER_WORDS[l],
        cancelled: CANCELLED_TEXT[l],
        quick: REPLY_WORDS[l],
      })),
    ).toMatchSnapshot();
  });
});

describe("card texts", () => {
  const products = { hoodie, bag, gone };
  const stores = { plain, free, none, byCity, dollars };
  it("writes the private message and the cards", () => {
    expect(
      each((l) =>
        Object.entries(products).map(([p, product]) => ({
          p,
          dm: Object.entries(stores).map(([s, store]) => [s, dmText({ greeting: COPY[l].hello, product, store, lang: l, waUrl: WA })]),
          noLink: dmText({ greeting: "Hi", product, store: plain, lang: l, waUrl: null }),
          fb: fbCardElements(product, byCity, l, WA),
          fbNoLink: fbCardElements(product, none, l, null),
          wa: waText(product, l),
          also: alternativeLine(product, l),
          facts: productFacts(product, l),
        })),
      ),
    ).toMatchSnapshot();
  });
  it("answers follow-up questions", () => {
    const intents = ["price", "delivery", "size_colour", "availability", "address", "hours", "none"] as const;
    expect(
      each((l) =>
        intents.map((intent) => ({
          intent,
          hoodie: answerText(intent, hoodie, plain, l, WA),
          gone: answerText(intent, gone, none, l, null),
          cities: answerText(intent, bag, byCity, l, null),
          oneCity: answerText(intent, bag, byCity, l, WA, "baghdad"),
          otherCity: answerText(intent, bag, byCity, l, null, "duhok"),
        })),
      ),
    ).toMatchSnapshot();
  });
  it("writes delivery", () => {
    const cities = [null, "erbil", "baghdad", "basra", "duhok"];
    expect(
      each((l) =>
        Object.values(stores).map((s) => ({ lines: cities.map((c) => deliveryLine(s, l, c)), terms: cities.map((c) => cityTerms(s, l, c)), facts: deliveryFacts(s, l) })),
      ),
    ).toMatchSnapshot();
  });
});

describe("order texts", () => {
  const fields: Field[] = ["name", "phone", "city", "address", "variant"];
  it("asks, summarises, thanks and follows up", () => {
    expect(
      each((l) => ({
        ask: questionText(fields, l),
        badPhone: questionText(["phone"], l, true),
        summary: summaryText(order, plain, l),
        summaryByCity: summaryText({ ...order, city: "baghdad", variantLabel: "" }, byCity, l, false),
        summaryMixed: summaryText({ ...order, currency: "USD", amountMinor: 1250 }, plain, l),
        summaryNoPrice: summaryText({ ...order, amountMinor: 0 }, none, l),
        done: doneText(l),
        followup: followupText("Hoodie", l),
      })),
    ).toMatchSnapshot();
  });
  it("moves an order on", () => {
    const ctx = { handle: "aram_1", inStock, store: plain };
    expect(
      each((l) => [
        nextStep({ ...order, phone: null, city: null, address: null, collect: "ask" }, {}, "I want it", { ...ctx, lang: l }),
        nextStep(order, {}, "بەڵێ", { ...ctx, lang: l }),
        nextStep(order, {}, "yes but wait", { ...ctx, lang: l }),
        nextStep(order, {}, "sí", { ...ctx, lang: l }),
        nextStep(order, { address: "new street" }, "yes", { ...ctx, lang: l }),
      ]),
    ).toMatchSnapshot();
  });
  it("knows a yes", () => {
    const says = [
      "بەڵێ", "بەلێ", "ئا", "باشە", "دروستە", "نعم", "اي", "أكيد", "تمام", "yes", "Yes!", "ok", "okay", "bele", "ere", "👍", "✅", "yes thanks", "بەڵێ زۆر سوپاس", "نعم شكرا",
      "yes, but change it", "no", "thanks", "si", "sí", "sim", "claro", "oui", "ja", "evet", "vale", "isso", "certo", "tamam", "gracias", "yes gracias", "ok merci", "",
    ];
    expect(says.map((s) => [s, isYes(s)])).toMatchSnapshot();
  });
  it("reads the details a buyer wrote", () => {
    const texts = [
      "Aram 07501234567 Erbil",
      "ناوم ئارامە ٠٧٥٠١٢٣٤٥٦٧ هەولێر",
      "اسمي احمد ٠٧٧٠١٢٣٤٥٦٧ بغداد الكرادة",
      "+964 750 123 4567 Sulaymaniyah XL",
      "size M, house 12",
      "my number is 12345678",
      "Rua X 10, CEP 01310-100",
    ];
    expect(texts.map((t) => [t, parseDetails(null, t, inStock), parseDetails(null, t, inStock, false)])).toMatchSnapshot();
  });
  it("asks the model the same way", async () => {
    ai.mockResolvedValue({ data: {}, model: "m" } as never);
    await extractDetails("Aram 07501234567 Erbil", inStock);
    await extractDetails("just a name", [], undefined, false);
    await extractDetails("221B Baker Street, London", inStock, undefined, true);
    expect(asked()).toMatchSnapshot();
  });
});

describe("buttons", () => {
  it("builds and reads them", () => {
    expect(
      each((l) => ({
        order: orderButtons(l),
        tap: ["ok", "address", "cancel"].map((a) => parseOrderTap(orderId(a as "ok", l))),
        quick: standardReplies(l),
        own: (["price", "delivery", "availability", "order"] as const).map((k) => {
          const p = parsePayload(payloadFor(k, l));
          return { p, means: p && classificationFor(p), said: tapText(null, payloadFor(k, l)) };
        }),
      })),
    ).toMatchSnapshot();
  });
  it("knows who asks to be left alone", () => {
    const says = ["stop", "STOP", "unsubscribe", "cancel", "وەستان", "بوەستە", "ڕاگرتن", "توقف", "الغاء", "إلغاء", "stop.", "Cancel order", "Cancel my order", "إلغاء الطلب", "pare", "para", "cancelar", "baja", "sair", "price?"];
    expect(says.map((s) => [s, isStopWord(s)])).toMatchSnapshot();
  });
});

describe("AI notice", () => {
  const job = (kind: string, payload: object) => ({ kind, payload }) as unknown as JobSpec;
  const specs = [
    job("PUBLIC_REPLY", { text: "Thanks" }),
    job("PRIVATE_REPLY", { message: { attachment: {} }, fallbackText: "Hoodie" }),
    job("DM_ANSWER", { message: { text: "Price: 1" } }),
    job("LIKE", {}),
  ];
  it("goes in front of a reply", () => {
    expect(each((l) => specs.map((s) => withNotice(s, l)))).toMatchSnapshot();
  });
  it("stays off for a shop in Iraq unless the owner switched it on", async () => {
    for (const region of ["iraq", "unknown", null, undefined]) {
      expect(await tellBuyer({ id: "s", aiNotice: false, tenant: { region } }, null, "ckb", specs)).toBe(specs);
    }
    expect(await tellBuyer({ id: "s", aiNotice: true, tenant: { region: "iraq" } }, null, "ckb", specs)).toMatchSnapshot();
  });
});

describe("labels", () => {
  const texts = ["چەندە؟", "بە چەندە", "بكم", "شكد السعر", "price?", "how much", "😍😍", "@aram", "precio", "precio?", "¿Cuánto cuesta?", "Quanto custa?", "preço", "slaw", "دەمەوێت", "Hola"];
  it("uses the same instructions and the same free rules", () => {
    expect(CLASSIFY_SYSTEM).toMatchSnapshot();
    expect(texts.map((t) => [t, classifyByRules(t)])).toMatchSnapshot();
  });
  it("accepts only the five languages", () => {
    const codes = [...CODES, "es", "pt", "fr", "de", "tr", "ku", "EN", ""];
    expect(codes.map((language) => [language, parseClassification({ type: "QUESTION", intent: "price", language, confidence: 0.9 })])).toMatchSnapshot();
  });
  it("asks the model the same way", async () => {
    ai.mockResolvedValue({ data: null, model: "m" } as never);
    await classifyText("is this one washable", { channel: "comment", productName: "Hoodie" });
    await classifyText("precio por favor, el azul", { channel: "dm" });
    expect(asked()).toMatchSnapshot();
  });
});

describe("smart replies", () => {
  const facts: SmartFacts = {
    shop: "Botolio",
    tagline: "Women's bags",
    delivery: ["Delivery: 5,000 IQD — 2 days"],
    asked: { name: "Black bag", lines: ["M: 25,000 IQD", "L: Sold out"], soldOut: ["L"], available: ["M"] },
    catalog: [{ name: "Red wallet", lines: ["12,000 IQD"] }, { name: "Old belt", lines: ["Sold out"], allSoldOut: true }],
    orderLink: "https://shop.example/w/botolio?t=Black%20bag",
    ownerDm: "Hello from us, see shop.example/list",
    profile: ["We sell bags", "The owner confirmed these facts:", "- No returns after 3 days"],
  };
  const input = (lang: (typeof CODES)[number], kind: SmartKind, more: Partial<SmartInput> = {}): SmartInput => ({
    kind,
    lang,
    brief: "Be warm. Delivery is free over 50,000 IQD.",
    facts,
    message: "نرخی چەندە؟",
    ...more,
  });
  const kinds: SmartKind[] = ["dm_first", "dm_followup", "public"];

  it("builds the same prompts", () => {
    expect(
      each((l) =>
        kinds.map((k) => ({
          system: buildSystem(input(l, k)),
          iraqNotice: buildSystem(input(l, k, { outside: false, aiNotice: true })),
          user: buildUser(input(l, k)),
        })),
      ),
    ).toMatchSnapshot();
    expect([
      buildUser(input("ckb", "dm_followup", { history: [{ from: "buyer", text: "slaw" }, { from: "shop", text: "silaw" }], viaVoice: true, playbook: ["buyers ask sizes"] }), "it was empty."),
      buildUser(input("ckb", "dm_followup", { message: "", shared: { kind: "image", sees: "a black bag" } })),
      buildUser(input("ckb", "dm_followup", { shared: { kind: "reel", own: false } })),
      buildUser(input("ckb", "dm_followup", { shared: { kind: "post", own: true, caption: "Only 9,000", postedAt: "2020-01-01" } })),
    ]).toMatchSnapshot();
  });

  it("gives the same verdicts", () => {
    const replies = [
      "", "M: 25,000 IQD", "M بە ٢٥٬٠٠٠ دینارە", "It is 99,000 IQD", "call 07501234567", "see https://evil.example", "@someone_here", "Order: https://shop.example/w/botolio?t=Black%20bag",
      "our list: shop.example/list", "fifty thousand", "خمسين الف", "پەنجا هەزار", "once on the dos un uma ein bir sei neuf", "uno de los colores", "cuesta cincuenta", "custa cinquenta", "५०",
      "x".repeat(150), "x".repeat(650), "x".repeat(750),
    ];
    const opts = (lang: (typeof CODES)[number], kind: SmartKind) => ({
      allowed: kind === "public" ? null : allowedNumbers(facts, "Delivery is free over 50,000 IQD."),
      orderLink: facts.orderLink,
      kind,
      lang,
      allowedWords: allowedWords(facts, "Delivery is free over 50,000 IQD."),
      ownerLinks: ["shop.example/list"],
    });
    expect(each((l) => kinds.map((k) => replies.map((r) => checkReply(r, opts(l, k)))))).toMatchSnapshot();
  });

  it("sends a good reply and drops a bad one the same way", async () => {
    for (const l of CODES) {
      const calls: unknown[] = [];
      const say = (text: string) => async (call: object) => {
        calls.push({ ...call, meter: undefined });
        return { data: { text, needsOwner: false, clear: l !== "ar" }, model: "m" };
      };
      const good = await smartReply(input(l, "dm_followup"), say("uno de los colores, M: 25,000 IQD"));
      const bad = await smartReply(input(l, "dm_followup"), say("99,000 IQD"));
      expect({ good, bad, calls }).toMatchSnapshot(l);
    }
  });

  it("rewrites a sample with the same instructions", async () => {
    const calls: unknown[] = [];
    const out = [];
    for (const l of CODES) {
      out.push(await varySample("Thank you 🌷", l, async (call) => (calls.push({ ...call, meter: undefined }), { text: "Thanks a lot 🌷" })));
    }
    expect({ out, calls }).toMatchSnapshot();
  });
});

describe("owner's own texts", () => {
  it("picks a rule text and fills an order notice", () => {
    const texts = { default: "D", ckb: "C", ar: "A", en: "E" };
    expect([each((l) => pickText(texts, l)), pickText(texts, null)]).toMatchSnapshot();
    const o: NoticeOrder = { id: "cmabc123xyz", customerName: "Aram", productName: "Hoodie", variantLabel: "M", amountMinor: 25000, deliveryFeeMinor: 5000, currency: "IQD", address: null, city: "erbil" };
    const templates = ["ar", "en", "en_US", "ckb", "ku", "es", "pt_BR", "tr", "fa"];
    expect(templates.map((t) => [t, noticeValues(["customer", "order", "product", "price", "total", "address", "city"], o, t)])).toMatchSnapshot();
  });
});
