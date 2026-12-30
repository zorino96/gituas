import { beforeEach, describe, expect, it, vi } from "vitest";

// The true reason of an unanswered message. When the AI is used up, a message that would otherwise say "no product card" says
// ai_limit; every other reason stays. And the nudge for the notice (billing/ai-room) can never stop an answer.

type Job = { id: string; kind: string };
const world = vi.hoisted(() => ({
  msg: null as Record<string, unknown> | null,
  jobs: [] as Job[],
  outcomes: [] as { outcome: string; outcomeReason: string | null }[],
  products: [] as { id: string; active: boolean; name: string; photos: string[]; variants: { label: string; amountMinor: number; currency: string; inStock: boolean }[] }[],
  essentialOpen: true,
  next: 0,
}));
const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), update: f(), count: f(), findFirst: f() },
    postAutomation: { findUnique: f(), count: f(), upsert: f() },
    automationTemplate: { findUnique: f() },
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
const smartTry = vi.hoisted(() => vi.fn());
const smartShortage = vi.hoisted(() => vi.fn());
const noteAiRoom = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2026-12-25") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry }));
vi.mock("@/lib/shop/smart-room", () => ({ smartShortage }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 100, essentialOpen: world.essentialOpen })) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/billing/ai-room", () => ({ noteAiRoom }));

import { processMessage, type Classify } from "@/lib/shop/pipeline";

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: true, defaultDm: null,
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region: "IQ" },
};
const chat = (content: string, over: Record<string, unknown> = {}) => ({
  id: "d1", storeId: "s1", platform: "WHATSAPP", direction: "INBOUND", outcome: null, authorId: "u1", authorHandle: "Ali", parentCommentId: null, createdAt: new Date(),
  channelType: "DM", externalThreadId: "u1", externalMessageId: "mid1", content, store: { ...store, ...over },
});
const comment = (content: string) => ({ ...chat(content), id: "m1", platform: "META_FACEBOOK", channelType: "COMMENT", externalThreadId: "post1", externalMessageId: "c1" });
const labelled = (type: string, intent: string, confidence = 0.9): Classify => (async () => ({ type, intent, language: "en", confidence })) as unknown as Classify;
const unlabelled: Classify = async () => null;
const reason = () => world.outcomes.at(-1)?.outcomeReason;
const dress = (inStock: boolean) => ({ id: "p1", active: true, name: "Red dress", photos: [], variants: [{ label: "M", amountMinor: 25000, currency: "IQD", inStock }] });
const run = (msg: Record<string, unknown>, classify: Classify) => {
  world.msg = msg;
  return processMessage(msg.id as string, { classify });
};
const noted = () => noteAiRoom.mock.calls.at(-1);

function fakeDb() {
  Object.assign(world, { msg: null, jobs: [], outcomes: [], products: [], essentialOpen: true, next: 0 });
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null } }) => void world.outcomes.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason }));
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.postAutomation.findUnique.mockResolvedValue({ productId: null, templateId: null, enabled: true, activeUntil: new Date(Date.now() + 86_400_000), postCreatedAt: new Date() });
  db.postAutomation.count.mockResolvedValue(0);
  db.threadPause.count.mockResolvedValue(0);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string } }) => {
    const job = { id: `job${++world.next}`, kind: a.data.kind };
    world.jobs.push(job);
    return { id: job.id };
  });
  db.outboxJob.findFirst.mockResolvedValue(null);
  db.product.findMany.mockImplementation(async () => world.products.map((p) => ({ id: p.id, name: p.name })));
  db.product.findUnique.mockImplementation(async (a: { where: { id: string } }) => world.products.find((p) => p.id === a.where.id) ?? null);
  db.product.findFirst.mockResolvedValue(null);
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockResolvedValue(null);
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb();
  smartTry.mockResolvedValue(null);
  smartShortage.mockResolvedValue(null);
  runJob.mockResolvedValue(undefined);
});

