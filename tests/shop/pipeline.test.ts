import { beforeEach, describe, expect, it, vi } from "vitest";

// The pure helpers first, then a chat (WhatsApp, where the product is named in the message) run through processMessage with a
// fake database: what is pinned is that a buyer asking for something sold out lands on the owner's "needs you" pile, whatever the
// model said, and that the buyer gets no extra message for it. No model is called (the classifier is passed in, smartTry is a stub).

type Job = { id: string; kind: string; messageId: string; payload: Record<string, unknown> };
const world = vi.hoisted(() => ({
  msg: null as Record<string, unknown> | null,
  jobs: [] as Job[],
  outcomes: [] as { outcome: string; outcomeReason: string | null }[],
  products: [] as { id: string; active: boolean; name: string; photos: string[]; variants: { label: string; amountMinor: number; currency: string; inStock: boolean }[] }[],
  next: 0,
}));

const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), update: f(), count: f(), findFirst: f() },
    threadPause: { count: f(), create: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f() },
    shopRule: { findMany: f() },
    ruleRun: { findMany: f(), create: f(), findUnique: f(), updateMany: f() },
    usage: { findMany: f() },
  };
});
const runJob = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2026-10-19") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn(async () => null) }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));

import { smartTry } from "@/lib/shop/smart-glue";
import { fullySoldOut, jitterMs, processMessage, soldOutLabelIn, startOfShopDay, startOfUtcDay, type Classify } from "@/lib/shop/pipeline";

describe("pipeline helpers", () => {
  it("waits between 8 and 30 seconds", () => {
    expect(jitterMs(() => 0)).toBe(8_000);
    expect(jitterMs(() => 0.9999)).toBeLessThanOrEqual(30_000);
  });
  it("counts the day in UTC", () => {
    expect(startOfUtcDay(new Date("2026-10-01T23:30:00+03:00")).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    // A shop's day starts at midnight in Baghdad: 02:00 there is still the same day, 23:30 too.
    expect(startOfShopDay(new Date("2026-10-02T02:00:00+03:00")).toISOString()).toBe("2026-10-01T21:00:00.000Z");
    expect(startOfShopDay(new Date("2026-10-01T23:30:00+03:00")).toISOString()).toBe("2026-09-30T21:00:00.000Z");
  });
});

const v = (label: string, inStock: boolean) => ({ label, amountMinor: 25000, currency: "IQD", inStock });

describe("sold-out helpers", () => {
  it("a product is fully sold out only when it has variants and none is in stock", () => {
    expect(fullySoldOut({ name: "Dress", photos: [], variants: [v("M", false), v("L", false)] })).toBe(true);
    expect(fullySoldOut({ name: "Dress", photos: [], variants: [v("M", true), v("L", false)] })).toBe(false);
    expect(fullySoldOut({ name: "Dress", photos: [], variants: [] })).toBe(false);
    expect(fullySoldOut(null)).toBe(false);
  });

  it("finds a sold-out size the buyer names, as a whole word only", () => {
    const variants = [v("M", true), v("L", false), v("Dark blue", false)];
    expect(soldOutLabelIn("Is L available?", variants)).toBe("L");
    expect(soldOutLabelIn("I want the dark  BLUE one", variants)).toBe("Dark blue");
    expect(soldOutLabelIn("M please", variants)).toBeNull();
    expect(soldOutLabelIn("I'm looking for a gift, ill take two", [v("M", false), v("L", true)])).toBeNull();
    expect(soldOutLabelIn("", variants)).toBeNull();
  });

  it("never reads a label that is also in stock, or an empty label, as sold out", () => {
    expect(soldOutLabelIn("red please", [v("Red", false), v("red", true)])).toBeNull();
    expect(soldOutLabelIn("anything", [v("", false)])).toBeNull();
  });
});

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: false, defaultDm: "Default DM from the shop",
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region: "IQ" },
};
const chat = (content: string, over: Record<string, unknown> = {}) => ({
  id: "d1", storeId: "s1", platform: "WHATSAPP", direction: "INBOUND", outcome: null, authorId: "u1", authorHandle: "Ali", parentCommentId: null, createdAt: new Date(),
  channelType: "DM", externalThreadId: "u1", externalMessageId: "mid1", content, store: { ...store, ...over },
});
const labelled = (type: string, intent: string): Classify => (async () => ({ type, intent, language: "en", confidence: 0.9 })) as unknown as Classify;
const jobOf = (kind: string) => world.jobs.find((j) => j.kind === kind);
const textOf = (j?: Job) => ((j?.payload.message as { text?: string } | undefined)?.text ?? (j?.payload.text as string | undefined) ?? (j?.payload.fallbackText as string | undefined));
const lastOutcome = () => world.outcomes.at(-1);
const dress = (variants: ReturnType<typeof v>[]) => ({ id: "p1", active: true, name: "Red dress", photos: [], variants });
const scarf = { id: "p2", active: true, name: "Blue scarf", photos: [], variants: [v("", true)] };

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(world, { msg: null, jobs: [], outcomes: [], products: [], next: 0 });
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null } }) => void world.outcomes.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason }));
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.threadPause.count.mockResolvedValue(0);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string; messageId: string; payload: Record<string, unknown> } }) => {
    const job = { id: `job${++world.next}`, kind: a.data.kind, messageId: a.data.messageId, payload: a.data.payload };
    world.jobs.push(job);
    return { id: job.id };
  });
  db.outboxJob.findFirst.mockResolvedValue(null);
  db.outboxJob.findMany.mockImplementation(async (a: { where: { messageId: string; kind: { in: string[] } } }) => world.jobs.filter((j) => j.messageId === a.where.messageId && a.where.kind.in.includes(j.kind)));
  db.product.findMany.mockImplementation(async () => world.products.map((p) => ({ id: p.id, name: p.name })));
  db.product.findUnique.mockImplementation(async (a: { where: { id: string } }) => world.products.find((p) => p.id === a.where.id) ?? null);
  // The "also have" product: the first one in stock that is not the asked one, with its in-stock variants only.
  db.product.findFirst.mockImplementation(async (a: { where: { id: { not: string } } }) => {
    const p = world.products.find((x) => x.id !== a.where.id.not && x.variants.some((y) => y.inStock));
    return p ? { ...p, variants: p.variants.filter((y) => y.inStock) } : null;
  });
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockResolvedValue(null);
  db.shopRule.findMany.mockResolvedValue([]);
  db.ruleRun.findMany.mockResolvedValue([]);
  db.usage.findMany.mockResolvedValue([]);
  runJob.mockResolvedValue(undefined);
  vi.mocked(smartTry).mockResolvedValue(null);
});

