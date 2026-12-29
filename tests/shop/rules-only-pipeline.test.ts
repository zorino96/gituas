import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Store.rulesOnly: a shop whose automatic replies were off when a rule was confirmed. Only the owner's rules act; nothing of the
// shop's own goes out, and no model is asked about a message no rule could meet. A fake database, the real gate, policy, hook and
// engine, and a classifier passed in (no model).

type Job = { id: string; kind: string; messageId: string; status: string; payload: Record<string, unknown> };
const world = vi.hoisted(() => ({
  msg: null as Record<string, unknown> | null,
  jobs: [] as Job[],
  outcomes: [] as { outcome: string; outcomeReason: string | null; intent?: string | null }[],
  rules: [] as unknown[],
}));

const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), update: f(), count: f(), findFirst: f() },
    postAutomation: { findUnique: f(), count: f(), upsert: f() },
    threadPause: { count: f(), create: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    automationTemplate: { findUnique: f() },
    tenant: { findUnique: f() },
    order: { findFirst: f(), count: f() },
    shopRule: { findMany: f() },
    ruleRun: { findMany: f(), create: f(), findUnique: f(), updateMany: f() },
    usage: { findMany: f() },
  };
});
const slots = vi.hoisted(() => ({ takeDaily: vi.fn(), baghdadDay: vi.fn(() => "2026-12-29") }));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => slots);
vi.mock("@/lib/shop/outbox", () => ({ runJob: vi.fn() }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn(async () => null) }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ essentialOpen: false })) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));

import { openOrder } from "@/lib/orders/auto";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { smartTry } from "@/lib/shop/smart-glue";
import { addressRule, infoRule } from "./rules-fixtures";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const coat = { id: "p1", name: "Coat", photos: ["https://x/1.jpg"], active: true, variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] };

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", planPaidUntil: null, dailyCap: null, automationEnabled: true, rulesOnly: true, pausedReason: null,
  stopBefore: null, expiryDays: 30, fbPageId: null, igUserId: null, igUsername: null, likeComments: true, autoHideSpam: true, aiReplies: true,
  defaultDm: "Default DM from the shop", defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null,
  deliveryCityFees: null, waPhoneNumberId: null, tenant: { slug: "shop", whatsappNumber: null, region: null as string | null },
};
const abroad = { ...store, tenant: { ...store.tenant, region: "outside" } };
const aComment = (content = "info please", s = store) => ({
  id: "m1", storeId: "s1", platform: "META_FACEBOOK", direction: "INBOUND", channelType: "COMMENT", outcome: null, authorId: "u1", authorHandle: "Ali",
  parentCommentId: null, externalThreadId: "111_222", externalMessageId: "c1", content, createdAt: new Date(), store: s,
});
const aDm = (content: string, platform = "WHATSAPP", s = store) => ({
  id: "m1", storeId: "s1", platform, direction: "INBOUND", channelType: "DM", outcome: null, authorId: "u1", authorHandle: "Ali",
  externalThreadId: "u1", externalMessageId: "d1", content, transcript: null, boundProductId: null, createdAt: new Date(), store: s,
});
const rule = (spec: unknown) => ({ id: "r1", version: 1, priority: 100, createdAt: ago(1), spec });
/** A rule with no words of its own: whoever comments under the named post. */
const onPost = (over: Record<string, unknown> = {}) =>
  infoRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [{ post: "https://www.facebook.com/111/posts/222", platform: "META_FACEBOOK", id: "111_222" }] }, examples: [{ text: "جوانە", match: true }], ...over });
const label = (type = "QUESTION", intent = "delivery") => vi.fn(async () => ({ type, intent, language: "en", confidence: 0.9 })) as unknown as Classify & ReturnType<typeof vi.fn>;

const kinds = () => world.jobs.map((j) => j.kind).sort();
const last = () => world.outcomes.at(-1);
const textOf = (kind: string) => (world.jobs.find((j) => j.kind === kind)?.payload as { message?: { text?: string } } | undefined)?.message?.text;

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(world, { msg: aComment(), jobs: [], outcomes: [], rules: [rule(infoRule())] });
  process.env.SHOP_RULES_ENABLED = "1";
  slots.baghdadDay.mockReturnValue("2026-12-29");
  slots.takeDaily.mockResolvedValue(1);
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null; intent?: string | null } }) => void world.outcomes.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason, intent: a.data.intent }));
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.postAutomation.findUnique.mockResolvedValue({ id: "pa1", enabled: true, productId: "p1", templateId: null, postCreatedAt: ago(2), activeUntil: ago(-25) });
  db.postAutomation.count.mockResolvedValue(0);
  db.threadPause.count.mockResolvedValue(0);
  db.tenant.findUnique.mockResolvedValue(null);
  db.order.findFirst.mockResolvedValue(null);
  db.order.count.mockResolvedValue(0);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.findFirst.mockResolvedValue(null);
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string; messageId: string; payload: Record<string, unknown> } }) => {
    const job = { id: `job${world.jobs.length + 1}`, kind: a.data.kind, messageId: a.data.messageId, status: "PENDING", payload: a.data.payload };
    world.jobs.push(job);
    return { id: job.id };
  });
  db.outboxJob.findMany.mockResolvedValue([]);
  db.product.findUnique.mockResolvedValue(coat);
  db.product.findMany.mockResolvedValue([{ id: "p1", name: "Coat" }]);
  db.product.findFirst.mockResolvedValue(null);
  db.shopRule.findMany.mockImplementation(async () => world.rules);
  db.ruleRun.findMany.mockResolvedValue([]);
  db.ruleRun.create.mockResolvedValue({ id: "run1" });
  db.ruleRun.updateMany.mockResolvedValue({ count: 1 });
  db.usage.findMany.mockResolvedValue([]);
});
afterEach(() => {
  delete process.env.SHOP_RULES_ENABLED;
});

