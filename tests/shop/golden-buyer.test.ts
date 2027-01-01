import { beforeEach, describe, expect, it, vi } from "vitest";

// The buyer-side golden cases (tests/golden/cases.ts, BUYER_CASES) through the real pipeline and the real order collection, on a small
// database in memory. The model is not asked: each message's label and the details read from it are written in the case. The fake order
// row can be locked, so that messages sent at the same moment behave as they do in Postgres (a read without the lock sees the old row).

type Row = Record<string, unknown>;
type Job = { kind: string; messageId: string; payload: Row; old?: boolean };
const world = vi.hoisted(() => ({
  messages: new Map<string, Record<string, unknown>>(),
  products: [] as { id: string; active: boolean; name: string; photos: string[]; variants: { label: string; amountMinor: number; currency: string; inStock: boolean }[] }[],
  order: null as Record<string, unknown> | null,
  card: null as string | null,
  fromComment: false,
  stored: null as string | null,
  appLang: null as string | null,
  opens: false,
  jobs: [] as Job[],
  before: [] as Job[],
  details: {} as Record<string, unknown>,
  down: new Set<string>(),
  asked: 0,
  resting: false,
  others: [] as Record<string, unknown>[],
  hand: null as Date | null,
  lock: Promise.resolve() as Promise<void>,
}));

const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), update: f(), updateMany: f(), count: f(), findFirst: f(), findMany: f() },
    postAutomation: { findUnique: f(), count: f(), upsert: f() },
    automationTemplate: { findUnique: f() },
    threadPause: { count: f(), create: f(), findFirst: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f(), updateMany: f() },
    shopRule: { findMany: f() },
    ruleRun: { findMany: f(), create: f(), findUnique: f(), updateMany: f() },
    usage: { findMany: f() },
    telegramContact: { findUnique: f() },
    $transaction: f(),
    $queryRaw: f(),
  };
});

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2026-12-20") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob: vi.fn(async () => undefined) }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn(async () => null) }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
// The order is the case's own, unless the case wants the one the pipeline would open (`opens`).
vi.mock("@/lib/orders/auto", async (original) => {
  const real = await original<typeof import("@/lib/orders/auto")>();
  return {
    openOrder: vi.fn(async (...a: Parameters<typeof real.openOrder>) => {
      if (world.opens) world.order ??= { id: "o1", ...real.autoOrderData(...a) };
      return (world.order?.id as string) ?? null;
    }),
  };
});
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));
// The order collection's own model call: the details the case wrote for the message inside the prompt.
vi.mock("@/lib/ai/provider", () => ({
  completeJson: vi.fn(async (a: { user: string }) => {
    const text = a.user.split('"""')[1];
    world.asked++;
    if (world.down.has(text)) throw new Error("the model is down");
    return { data: world.details[text] ?? {} };
  }),
}));

import { smartTry } from "@/lib/shop/smart-glue";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { smartReply } from "@/lib/shop/smart";
import { formatMoney } from "@/lib/shop/money";
import { classifyByRules } from "@/lib/shop/classify-rules";
import { abroadWelcome } from "@/lib/telegram/profile";
import { ABROAD_GREETINGS, BUYER_CASES, type BuyerCase } from "../golden/cases";
import { messageTable, type Row as MessageRow } from "./buyer-media-fake";

const tick = () => new Promise((r) => setTimeout(r, 2));

const storeOf = (c: BuyerCase) => ({
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: !!c.aiReplies, defaultDm: null,
  defaultTemplateId: null, deliveryFeeMinor: c.delivery?.fee ?? null, deliveryCurrency: c.delivery?.currency ?? c.currency ?? "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region: c.outside ? "outside" : "IQ" },
});

