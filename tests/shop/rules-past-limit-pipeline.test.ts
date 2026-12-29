import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// processMessage on a comment outside the post limits (../past-limit.ts): with a live MCP Unlimited only the owner's rules act,
// without it the comment is skipped as it always was and the rule's log says why. A fake database, the real gate, policy, hook and
// engine, and a classifier passed in (no model).

type Job = { id: string; kind: string; messageId: string; status: string; payload: Record<string, unknown> };
const world = vi.hoisted(() => ({
  msg: null as Record<string, unknown> | null,
  jobs: [] as Job[],
  outcomes: [] as { outcome: string; outcomeReason: string | null }[],
  rules: [] as unknown[],
  runs: [] as Record<string, unknown>[],
  post: null as Record<string, unknown> | null,
  plan: null as Record<string, unknown> | null,
  newer: 0,
  paused: 0,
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
import { infoRule } from "./rules-fixtures";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const unlimited = { mcpPlan: "UNLIMITED", mcpPaidUntil: ago(-20), gituasPlan: null, gituasPaidUntil: null, region: null };

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", planPaidUntil: null, dailyCap: null, automationEnabled: true, pausedReason: null,
  stopBefore: null, expiryDays: 30, fbPageId: null, igUserId: null, igUsername: null, likeComments: true, autoHideSpam: true, aiReplies: true,
  defaultDm: "Default DM from the shop", defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null,
  deliveryCityFees: null, waPhoneNumberId: null, tenant: { slug: "shop", whatsappNumber: null, region: null },
};
const aComment = (content = "info please") => ({
  id: "m1", storeId: "s1", platform: "META_FACEBOOK", direction: "INBOUND", channelType: "COMMENT", outcome: null, authorId: "u1", authorHandle: "Ali",
  parentCommentId: null, externalThreadId: "111_222", externalMessageId: "c1", content, createdAt: new Date(), store,
});
const named = (over: Record<string, unknown> = {}) =>
  infoRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [{ post: "https://www.facebook.com/111/posts/222", platform: "META_FACEBOOK", id: "111_222" }] }, examples: [{ text: "جوانە", match: true }], ...over });
const rule = (spec: unknown) => ({ id: "r1", version: 1, priority: 100, createdAt: ago(40), spec });
const label = (type = "QUESTION", intent = "delivery") => vi.fn(async () => ({ type, intent, language: "en", confidence: 0.9 })) as unknown as Classify & ReturnType<typeof vi.fn>;

const young = () => ({ id: "pa1", enabled: true, productId: null, templateId: null, postCreatedAt: ago(5), activeUntil: ago(-25) });
const old = () => ({ ...young(), postCreatedAt: ago(31), activeUntil: ago(1) });
const kinds = () => world.jobs.map((j) => j.kind).sort();
const last = () => world.outcomes.at(-1);
const textOf = (kind: string) => {
  const p = world.jobs.find((j) => j.kind === kind)?.payload as { message?: { text?: string }; text?: string } | undefined;
  return p?.message?.text ?? p?.text;
};

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(world, { msg: aComment(), jobs: [], outcomes: [], rules: [rule(named())], runs: [], post: young(), plan: unlimited, newer: 3, paused: 0 });
  process.env.SHOP_RULES_ENABLED = "1";
  slots.baghdadDay.mockReturnValue("2026-12-29");
  slots.takeDaily.mockResolvedValue(1);
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null } }) => void world.outcomes.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason }));
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.postAutomation.findUnique.mockImplementation(async () => world.post);
  db.postAutomation.count.mockImplementation(async () => world.newer);
  db.threadPause.count.mockImplementation(async () => world.paused);
  db.tenant.findUnique.mockImplementation(async () => world.plan);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string; messageId: string; payload: Record<string, unknown> } }) => {
    const job = { id: `job${world.jobs.length + 1}`, kind: a.data.kind, messageId: a.data.messageId, status: "PENDING", payload: a.data.payload };
    world.jobs.push(job);
    return { id: job.id };
  });
  db.outboxJob.findMany.mockResolvedValue([]);
  db.product.findUnique.mockResolvedValue(null);
  db.shopRule.findMany.mockImplementation(async () => world.rules);
  db.ruleRun.findMany.mockResolvedValue([]);
  db.ruleRun.create.mockImplementation(async (a: { data: Record<string, unknown> }) => {
    world.runs.push(a.data);
    return { id: `run${world.runs.length}` };
  });
  db.ruleRun.updateMany.mockResolvedValue({ count: 1 });
  db.usage.findMany.mockResolvedValue([]);
});
afterEach(() => {
  delete process.env.SHOP_RULES_ENABLED;
  vi.restoreAllMocks();
});

