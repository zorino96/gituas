import { beforeEach, describe, expect, it, vi } from "vitest";

// A Telegram DM run through processMessage with a fake database (the shape of tests/shop/pipeline.test.ts). What is pinned:
// a Telegram chat reaches no WhatsApp-only or Meta-only branch, answers the chat id, honours the 30-minute rest and the daily cap,
// ends on the owner's pile like Messenger does, asks for no owner rule, and the WhatsApp and Messenger branches stay their own.

type Job = { id: string; kind: string; messageId: string; payload: Record<string, unknown>; recipientId: string | null };
const world = vi.hoisted(() => ({
  msg: null as Record<string, unknown> | null,
  jobs: [] as Job[],
  outcomes: [] as { outcome: string; outcomeReason: string | null }[],
  products: [] as { id: string; active: boolean; name: string; photos: string[]; variants: { label: string; amountMinor: number; currency: string; inStock: boolean }[] }[],
  bound: false,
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
const ownerRuleSpy = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2026-12-20") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn(async () => null) }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/shop/rules/pipeline-hook", async (orig) => {
  const real = await orig<typeof import("@/lib/shop/rules/pipeline-hook")>();
  return { ...real, ownerRule: ownerRuleSpy };
});

import { NO_RULE } from "@/lib/shop/rules/pipeline-hook";
import { smartTry } from "@/lib/shop/smart-glue";
import { processMessage, type Classify } from "@/lib/shop/pipeline";

const v = (label: string, inStock: boolean) => ({ label, amountMinor: 25000, currency: "IQD", inStock });
const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: true, defaultDm: "Default DM from the shop",
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region: "IQ" },
};
// A Telegram private chat: the sender and the thread are the chat id; the message id is "chatId:message_id".
const chat = (platform: string, content: string, over: Record<string, unknown> = {}) => ({
  id: "d1", storeId: "s1", platform, direction: "INBOUND", outcome: null, authorId: "777", authorHandle: "Ali", parentCommentId: null, createdAt: new Date(),
  channelType: "DM", externalThreadId: "777", externalMessageId: platform === "TELEGRAM" ? "777:5" : "mid1", content, store: { ...store, ...over },
});
const labelled = (type: string, intent: string): Classify => (async () => ({ type, intent, language: "en", confidence: 0.9 })) as unknown as Classify;
const kinds = () => world.jobs.map((j) => j.kind);
const jobOf = (kind: string) => world.jobs.find((j) => j.kind === kind);
const textOf = (j?: Job) => ((j?.payload.message as { text?: string } | undefined)?.text ?? (j?.payload.text as string | undefined));
const lastOutcome = () => world.outcomes.at(-1);
const dress = (variants: ReturnType<typeof v>[]) => ({ id: "p1", active: true, name: "Red dress", photos: [], variants });
const scarf = { id: "p2", active: true, name: "Blue scarf", photos: [], variants: [v("", true)] };
const smartSays = (text: string, needsOwner = false) => vi.mocked(smartTry).mockResolvedValue({ text, needsOwner, unclear: false, model: "m" });

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(world, { msg: null, jobs: [], outcomes: [], products: [], bound: false, next: 0 });
  ownerRuleSpy.mockResolvedValue(NO_RULE);
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null } }) => void world.outcomes.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason }));
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.threadPause.count.mockResolvedValue(0);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string; messageId: string; payload: Record<string, unknown>; recipientId?: string | null } }) => {
    const job = { id: `job${++world.next}`, kind: a.data.kind, messageId: a.data.messageId, payload: a.data.payload, recipientId: a.data.recipientId ?? null };
    world.jobs.push(job);
    return { id: job.id };
  });
  // boundProduct's lookup of the card we sent this buyer (Messenger/Instagram way): only when the test says a product is bound.
  db.outboxJob.findFirst.mockImplementation(async () => (world.bound ? { message: { boundProductId: "p1" } } : null));
  db.outboxJob.findMany.mockImplementation(async (a: { where: { messageId: string; kind: { in: string[] } } }) => world.jobs.filter((j) => j.messageId === a.where.messageId && a.where.kind.in.includes(j.kind)));
  db.product.findMany.mockImplementation(async () => world.products.map((p) => ({ id: p.id, name: p.name })));
  db.product.findUnique.mockImplementation(async (a: { where: { id: string } }) => world.products.find((p) => p.id === a.where.id) ?? null);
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