function setUp(c: BuyerCase) {
  Object.assign(world, { down: new Set(), asked: 0, others: (c.others ?? []).map((o) => ({ ...o })), hand: c.hand ? new Date(Date.now() - 60_000) : null, resting: c.hand === "resting" });
  Object.assign(world, { messages: new Map(), jobs: [], details: {}, lock: Promise.resolve(), card: c.card ?? null, fromComment: !!c.fromComment, stored: c.stored ?? null, appLang: c.appLang ?? null, opens: !!c.opens });
  world.products = c.products.map((p) => ({ id: p.id, active: true, name: p.name, photos: [], variants: p.sizes.map(([label, inStock]) => ({ label, inStock, amountMinor: 25000, currency: c.currency ?? "IQD" })) }));
  world.order = c.order ? { id: "o1", ...c.order } : null;
  world.before = (c.sent ?? []).map((j) => ({ kind: j.kind, messageId: "sent", payload: j.before ? {} : { summary: !!j.summary }, old: !!j.before }));
  if (c.fromComment) world.messages.set("src1", { id: "src1", language: c.fromComment });
  c.turns.forEach((t, i) => {
    world.details[t.text] = t.details ?? {};
    if (t.down) world.down.add(t.text);
    world.messages.set(`m${i}`, {
      id: `m${i}`, storeId: "s1", platform: c.platform, direction: "INBOUND", outcome: null, authorId: "964750", authorHandle: "Buyer", parentCommentId: null, createdAt: new Date(),
      channelType: c.comment ? "COMMENT" : "DM", externalThreadId: c.comment ? "post1" : "964750", externalMessageId: `mid${i}`, content: t.text, store: storeOf(c),
      reasoning: null, outcomeReason: null, transcript: null, boundProductId: t.product ?? null,
    });
    if (t.media) read(c, `m${i}`, t.media);
  });
  if (c.turns.some((t) => t.media)) useTable();
}

/** What the webhook leaves in the row after reading a shared post or picture (buyer-media.ts). */
function read(c: BuyerCase, id: string, m: NonNullable<BuyerCase["turns"][number]["media"]>) {
  const { productId, daysOld, ...stored } = m;
  const postedAt = daysOld === undefined ? undefined : new Date(Date.now() - daysOld * 86_400_000).toISOString();
  Object.assign(world.messages.get(id)!, { transcript: JSON.stringify({ v: 1, state: "done", ...stored, postedAt }), boundProductId: productId ?? null });
}

/** With media, who answers for whom is decided against rows, so the message table answers for real. */
function useTable() {
  const table = messageTable([...world.messages.values()] as MessageRow[]);
  db.conversationMessage.findFirst.mockImplementation(table.findFirst);
  db.conversationMessage.findMany.mockImplementation(table.findMany);
  db.conversationMessage.updateMany.mockImplementation(table.updateMany);
}