describe.each([
  ["the 4th newest post", young, 3, "post_slots"],
  ["a post 31 days old", old, 0, "post_expired"],
] as const)("a comment on %s", (_name, post, newer, reason) => {
  beforeEach(() => Object.assign(world, { post: post(), newer }));

  it("with MCP Unlimited sends exactly the rule's reply and its public line: no like, no default reply, no AI answer", async () => {
    await processMessage("m1", { classify: label() });
    expect(kinds()).toEqual(["PRIVATE_REPLY", "PUBLIC_REPLY"]);
    expect(textOf("PRIVATE_REPLY")).toContain("We deliver to every city");
    expect(last()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(smartTry).not.toHaveBeenCalled();
    expect(world.runs).toHaveLength(1);
  });

  it("without MCP Unlimited is skipped as before, asks no model, and the rule's log says why", async () => {
    world.plan = null;
    const classify = label();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: reason });
    expect(world.runs).toEqual([expect.objectContaining({ ruleId: "r1", status: "SKIPPED", reason, actions: [] })]);
  });

  it("with no rule that could apply costs nothing", async () => {
    world.rules = [rule(infoRule())];
    world.msg = aComment("nice colour");
    const classify = label();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect([world.jobs, world.runs]).toEqual([[], []]);
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: reason });
  });

  it("asks about MCP Unlimited only when a rule could act: the rules are read first", async () => {
    world.msg = aComment("nice colour");
    for (const rules of [[], [rule(infoRule())]]) {
      world.rules = rules;
      await processMessage("m1", { classify: label() });
    }
    expect(db.shopRule.findMany).toHaveBeenCalledTimes(2);
    // The pipeline reads the workspace for other things too: only the look for MCP Unlimited counts here.
    expect(db.tenant.findUnique.mock.calls.filter(([a]) => (a as { select: { mcpPlan?: boolean } }).select.mcpPlan)).toEqual([]);
  });
});

describe("past the limits, what still holds", () => {
  const skipped = async (classify = label()) => {
    await processMessage("m1", { classify });
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: "post_slots" });
  };

  it("a rule whose kind does not fit: nothing is sent, not even the shop's own reply", async () => {
    world.rules = [rule(infoRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], keywords: { any: ["info"] }, intents: ["price"] }, examples: [{ text: "info price", match: true, as: { intent: "price" } }, { text: "hello there", match: false }] }))];
    await skipped();
  });

  it("spam is not hidden and a complaint is neither answered nor flagged", async () => {
    await skipped(label("SPAM", "none"));
    await skipped(label("COMPLAINT", "none"));
  });

  it("a message asking us to stop is not answered", async () => {
    world.msg = aComment("stop messaging me");
    await skipped();
  });

  it("the 30 minute rest, and a post the owner switched off", async () => {
    world.paused = 1;
    await skipped();
    world.paused = 0;
    world.post = { ...young(), enabled: false };
    const classify = label();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: "post_off" });
  });

  it("an order comment gets the rule's text and starts no order", async () => {
    await processMessage("m1", { classify: label("ORDER", "none") });
    expect(kinds()).toEqual(["PRIVATE_REPLY", "PUBLIC_REPLY"]);
    expect(openOrder).not.toHaveBeenCalled();
  });

  it("a rule that only flags puts it on the owner's pile and sends nothing", async () => {
    world.rules = [rule(named({ actions: [{ do: "flag_owner" }] }))];
    await processMessage("m1", { classify: label() });
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
  });

  it("no product card: a rule that would have kept it sends its own text", async () => {
    db.product.findUnique.mockResolvedValue({ id: "p1", name: "Coat", photos: [], active: true, variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] });
    world.post = { ...young(), productId: "p1" };
    await processMessage("m1", { classify: label() });
    expect(textOf("PRIVATE_REPLY")).toContain("We deliver to every city");
  });

  it("with the AI allowance used up nothing is sent", async () => {
    await skipped(vi.fn(async () => null) as never);
  });

  it("inside the limits the shop's own reply still goes to a comment no rule meets", async () => {
    world.newer = 0;
    world.rules = [rule(infoRule())];
    world.msg = aComment("nice colour");
    await processMessage("m1", { classify: label() });
    expect(kinds()).toContain("LIKE");
    expect(last()?.outcome).toBe("AUTO_REPLIED");
  });
});

