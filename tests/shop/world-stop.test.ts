// Outside Iraq people ask to be left alone in words no list can hold. The label (the model call made anyway) says so too, and it is
// then treated as a stop request. Where no label is asked the fixed list answers. A shop in Iraq keeps what it had.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Job = { id: string; kind: string; payload: Record<string, unknown> };
const world = vi.hoisted(() => ({ msg: null as Record<string, unknown> | null, jobs: [] as Job[], written: [] as Record<string, unknown>[], order: null as Record<string, unknown> | null, next: 0 }));

const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), update: f(), count: f(), findFirst: f() },
    threadPause: { count: f(), findFirst: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f(), updateMany: f() },
    postAutomation: { findUnique: f(), count: f() },
    automationTemplate: { findUnique: f() },
    tenant: { findUnique: f() },
  };
});
const openOrder = vi.hoisted(() => vi.fn(async () => null));
const smartTry = vi.hoisted(() => vi.fn(async () => null));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2026-12-29") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));

import { completeJson } from "@/lib/ai/provider";
import { CLASSIFY_SYSTEM, CLASSIFY_SYSTEM_OUTSIDE, parseClassification } from "@/lib/shop/classify";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { pickRule, type PickInput, type RuleRecord } from "@/lib/shop/rules/engine";
import { isStopRequest } from "@/lib/shop/rules/optout";
import { RuleSpec } from "@/lib/shop/rules/spec";
import { askedToStopShop } from "@/lib/whatsapp/stop";
import { isStopWord } from "@/lib/whatsapp/webhook";

const STOPS = [
  "ya no me manden mensajes porfa", "dejad de escribirme", "não quero mais receber mensagens", "arrêtez de m'envoyer des messages",
  "bitte keine Nachrichten mehr schicken", "non scrivetemi più", "bana mesaj atmayın artık", "please don't message me again",
];
const NEAR = [
  "Stop, wait", "don't send the red one", "no me mandes la talla M", "ya no me manden mensajes de la talla M, quiero la L",
  "non scrivetemi più tardi delle 9", "bitte schicken Sie keine Nachrichten nach 20 Uhr", "please don't send the red one again", "cancel my order",
];

describe("the fixed list, where no label is asked", () => {
  it.each(STOPS)("hears the whole phrase: %s", (text) => {
    expect(isStopWord(text, true)).toBe(true);
    expect(isStopRequest(text, true)).toBe(true);
  });
  it.each(NEAR)("does not take for it: %s", (text) => {
    expect(isStopWord(text, true)).toBe(false);
    expect(isStopRequest(text, true)).toBe(false);
  });
  it("in Iraq hears what it heard before", () => {
    for (const t of STOPS.filter((s) => !s.startsWith("please"))) expect(isStopWord(t), t).toBe(false);
    expect(isStopWord("please don't message me again")).toBe(false);
  });
});

describe("the label", () => {
  const read = (stop: unknown, outside: boolean) => parseClassification({ type: "OTHER", intent: "none", language: "en", confidence: 0.9, stop }, outside);
  it("carries a stop request outside Iraq only", () => {
    expect(read(true, true)?.stop).toBe(true);
    expect(read(false, true)).not.toHaveProperty("stop");
    expect(read("true", true)).not.toHaveProperty("stop");
    expect(read(true, false)).not.toHaveProperty("stop");
  });
  it("is asked for in the outside prompt only", () => {
    expect(CLASSIFY_SYSTEM_OUTSIDE).toContain('"stop"');
    expect(CLASSIFY_SYSTEM).not.toContain('"stop"');
  });
});

describe("send refusals", () => {
  beforeEach(() => db.tenant.findUnique.mockResolvedValue({ region: "outside" }));
  it("refuse a buyer whose newest message was labelled a stop request", async () => {
    expect(await askedToStopShop("t1", "lass mich in Ruhe mit euren Angeboten", "stop")).toBe(true);
    expect(await askedToStopShop("t1", "don't send the red one", "none")).toBe(false);
    expect(await askedToStopShop("t1", "don't send the red one", null)).toBe(false);
  });
});

describe("owner rules", () => {
  const spec = RuleSpec.parse({
    v: 1, name: "price", trigger: { channel: "dm", platforms: ["WHATSAPP"], keywords: { any: ["ruhe"] } },
    actions: [{ do: "reply", texts: { default: "Hello" } }], examples: [{ text: "ruhe", match: true }, { text: "hello", match: false }],
  });
  const rule: RuleRecord = { id: "r1", version: 1, priority: 100, createdAt: new Date(0), spec };
  const input = (stop: boolean): PickInput => ({
    channel: "dm", platform: "WHATSAPP", text: "lasst mich bitte in Ruhe", viaVoice: false, canPrivateReply: true, privateReplyUsed: false, limited: false,
    hasProductCard: false, orderInProgress: false, usage: {}, senderRepliesLastHour: 0, outside: true,
    c: { type: "OTHER", intent: "none", language: "en", tongue: "de", confidence: 0.9, ...(stop ? { stop: true } : {}) },
  });
  it("send nothing to a message labelled a stop request", () => {
    expect(pickRule(input(true), [rule]).reply).toBeNull();
    expect(pickRule(input(true), [rule]).trace[0].reasons).toContain("opt_out");
    expect(pickRule(input(false), [rule]).reply?.text).toBe("Hello");
  });
});