describe("a Telegram DM", () => {
  it("is answered in the same chat: one DM_ANSWER to the chat id, no comment or private-reply job", async () => {
    world.msg = chat("TELEGRAM", "How much is delivery to Erbil?");
    smartSays("Delivery to Erbil is 5,000 IQD.");
    await processMessage("d1", { classify: labelled("QUESTION", "delivery") });
    const answer = jobOf("DM_ANSWER");
    expect(textOf(answer)).toBe("Delivery to Erbil is 5,000 IQD.");
    expect(answer?.recipientId).toBe("777");
    expect(answer?.payload.recipientId).toBe("777");
    expect(kinds()).not.toContain("PRIVATE_REPLY");
    expect(kinds()).not.toContain("PUBLIC_REPLY");
    expect(kinds()).not.toContain("LIKE_COMMENT");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    // the job is run at once, like every other platform's
    expect(runJob).toHaveBeenCalledWith(answer?.id, { immediate: true });
  });

  it("asks the AI with the chat id as the sender and gets no WhatsApp link (Telegram has no product card to bind)", async () => {
    world.msg = chat("TELEGRAM", "hello?");
    smartSays("Hi, how can I help?");
    await processMessage("d1", { classify: labelled("QUESTION", "other") });
    const ctx = vi.mocked(smartTry).mock.calls[0]?.[0];
    expect(ctx?.senderId).toBe("777");
    expect(ctx?.waLink).toBeNull();
  });

  it("asks for no owner rule (rules name Facebook, Instagram and WhatsApp only), while the other platforms still do", async () => {
    smartSays("ok");
    for (const platform of ["TELEGRAM", "WHATSAPP", "META_FACEBOOK", "META_INSTAGRAM"]) {
      ownerRuleSpy.mockClear();
      world.jobs = [];
      world.msg = chat(platform, "price?");
      await processMessage("d1", { classify: labelled("QUESTION", "price") });
      expect(ownerRuleSpy).toHaveBeenCalledTimes(platform === "TELEGRAM" ? 0 : 1);
      if (platform !== "TELEGRAM") expect(ownerRuleSpy.mock.calls[0][0].platform).toBe(platform);
    }
  });

  it("a chat resting after the owner's answer is skipped, looked up under platform TELEGRAM and the chat id", async () => {
    db.threadPause.count.mockResolvedValue(1);
    world.msg = chat("TELEGRAM", "still there?");
    await processMessage("d1", { classify: labelled("QUESTION", "other") });
    expect(db.threadPause.count.mock.calls[0][0].where).toMatchObject({ tenantId: "t1", platform: "TELEGRAM", threadKey: "777" });
    expect(lastOutcome()).toEqual({ outcome: "SKIPPED", outcomeReason: "thread_paused" });
    expect(world.jobs).toHaveLength(0);
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("stops at the daily cap like any chat", async () => {
    db.outboxJob.count.mockResolvedValue(10_000);
    world.msg = chat("TELEGRAM", "price?");
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(lastOutcome()).toEqual({ outcome: "SKIPPED", outcomeReason: "daily_cap" });
    expect(world.jobs).toHaveLength(0);
  });

  it("is skipped when the shop's bot is off, and when the shop is paused", async () => {
    world.msg = chat("TELEGRAM", "price?", { automationEnabled: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(lastOutcome()).toEqual({ outcome: "SKIPPED", outcomeReason: "store_off" });
    world.outcomes = [];
    world.msg = chat("TELEGRAM", "price?", { pausedReason: "token" });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(lastOutcome()).toEqual({ outcome: "SKIPPED", outcomeReason: "store_paused" });
  });

  it("a message the assistant hands to the owner lands on the pile, the buyer still gets its one answer", async () => {
    world.msg = chat("TELEGRAM", "can I get 20% off?");
    smartSays("Let me ask the owner and come back to you.", true);
    await processMessage("d1", { classify: labelled("NEGOTIATION", "price") });
    expect(world.jobs.filter((j) => j.kind === "DM_ANSWER")).toHaveLength(1);
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
  });

  it("sold out ends exactly as it does on Messenger: the owner's pile, no extra message to the buyer", async () => {
    const run = async (platform: string) => {
      world.jobs = [];
      world.outcomes = [];
      world.bound = true;
      world.products = [dress([v("M", true), v("L", false)]), scarf];
      world.msg = chat(platform, "Red dress in L please");
      smartSays("Sorry, L is not available now. M is.");
      await processMessage("d1", { classify: labelled("QUESTION", "availability") });
      return { outcome: lastOutcome(), kinds: kinds(), text: textOf(jobOf("DM_ANSWER")) };
    };
    const tg = await run("TELEGRAM");
    const fb = await run("META_FACEBOOK");
    expect(tg.outcome).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
    expect(tg).toEqual(fb);
  });

  it("a fully sold-out product gets the 'also have' line and goes to the owner's pile", async () => {
    world.bound = true;
    world.products = [dress([v("M", false), v("L", false)]), scarf];
    world.msg = chat("TELEGRAM", "Is the Red dress available?", { aiReplies: false });
    await processMessage("d1", { classify: labelled("QUESTION", "availability") });
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Blue scarf");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
  });

  it("a plain /start (no AI answer, no label) is settled like a Messenger greeting: no crash, no WhatsApp or comment job", async () => {
    const run = async (platform: string) => {
      world.jobs = [];
      world.outcomes = [];
      world.msg = chat(platform, "/start", { aiReplies: false });
      await processMessage("d1", { classify: labelled("OTHER", "none") });
      return { outcome: lastOutcome(), kinds: kinds() };
    };
    const tg = await run("TELEGRAM");
    expect(tg).toEqual(await run("META_FACEBOOK"));
    expect(tg.kinds).not.toContain("PRIVATE_REPLY");
  });

  it("is never re-processed once settled, and an owner's own message is never answered", async () => {
    world.msg = { ...chat("TELEGRAM", "hi"), outcome: "AUTO_REPLIED" };
    await processMessage("d1", { classify: labelled("QUESTION", "other") });
    world.msg = { ...chat("TELEGRAM", "hi"), direction: "OUTBOUND" };
    await processMessage("d1", { classify: labelled("QUESTION", "other") });
    expect(world.jobs).toHaveLength(0);
    expect(world.outcomes).toHaveLength(0);
  });
});

describe("the other platforms keep their own branches", () => {
  it("WhatsApp finds the product in the message and its own history (platform WHATSAPP), never through a private-reply card", async () => {
    world.products = [dress([v("M", true)])];
    world.msg = chat("WHATSAPP", "Red dress, how much?", { aiReplies: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(db.product.findMany).toHaveBeenCalled();
    expect(db.outboxJob.findFirst).not.toHaveBeenCalled();
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Red dress");
    expect(db.threadPause.count.mock.calls[0][0].where).toMatchObject({ platform: "WHATSAPP", threadKey: "777" });
  });

  it("WhatsApp reads its history by platform WHATSAPP when the message names no product", async () => {
    world.products = [dress([v("M", true)])];
    world.msg = chat("WHATSAPP", "and the price?", { aiReplies: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(db.conversationMessage.findFirst.mock.calls[0][0].where).toMatchObject({ platform: "WHATSAPP", authorId: "777" });
  });

  it.each(["META_FACEBOOK", "META_INSTAGRAM"])("%s binds the product through the private-reply card we sent, not through the message text", async (platform) => {
    world.bound = true;
    world.products = [dress([v("M", true)])];
    world.msg = chat(platform, "price?", { aiReplies: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(db.outboxJob.findFirst.mock.calls[0][0].where).toMatchObject({ kind: "PRIVATE_REPLY", recipientId: "777" });
    expect(db.product.findMany).not.toHaveBeenCalled();
    expect(db.threadPause.count.mock.calls[0][0].where).toMatchObject({ platform, threadKey: "777" });
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Red dress");
  });
});