describe("a chat the AI would have answered", () => {
  it.each(["trial_over", "count", "allowance"])("says ai_limit instead of 'no product card' when the shortage is %s", async (why) => {
    smartShortage.mockResolvedValue(why);
    await run(chat("do you have something for a wedding"), labelled("QUESTION", "none"));
    expect(world.outcomes.at(-1)).toEqual({ outcome: "FLAGGED", outcomeReason: "ai_limit" });
    expect(noted()).toEqual(["t1", { short: true }]);
  });

  it("stays 'no_product' when the AI is not used up and only the writing failed", async () => {
    await run(chat("do you have something for a wedding"), labelled("QUESTION", "none"));
    expect(reason()).toBe("no_product");
    expect(noted()).toEqual(["t1", { short: false }]);
  });

  it("does not ask for a shortage when AI replies are off, but still nudges the notice", async () => {
    smartShortage.mockResolvedValue("allowance");
    await run(chat("do you have something for a wedding", { aiReplies: false }), labelled("QUESTION", "none"));
    expect(smartShortage).not.toHaveBeenCalled();
    expect(reason()).toBe("no_product");
    expect(noted()).toEqual(["t1", { short: false }]);
  });

  it("keeps the fixed answer of a product card unflagged, and tells the notice", async () => {
    world.products = [dress(true)];
    smartShortage.mockResolvedValue("allowance");
    await run(chat("how much is the Red dress"), labelled("QUESTION", "price"));
    expect(world.outcomes.at(-1)).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(noted()).toEqual(["t1", { short: true }]);
  });

  it("never replaces needs_you, complaint or a sold-out flag", async () => {
    world.products = [dress(true)];
    smartShortage.mockResolvedValue("allowance");
    await run(chat("where is the Red dress made"), labelled("QUESTION", "hours"));
    expect(reason()).toBe("needs_you");
    await run(chat("this is very bad"), labelled("COMPLAINT", "none"));
    expect(reason()).toBe("complaint");
    world.products = [dress(false)];
    await run(chat("Red dress?"), labelled("QUESTION", "availability"));
    expect(reason()).toBe("needs_you");
  });
});

describe("a message that could not be labelled", () => {
  it("says ai_limit when the AI is used up, with or without a product card", async () => {
    world.essentialOpen = false;
    await run(chat("something long"), unlabelled);
    expect(reason()).toBe("ai_limit");
    expect(noted()).toEqual(["t1", { short: true }]);
    world.products = [dress(true)];
    await run(chat("Red dress something long"), unlabelled);
    expect(reason()).toBe("ai_limit");
  });

  it("while the AI is open (the allowance, or else a balance) the message is read again, not given up", async () => {
    await run(chat("something long"), unlabelled);
    expect(reason()).toBe("ai_wait_1");
    world.products = [dress(true)];
    await run(chat("Red dress something long"), unlabelled);
    expect(reason()).toBe("ai_wait_1");
    expect(noted()).toEqual(["t1", { short: false }]);
  });

  it("a comment says ai_limit too", async () => {
    world.essentialOpen = false;
    await run(comment("something long"), unlabelled);
    expect(reason()).toBe("ai_limit");
    expect(noted()).toEqual(["t1", { short: true }]);
  });

  it("a labelled comment on a post without a product card stays as it was: the AI would not have answered it either", async () => {
    world.essentialOpen = false;
    smartShortage.mockResolvedValue("allowance");
    await run(comment("how much"), labelled("QUESTION", "price"));
    expect(reason()).toBe("no_product");
    expect(smartTry).not.toHaveBeenCalled();
  });
});

describe("the nudge for the notice never stops an answer", () => {
  it("goes on when noteAiRoom throws", async () => {
    world.products = [dress(true)];
    noteAiRoom.mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(run(chat("how much is the Red dress"), labelled("QUESTION", "price"))).resolves.toBeUndefined();
    expect(runJob).toHaveBeenCalled();
    expect(world.outcomes).toHaveLength(1);
  });

  it("goes on when the module fails to load", async () => {
    vi.resetModules();
    vi.doMock("@/lib/billing/ai-room", () => {
      throw new Error("cannot load");
    });
    const fresh = await import("@/lib/shop/pipeline");
    world.products = [dress(true)];
    world.msg = chat("how much is the Red dress");
    await expect(fresh.processMessage("d1", { classify: labelled("QUESTION", "price") })).resolves.toBeUndefined();
    expect(runJob).toHaveBeenCalled();
    expect(world.outcomes).toHaveLength(1);
  });
});