describe("rules only: comments", () => {
  it("a comment a rule meets gets the rule's reply and nothing else: no like, card, AI answer or order, even on a post with a product", async () => {
    await processMessage("m1", { classify: label() });
    expect(kinds()).toEqual(["PRIVATE_REPLY", "PUBLIC_REPLY"]);
    expect(textOf("PRIVATE_REPLY")).toContain("We deliver to every city");
    expect(last()).toMatchObject({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(smartTry).not.toHaveBeenCalled();
    expect(openOrder).not.toHaveBeenCalled();
  });

  it("praise or a price question no rule meets: nothing is sent and no model is asked", async () => {
    for (const text of ["جوانە", "how much?"]) {
      world.msg = aComment(text);
      const classify = label("PRAISE", "none");
      await processMessage("m1", { classify });
      expect(classify).not.toHaveBeenCalled();
      expect(last()).toMatchObject({ outcome: "SKIPPED", outcomeReason: "rules_only" });
    }
    expect(world.jobs).toEqual([]);
  });

  it("no thanks, hide or like after a label either: a complaint and an \"I want it\" (answered by the rule or not) go to the owner", async () => {
    world.rules = [rule(onPost())];
    for (const [type, outcome, outcomeReason] of [["COMPLAINT", "FLAGGED", "complaint"], ["ORDER", "AUTO_REPLIED", "needs_you"], ["SPAM", "SKIPPED", "rules_only"]] as const) {
      world.msg = aComment("hmm");
      world.jobs = [];
      await processMessage("m1", { classify: label(type, "none") });
      expect(last()).toMatchObject({ outcome, outcomeReason });
      expect(kinds()).not.toContain("LIKE");
      expect(kinds()).not.toContain("HIDE");
    }
    expect(openOrder).not.toHaveBeenCalled();
  });

  it("outside Iraq a request to stop reaches the owner without a model", async () => {
    world.msg = aComment("don't message me again", abroad);
    const classify = label();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you", intent: "stop" });
  });

  it("with the column off the shop behaves as before: praise is thanked", async () => {
    world.msg = aComment("lovely", { ...store, rulesOnly: false });
    await processMessage("m1", { classify: label("PRAISE", "none") });
    expect(kinds()).toContain("PUBLIC_REPLY");
  });
});

describe("rules only: chats", () => {
  beforeEach(() => {
    world.rules = [rule(addressRule())];
  });

  it("a message a rule meets gets the rule's text alone: no photos, card, AI answer or reminder", async () => {
    world.msg = aDm("Coat address?");
    await processMessage("m1", { classify: label("QUESTION", "address") });
    expect(kinds()).toEqual(["DM_ANSWER"]);
    expect(textOf("DM_ANSWER")).toContain("Gulan Street");
    expect(last()).toMatchObject({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("a message no rule meets: nothing is sent, no model is asked, no product is read", async () => {
    world.msg = aDm("how much is the Coat?");
    const classify = label();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(world.jobs).toEqual([]);
    expect(db.product.findMany).not.toHaveBeenCalled();
    expect(last()).toMatchObject({ outcome: "SKIPPED", outcomeReason: "rules_only" });
  });

  it("an order or a complaint a rule's words meet starts no order step and waits for the owner", async () => {
    for (const [type, reason] of [["ORDER", "needs_you"], ["COMPLAINT", "complaint"]] as const) {
      world.msg = aDm("I want the Coat, my address is Erbil");
      world.jobs = [];
      await processMessage("m1", { classify: label(type, "none") });
      expect(world.jobs).toEqual([]);
      expect(last()).toMatchObject({ outcome: "FLAGGED", outcomeReason: reason });
    }
    expect(openOrder).not.toHaveBeenCalled();
  });

  it("when the label fails for a message a rule needed, the owner sees why", async () => {
    world.rules = [rule(addressRule({ trigger: { channel: "dm", platforms: ["WHATSAPP"], intents: ["address"] }, examples: [{ text: "where are you", match: true, as: { intent: "address" } }, { text: "thank you", match: false }] }))];
    world.msg = aDm("where are you");
    await processMessage("m1", { classify: (async () => null) as Classify });
    expect(world.jobs).toEqual([]);
    expect(last()).toMatchObject({ outcome: "FLAGGED", outcomeReason: "ai_limit" });
  });

  it("outside Iraq a request to stop reaches the owner without a model", async () => {
    world.msg = aDm("don't message me again", "WHATSAPP", abroad);
    const classify = label();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(last()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you", intent: "stop" });
  });

  it("a bare /start in Telegram opens with no card or photos", async () => {
    world.msg = { ...aDm("/start", "TELEGRAM"), boundProductId: "p1" };
    await processMessage("m1", { classify: label() });
    expect(world.jobs).toEqual([]);
    expect(last()).toMatchObject({ outcome: "SKIPPED", outcomeReason: "rules_only" });
  });
});