/** The smart reply through the real prompt and checks, with the case's scripted answers in place of the model. */
function writer(c: BuyerCase, told: string[]) {
  const answers = [...c.writes!];
  vi.mocked(smartTry).mockImplementation(async (ctx) => {
    const price = c.currency ? formatMoney(25000, c.currency, ctx.lang) : "25,000 IQD";
    const card = (p: (typeof world.products)[number]) => ({ name: p.name, lines: p.variants.map((v) => `${v.label} ${price}`.trim()) });
    const facts = { shop: "Test shop", tagline: null, delivery: [], asked: null, catalog: world.products.map(card), orderLink: null };
    return smartReply({ kind: ctx.kind, lang: ctx.lang, tongue: ctx.tongue, brief: "", facts, message: ctx.message, history: [], shared: ctx.shared }, async (call) => {
      told.push(`${call.system}\n${call.user}`);
      return { data: { text: answers.shift(), needsOwner: false, clear: true }, model: "scripted" };
    });
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(smartTry).mockResolvedValue(null);
  db.conversationMessage.findUnique.mockImplementation(async (a: { where: { id: string } }) => world.messages.get(a.where.id) ?? null);
  db.conversationMessage.update.mockImplementation(async (a: { where: { id: string }; data: Row }) => void Object.assign(world.messages.get(a.where.id)!, a.data));
  db.conversationMessage.count.mockResolvedValue(0);
  // The buyer's earlier message, for the language it was stored in.
  db.conversationMessage.findFirst.mockImplementation(async (a: { where: { language?: unknown } }) => (a.where.language && world.stored ? { language: world.stored } : null));
  db.postAutomation.findUnique.mockImplementation(async () => ({ id: "pa", enabled: true, productId: world.card, templateId: null, postCreatedAt: new Date(), activeUntil: new Date(Date.now() + 86_400_000) }));
  db.postAutomation.count.mockResolvedValue(0);
  db.threadPause.count.mockImplementation(async () => (world.resting ? 1 : 0));
  db.threadPause.findFirst.mockImplementation(async () => (world.hand ? { createdAt: world.hand } : null));
  // The buyer's other unfinished orders stop collecting.
  db.order.updateMany.mockImplementation(async (a: { where: { id: string | { not: string }; note?: string | null }; data: Row }) => {
    // The buyer's wish, written on the note it was read with (orders/wish.ts).
    if (typeof a.where.id === "string") {
      if (world.order?.id !== a.where.id || (world.order.note ?? null) !== (a.where.note ?? null)) return { count: 0 };
      Object.assign(world.order, a.data);
      return { count: 1 };
    }
    const others = a.where.id.not;
    const hit = [world.order, ...world.others].filter((o): o is Row => !!o && o.id !== others && (o.collect === "ask" || o.collect === "confirm"));
    for (const o of hit) Object.assign(o, a.data);
    return { count: hit.length };
  });
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.create.mockImplementation(async (a: { data: Job }) => ({ id: `job${world.jobs.push(a.data)}` }));
  db.outboxJob.findFirst.mockImplementation(async (a: { where: { kind?: string } }) => {
    // The newest answer sent in this chat, else the private reply that carried a card or an order comment.
    if (a.where.kind === "DM_ANSWER") return [...world.before, ...world.jobs].reverse().find((j) => j.kind === "DM_ANSWER") ?? null;
    return world.card || world.fromComment ? { messageId: "src1", updatedAt: new Date(Date.now() - 60_000), message: { boundProductId: world.card } } : null;
  });
  // Asked with a date: the answers sent since then (those of this run). Asked for both kinds: what this buyer was sent, newest first.
  db.outboxJob.findMany.mockImplementation(async (a: { where: { kind?: unknown; createdAt?: unknown } }) => {
    if (typeof a.where.kind === "object") return [...world.before, ...world.jobs].filter((j) => j.kind === "DM_ANSWER" || j.kind === "PRIVATE_REPLY").reverse();
    // What was queued since the owner's hand answer: the case's `before` messages were, its other ones came earlier.
    return a.where.kind === "DM_ANSWER" && a.where.createdAt ? [...world.before.filter((j) => j.old), ...world.jobs].filter((j) => j.kind === "DM_ANSWER") : [];
  });
  db.product.findMany.mockImplementation(async () => world.products.map((p) => ({ id: p.id, name: p.name })));
  db.product.findUnique.mockImplementation(async (a: { where: { id: string } }) => world.products.find((p) => p.id === a.where.id) ?? null);
  db.product.findFirst.mockImplementation(async (a: { where: { id: { not: string } } }) => {
    const p = world.products.find((x) => x.id !== a.where.id.not && x.variants.some((y) => y.inStock));
    return p ? { ...p, variants: p.variants.filter((y) => y.inStock) } : null;
  });
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockImplementation(async (a: { where: { collect?: unknown } }) => {
    // collect null: the order opened from a comment. Otherwise: the one whose details are being collected, the case's own first.
    const open = (o: Row) => o.status !== "CANCELLED" && (o.collect === "ask" || o.collect === "confirm");
    const o = a.where.collect === null ? (world.order?.collect === null ? world.order : null) : [world.order, ...world.others].find((x): x is Row => !!x && open(x as Row));
    return o ? { ...o } : null;
  });
  db.order.findUnique.mockImplementation(async () => {
    const copy = world.order ? { ...world.order } : null;
    await tick();
    return copy;
  });
  db.order.update.mockImplementation(async (a: { data: Row }) => {
    await tick();
    Object.assign(world.order!, a.data);
    return world.order;
  });
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
    let release = () => {};
    const tx = {
      ...db,
      $queryRaw: async (sql: TemplateStringsArray) => {
        if (!sql.join("?").includes('FROM "Order" WHERE "id" = ? FOR UPDATE')) return [];
        const before = world.lock;
        world.lock = new Promise<void>((r) => (release = r));
        await before;
        return [];
      },
    };
    try {
      return await fn(tx);
    } finally {
      release();
    }
  });
  db.shopRule.findMany.mockResolvedValue([]);
  db.conversationMessage.findMany.mockResolvedValue([]);
  db.ruleRun.findMany.mockResolvedValue([]);
  db.usage.findMany.mockResolvedValue([]);
  db.telegramContact.findUnique.mockImplementation(async () => (world.appLang ? { lang: world.appLang } : null));
});