const store = (region: string) => ({
  id: "s1", tenantId: "t1", name: "Fern", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: true, autoHideSpam: false, aiReplies: true, defaultDm: "Default",
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "EUR", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: "w",
  tenant: { slug: "shop", whatsappNumber: null, region },
});
const chat = (content: string, over: Record<string, unknown> = {}) => ({
  id: "d1", storeId: "s1", platform: "WHATSAPP", direction: "INBOUND", outcome: null, authorId: "u1", authorHandle: "Ana", parentCommentId: null, createdAt: new Date(),
  channelType: "DM", externalThreadId: "u1", externalMessageId: "mid1", content, store: store("outside"), ...over,
});
const label = (over: Record<string, unknown>) => (async () => ({ type: "OTHER", intent: "none", language: "es", confidence: 0.9, ...over })) as unknown as Classify;
const dead: Classify = async () => null;
const last = () => world.written.at(-1)!;
const lamp = { id: "p1", active: true, name: "Lamp", photos: ["https://x/1.jpg"], variants: [{ label: "", amountMinor: 3000, currency: "EUR", inStock: true }] };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(world, { msg: null, jobs: [], written: [], order: null, next: 0 });
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: Record<string, unknown> }) => void world.written.push(a.data));
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.threadPause.count.mockResolvedValue(0);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.findFirst.mockResolvedValue(null);
  db.outboxJob.findMany.mockResolvedValue([]);
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string; payload: Record<string, unknown> } }) => {
    const job = { id: `job${++world.next}`, kind: a.data.kind, payload: a.data.payload };
    world.jobs.push(job);
    return { id: job.id };
  });
  db.product.findMany.mockResolvedValue([{ id: "p1", name: "Lamp" }]);
  db.product.findUnique.mockResolvedValue(lamp);
  db.product.findFirst.mockResolvedValue(null);
  db.order.findFirst.mockImplementation(async () => world.order);
  db.order.count.mockResolvedValue(0);
  db.postAutomation.findUnique.mockResolvedValue({ id: "pa", enabled: true, productId: "p1", templateId: null, postCreatedAt: new Date(), activeUntil: new Date(Date.now() + 86_400_000) });
  db.postAutomation.count.mockResolvedValue(0);
});

describe("the bot", () => {
  const silent = () => {
    expect(world.jobs).toEqual([]);
    expect(smartTry).not.toHaveBeenCalled();
    expect(openOrder).not.toHaveBeenCalled();
    expect(last()).toMatchObject({ outcome: "FLAGGED", outcomeReason: "needs_you" });
  };

  it("sends nothing after a labelled stop request, and remembers it on the message", async () => {
    world.msg = chat("lass mich mit der Lamp in Ruhe");
    await processMessage("d1", { classify: label({ language: "en", tongue: "de", stop: true }) });
    silent();
    expect(last()).toMatchObject({ intent: "stop", language: "de" });
  });

  it("only flags when the label says stop but the message is about an order or a product", async () => {
    for (const about of [{ type: "ORDER" }, { type: "QUESTION", intent: "size_colour" }, { type: "OTHER", intent: "delivery" }, { type: "NEGOTIATION" }]) {
      vi.clearAllMocks();
      world.written = [];
      world.msg = chat("no me mandes la Lamp roja");
      await processMessage("d1", { classify: label({ ...about, stop: true }) });
      silent();
      expect(last().intent, JSON.stringify(about)).not.toBe("stop");
    }
  });

  it("answers as before without the stop label", async () => {
    world.msg = chat("Lamp?");
    await processMessage("d1", { classify: label({ type: "QUESTION", intent: "price" }) });
    expect(world.jobs.map((j) => j.kind)).toContain("DM_ANSWER");
  });

  it("hears a whole stop phrase when the model is away", async () => {
    world.msg = chat("ya no me manden mensajes porfa");
    await processMessage("d1", { classify: dead });
    silent();
    expect(last().intent).toBe("stop");
  });

  it("does not take it for an answer to the order it is collecting", async () => {
    world.order = { id: "o1", productId: "p1", customerName: null, phone: null, city: null, address: null, productName: "Lamp", variantLabel: "", amountMinor: 3000, currency: "EUR", collect: "confirm" };
    world.msg = chat("dejad de escribirme");
    await processMessage("d1", { classify: label({ stop: true }) });
    silent();
    expect(completeJson).not.toHaveBeenCalled();
    expect(db.order.update).not.toHaveBeenCalled();
  });

  it("answers no comment that asks to stop: no reply, no like, no order", async () => {
    world.msg = chat("non scrivetemi più", { channelType: "COMMENT", platform: "META_FACEBOOK", externalThreadId: "post1", externalMessageId: "c1" });
    await processMessage("d1", { classify: label({ type: "ORDER", language: "en", tongue: "it", stop: true }) });
    silent();
    expect(last().intent).toBe("stop");
  });

  it("keeps the mark on a message that waited while the bot rested", async () => {
    world.msg = chat("lasst mich in Ruhe");
    await processMessage("d1", { late: true, classify: label({ language: "en", tongue: "de", stop: true }) });
    expect(world.jobs).toEqual([]);
    expect(last()).toMatchObject({ outcome: "SKIPPED", intent: "stop" });
  });

  it("in Iraq does not look at the list", async () => {
    world.msg = chat("dejad de escribirme", { store: store("iraq") });
    await processMessage("d1", { classify: dead });
    expect(last().intent ?? null).toBeNull();
  });
});