describe("a buyer asks for something sold out", () => {
  it("fully sold-out product: the fixed answer gets the 'also have' line and the chat goes to the owner's pile", async () => {
    world.products = [dress([v("M", false), v("L", false)]), scarf];
    world.msg = chat("Is the Red dress available?");
    await processMessage("d1", { classify: labelled("QUESTION", "availability") });
    const answer = textOf(jobOf("DM_ANSWER"));
    expect(answer).toContain("We also have");
    expect(answer).toContain("Blue scarf");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
  });

  it("a size they name that is sold out puts the chat on the pile even when the model did not ask for the owner", async () => {
    world.products = [dress([v("M", true), v("L", false)]), scarf];
    world.msg = chat("Red dress in L please", { aiReplies: true });
    vi.mocked(smartTry).mockResolvedValue({ text: "Sorry, L is not available now. M is.", needsOwner: false, unclear: false, model: "m" });
    await processMessage("d1", { classify: labelled("QUESTION", "availability") });
    expect(textOf(jobOf("DM_ANSWER"))).toBe("Sorry, L is not available now. M is.");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
    // one answer only: nothing extra is sent to the buyer for the flag
    expect(world.jobs.filter((j) => j.kind === "DM_ANSWER")).toHaveLength(1);
  });

  it("a size that is in stock stays unflagged", async () => {
    world.products = [dress([v("M", true), v("L", false)]), scarf];
    world.msg = chat("Red dress in M please", { aiReplies: true });
    vi.mocked(smartTry).mockResolvedValue({ text: "Yes, M is available.", needsOwner: false, unclear: false, model: "m" });
    await processMessage("d1", { classify: labelled("QUESTION", "availability") });
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
  });

  it("the unclear pile is kept: a message the model could not understand stays 'unclear'", async () => {
    world.products = [dress([v("M", false)]), scarf];
    world.msg = chat("Red dress ???", { aiReplies: true });
    vi.mocked(smartTry).mockResolvedValue({ text: "Please say it again.", needsOwner: true, unclear: true, model: "m" });
    await processMessage("d1", { classify: labelled("QUESTION", "availability") });
    expect(lastOutcome()?.outcomeReason).toBe("unclear");
  });
});