const textOf = (j: Job) => (j.payload.message as { text?: string } | undefined)?.text ?? (j.payload.text as string | undefined) ?? "";

async function run(c: BuyerCase) {
  setUp(c);
  vi.stubEnv("BUYER_MEDIA", c.turns.some((t) => t.media) ? "1" : "0");
  const told: string[] = [];
  if (c.writes) writer(c, told);
  const classify = (async (text: string, ctx: { outside?: boolean }) => {
    const quick = c.rules ? classifyByRules(text, ctx.outside) : null;
    if (quick) return quick;
    // A Telegram command is labelled by the sentence that stands for it, which no case writes out.
    const t = c.turns.find((x) => x.text === text) ?? c.turns[0];
    return { type: t.type, intent: t.intent ?? "none", language: t.language, tongue: t.tongue, confidence: 0.9 };
  }) as unknown as Classify;
  const send = (i: number) => processMessage(`m${i}`, { classify, payload: c.turns[i].tap ?? null });
  if (c.inOrder) for (const i of c.turns.keys()) await send(i);
  else await Promise.all(c.turns.map((_, i) => send(i)));
  return {
    said: world.jobs.filter((j) => j.kind !== "DM_FOLLOWUP").map(textOf).join("\n"),
    reason: world.messages.get("m0")!.outcomeReason,
    nudge: world.jobs.some((j) => j.kind === "DM_FOLLOWUP"),
    answered: new Set(world.jobs.filter((j) => j.kind === "DM_ANSWER").map((j) => j.messageId)).size,
    told: told.join("\n"),
  };
}

describe("golden buyer conversations", () => {
  for (const c of BUYER_CASES) {
    it(c.name, async () => {
      const r = await run(c);
      for (const re of c.expect.says ?? []) expect(r.said).toMatch(re);
      for (const re of c.expect.neverSays ?? []) expect(r.said).not.toMatch(re);
      if (c.expect.reason !== undefined) expect(r.reason).toBe(c.expect.reason);
      if (c.expect.smart) expect(vi.mocked(smartTry).mock.calls[0]?.[0].lang).toBe(c.expect.smart);
      if (c.expect.tongue) expect(vi.mocked(smartTry).mock.calls[0]?.[0].tongue).toBe(c.expect.tongue);
      // A language that was never written is as good as none.
      if (c.expect.language !== undefined) expect(world.messages.get("m0")!.language ?? null).toBe(c.expect.language);
      if (c.expect.note) expect(world.order?.note).toMatch(c.expect.note);
      if (c.expect.order) expect(world.order).toMatchObject(c.expect.order);
      if (c.expect.others) expect(world.others).toMatchObject(c.expect.others);
      if (c.expect.asked !== undefined) expect(world.asked).toBe(c.expect.asked);
      if (c.expect.nudge !== undefined) expect(r.nudge).toBe(c.expect.nudge);
      for (const re of c.expect.told ?? []) expect(r.told).toMatch(re);
      if (c.expect.noOrder) expect(world.order).toBeNull();
      if (c.expect.times) expect(r.said.match(c.expect.times[0]) ?? []).toHaveLength(c.expect.times[1]);
      // One answer for one thought.
      if (c.turns.some((t) => t.media)) expect(r.answered).toBeLessThanOrEqual(1);
    });
  }

  it.each(ABROAD_GREETINGS)("greeting abroad in $lang", ({ lang, says, neverSays }) => {
    expect(abroadWelcome("Nawa", lang)).toMatch(says);
    expect(abroadWelcome("Nawa", lang)).not.toMatch(neverSays);
  });

  it("each has its own name", () => {
    expect(new Set(BUYER_CASES.map((c) => c.name)).size).toBe(BUYER_CASES.length);
  });
});