describe("past the limits, an \"I want it\" comment is not lost: it goes on the owner's \"needs you\" list", () => {
  const order = (confidence = 0.9) => vi.fn(async () => ({ type: "ORDER", intent: "none", language: "en", confidence })) as unknown as Classify & ReturnType<typeof vi.fn>;
  // The words meet the comment, the kind asked for does not: the rule could have answered and did not.
  const priceOnly = () =>
    infoRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], keywords: { any: ["info"] }, intents: ["price"] }, examples: [{ text: "info price", match: true, as: { intent: "price" } }, { text: "hello there", match: false }] });
  const coat = () => {
    db.product.findUnique.mockResolvedValue({ id: "p1", name: "Coat", photos: [], active: true, variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] });
    world.post = { ...young(), productId: "p1" };
  };

  beforeEach(coat);

  it("answered by a rule: the rule's reply and public line as before, and the owner is told", async () => {
    const classify = order();
    await processMessage("m1", { classify });
    expect(kinds()).toEqual(["PRIVATE_REPLY", "PUBLIC_REPLY"]);
    expect(textOf("PRIVATE_REPLY")).toContain("We deliver to every city");
    expect(last()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
    expect(classify).toHaveBeenCalledTimes(1);
    expect(smartTry).not.toHaveBeenCalled();
    expect(openOrder).not.toHaveBeenCalled();
  });

  it.each([
    ["the 4th newest post", young, 3],
    ["a post 31 days old", old, 0],
  ] as const)("that a rule could have answered, on %s: nothing is sent, no order, no card, one label", async (_name, post, newer) => {
    Object.assign(world, { post: { ...post(), productId: "p1" }, newer, rules: [rule(priceOnly())] });
    const classify = order();
    await processMessage("m1", { classify });
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
    expect(classify).toHaveBeenCalledTimes(1);
    expect(smartTry).not.toHaveBeenCalled();
    expect(openOrder).not.toHaveBeenCalled();
  });

  it("from a person already answered on this post today, where only a flag rule for another kind could act", async () => {
    db.conversationMessage.count.mockResolvedValue(1);
    world.rules = [rule(infoRule({ ...priceOnly(), actions: [{ do: "flag_owner" }] }))];
    await processMessage("m1", { classify: order() });
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
    expect(openOrder).not.toHaveBeenCalled();
  });

  it("a label the model is not sure of changes nothing", async () => {
    await processMessage("m1", { classify: order(0.3) });
    expect(last()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    world.rules = [rule(priceOnly())];
    await processMessage("m1", { classify: order(0.3) });
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: "post_slots" });
  });

  it("outside Iraq, a writer who asks us to stop stays off the list, as before", async () => {
    world.msg = { ...aComment("info, stop messaging me"), store: { ...store, tenant: { ...store.tenant, region: "outside" } } };
    world.rules = [rule(infoRule({ ...priceOnly(), actions: [{ do: "flag_owner" }] }))];
    await processMessage("m1", { classify: vi.fn(async () => ({ type: "ORDER", intent: "none", language: "en", confidence: 0.9, stop: true })) as never });
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: "post_slots" });
  });

  it("no rule that could meet it: no label is asked and nothing changes", async () => {
    world.rules = [rule(infoRule())];
    world.msg = aComment("I want it");
    const classify = order();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: "post_slots" });
  });
});

describe("past the limits, a label is only paid for when a rule could still act", () => {
  const skippedUnasked = async () => {
    const classify = label();
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "SKIPPED", outcomeReason: "post_slots" });
  };
  const usedToday = (count: number) => db.usage.findMany.mockResolvedValue([{ tenantId: "rule:r1", count }]);
  const logged = () => world.runs.map((r) => [r.status, r.reason]);

  it("a comment older than the 7 days of a private message, for a rule that only replies", async () => {
    world.msg = { ...aComment(), createdAt: ago(8) };
    await skippedUnasked();
  });

  it("a message asking us to stop, for a rule that only replies", async () => {
    world.msg = aComment("info, but stop messaging me");
    await skippedUnasked();
  });

  it("a rule that also flags still acts on both", async () => {
    world.rules = [rule(named({ actions: [...infoRule().actions, { do: "flag_owner" }] }))];
    world.msg = aComment("info, but stop messaging me");
    await processMessage("m1", { classify: label() });
    expect(world.jobs).toEqual([]);
    expect(last()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
  });

  it("a rule at its limit for the day, and the log still says so", async () => {
    usedToday(50);
    await skippedUnasked();
    expect(logged()).toEqual([["SKIPPED", "cap_rule_day"]]);
  });

  it("a rule that already answered this person today, and the log still says so", async () => {
    db.ruleRun.findMany.mockImplementation(async (a: { where: { buyerKey?: string; ruleId?: unknown } }) => (a.where.buyerKey && a.where.ruleId ? [{ ruleId: "r1" }] : []));
    await skippedUnasked();
    expect(logged()).toEqual([["SKIPPED", "cap_person"]]);
  });

  it("a second rule with room left is still asked about", async () => {
    world.rules = [rule(named()), { ...rule(infoRule()), id: "r2" }];
    usedToday(50);
    await processMessage("m1", { classify: label() });
    expect(kinds()).toEqual(["PRIVATE_REPLY", "PUBLIC_REPLY"]);
  });

  it("a second run of a message a rule has already decided does what the first one decided, limit or not", async () => {
    usedToday(50);
    const prior = { id: "run0", ruleId: "r1", ruleVersion: 1, status: "CLAIMED", matched: "info", reason: null, actions: [{ do: "reply", channel: "private", text: "Decided before", textLang: "default", lang: "en", publicLine: "none" }] };
    db.ruleRun.findMany.mockImplementation(async (a: { where: { messageId?: string } }) => (a.where.messageId ? [prior] : []));
    await processMessage("m1", { classify: label() });
    expect(textOf("PRIVATE_REPLY")).toBe("Decided before");
  });
});