// C3: only words that can only be Arabic or English turn the Sorani default; Kurdish and unclear short words keep it.
describe("the language of a new buyer's short first message", () => {
  const first = async (text: string, language: BuyerCase["turns"][number]["language"]) => {
    await run({ name: "x", platform: "WHATSAPP", aiReplies: true, products: [], turns: [{ text, type: "OTHER", language }], expect: {} });
    return vi.mocked(smartTry).mock.calls[0]?.[0].lang;
  };

  it.each(["مرحبا", "بيش؟", "بكم", "شكد", "السعر", "كم السعر؟", "اهلا", "هلا عيني", "شلونكم", "كم سعره؟", "أريد", "مهتم", "التفاصيل"])("Arabic opener %s is answered in Arabic", async (t) => {
    expect(await first(t, "ar")).toBe("ar");
  });
  it.each(["price", "Price?", "how much?"])("English opener %s is answered in English", async (t) => {
    expect(await first(t, "en")).toBe("en");
  });
  it.each(["سڵاو", "چەندە؟", "بە چەندە", "نرخ؟"])("Sorani %s stays Sorani", async (t) => {
    expect(await first(t, "ckb")).toBe("ckb");
  });
  it.each(["سلاڤ", "بها چەندە", "چ قاسە"])("Badini %s keeps the Sorani default", async (t) => {
    expect(await first(t, "kmr")).toBe("ckb");
  });
  // "سعر" alone is written by Kurdish buyers too.
  it.each(["هلو", "ok", "؟؟", "XL", "hi", "سعر", "سعر؟"])("the unclear %s keeps the Sorani default, whatever the model guessed", async (t) => {
    expect(await first(t, "en")).toBe("ckb");
  });
});

// The order step's locked transaction can fail (no free connection, timed out). A tapped Confirm button's payload is not stored,
// so the step is done at once without the lock; only a database that is down leaves the message to the sweep.
describe("an order step whose transaction fails", () => {
  const tap: BuyerCase = {
    name: "x", platform: "WHATSAPP", products: [{ id: "p1", name: "Red dress", sizes: [["M", true]] }],
    order: { productId: "p1", customerName: "Ari", phone: "9647501234567", city: "erbil", address: "Ankawa", productName: "Red dress", variantLabel: "M", amountMinor: 25000, currency: "IQD", collect: "confirm" },
    turns: [{ text: "پشتڕاستکردنەوە", type: "OTHER", language: "ckb" }], expect: {},
  };
  const press = async (down = false) => {
    setUp(tap);
    if (down) db.order.update.mockRejectedValue(new Error("connection refused"));
    db.$transaction.mockRejectedValue(new Error("Transaction API error: Transaction already closed"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    return processMessage("m0", { payload: "gt:ok:ckb", classify: (async () => ({ type: "OTHER", intent: "none", language: "ckb", confidence: 0.9 })) as unknown as Classify });
  };

  it("still records the buyer's Confirm and answers", async () => {
    await press();
    expect(world.order).toMatchObject({ collect: "done" });
    expect(world.jobs.map(textOf).join("\n")).toMatch(/تۆمار کرا/);
    expect(world.messages.get("m0")!.outcome).toBe("AUTO_REPLIED");
  });

  it("leaves the message unanswered, for the sweep, when the database is down", async () => {
    await expect(press(true)).rejects.toThrow("connection refused");
    expect(world.messages.get("m0")!.outcome).toBeNull();
    expect(world.jobs).toEqual([]);
  });
});
