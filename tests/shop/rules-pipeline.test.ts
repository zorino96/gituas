import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// processMessage with the owner rules, end to end inside the process: a fake database that remembers the jobs and outcomes the
// pipeline writes, the real gate, policy, job builder, hook and engine, and a classifier passed in through the test seam (no model).
// What is pinned: with the switch off or no rule the pipeline does exactly what it did before; with a rule the owner's text replaces
// our reply and nothing else is added to it; a rule that breaks changes nothing.

type Job = { id: string; kind: string; messageId: string; status: string; payload: Record<string, unknown> };
const world = vi.hoisted(() => ({
  msg: null as Record<string, unknown> | null,
  jobs: [] as Job[],
  outcomes: [] as { outcome: string; outcomeReason: string | null }[],
  rules: [] as unknown[],
  runs: [] as { id: string; ruleId: string; messageId: string; status: string; actions: unknown[]; reason: string | null; data: Record<string, unknown> }[],
  product: null as Record<string, unknown> | null,
  pauses: [] as Record<string, unknown>[],
  next: 0,
}));

const unique = () => Object.assign(new Error("unique"), { code: "P2002" });
const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), update: f(), count: f(), findFirst: f() },
    postAutomation: { findUnique: f(), count: f(), upsert: f() },
    threadPause: { count: f(), create: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    automationTemplate: { findUnique: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f() },
    shopRule: { findMany: f() },
    ruleRun: { findMany: f(), create: f(), findUnique: f(), updateMany: f() },
    usage: { findMany: f() },
    $transaction: f(), $queryRaw: f(),
  };
});
const slots = vi.hoisted(() => ({ takeDaily: vi.fn(), baghdadDay: vi.fn(() => "2026-10-19") }));
const runJob = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => slots);
vi.mock("@/lib/shop/outbox", () => ({ runJob }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn(async () => null) }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));

import { openOrder } from "@/lib/orders/auto";
import { AI_NOTICE } from "@/lib/shop/ai-notice";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { addressRule, flagRule, infoRule } from "./rules-fixtures";

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: false, defaultDm: "Default DM from the shop",
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null },
};
const base = { storeId: "s1", platform: "META_FACEBOOK", direction: "INBOUND", outcome: null, authorId: "u1", authorHandle: "Ali", parentCommentId: null, createdAt: new Date(), store };
const aComment = (content = "info please") => ({ ...base, id: "m1", channelType: "COMMENT", externalThreadId: "post1", externalMessageId: "c1", content });
const aChat = (content = "what is your address") => ({ ...base, id: "d1", channelType: "DM", externalThreadId: "u1", externalMessageId: "mid1", content });
const labelled = (type: string, intent: string, language = "en"): Classify => (async () => ({ type, intent, language, confidence: 0.9 })) as unknown as Classify;

const jobOf = (kind: string) => world.jobs.find((j) => j.kind === kind);
const lastOutcome = () => world.outcomes.at(-1);
// A product card is sent as a template; its words are the plain-text fallback of the same job.
const textOf = (j?: Job) => ((j?.payload.message as { text?: string } | undefined)?.text ?? (j?.payload.text as string | undefined) ?? (j?.payload.fallbackText as string | undefined));
const rule = (id: string, spec: unknown) => ({ id, version: 1, priority: 100, createdAt: new Date("2026-10-01T00:00:00Z"), spec });

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(world, { msg: null, jobs: [], outcomes: [], rules: [], runs: [], product: null, pauses: [], next: 0 });
  slots.baghdadDay.mockReturnValue("2026-10-19");
  slots.takeDaily.mockResolvedValue(1);
  delete process.env.SHOP_RULES_ENABLED;
  delete process.env.RULES_DRY_RUN;

  db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(db));
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null } }) => void world.outcomes.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason }));
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.postAutomation.findUnique.mockResolvedValue({ id: "pa1", enabled: true, productId: null, templateId: null, postCreatedAt: new Date(Date.now() - 3_600_000), activeUntil: new Date(Date.now() + 86_400_000) });
  db.postAutomation.count.mockResolvedValue(0);
  db.threadPause.count.mockResolvedValue(0);
  db.threadPause.create.mockImplementation(async (a: { data: Record<string, unknown> }) => void world.pauses.push(a.data));
  db.outboxJob.count.mockImplementation(async (a: { where?: { messageId?: string; kind?: string } }) => world.jobs.filter((j) => (!a.where?.messageId || j.messageId === a.where.messageId) && (!a.where?.kind || j.kind === a.where.kind)).length);
  db.outboxJob.create.mockImplementation(async (a: { data: { kind: string; messageId: string; payload: Record<string, unknown> } }) => {
    if (world.jobs.some((j) => j.messageId === a.data.messageId && j.kind === a.data.kind)) throw unique();
    const job = { id: `job${++world.next}`, kind: a.data.kind, messageId: a.data.messageId, status: "PENDING", payload: a.data.payload };
    world.jobs.push(job);
    return { id: job.id };
  });
  db.outboxJob.findFirst.mockResolvedValue(null);
  db.outboxJob.findMany.mockImplementation(async (a: { where: { messageId: string; kind: { in: string[] } } }) => world.jobs.filter((j) => j.messageId === a.where.messageId && a.where.kind.in.includes(j.kind)));
  db.product.findUnique.mockImplementation(async () => world.product);
  db.product.findMany.mockResolvedValue([]);
  db.automationTemplate.findUnique.mockResolvedValue(null);
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockResolvedValue(null);
  db.shopRule.findMany.mockImplementation(async () => world.rules);
  db.ruleRun.findMany.mockImplementation(async (a: { where: { messageId?: string } }) => (a.where.messageId ? world.runs.filter((r) => r.messageId === a.where.messageId) : []));
  db.ruleRun.create.mockImplementation(async (a: { data: Record<string, unknown> }) => {
    const d = a.data as { ruleId: string; messageId: string; status: string; actions: unknown[]; reason: string | null };
    if (world.runs.some((r) => r.ruleId === d.ruleId && r.messageId === d.messageId)) throw unique();
    const run = { id: `run${world.runs.length + 1}`, ruleId: d.ruleId, messageId: d.messageId, status: d.status, actions: d.actions, reason: d.reason, data: a.data };
    world.runs.push(run);
    return { id: run.id };
  });
  db.ruleRun.updateMany.mockImplementation(async (a: { where: { id: string }; data: { status?: string; actions?: unknown[] } }) => {
    const run = world.runs.find((r) => r.id === a.where.id);
    if (run) Object.assign(run, a.data);
    return { count: run ? 1 : 0 };
  });
  db.usage.findMany.mockResolvedValue([]);
  runJob.mockImplementation(async (id: string) => {
    const j = world.jobs.find((x) => x.id === id);
    if (j) j.status = "SENT";
  });
});
afterEach(() => {
  delete process.env.SHOP_RULES_ENABLED;
  delete process.env.RULES_DRY_RUN;
  vi.restoreAllMocks();
});

describe("a comment, rules switched off: the pipeline as it always was", () => {
  it("answers a question with the shop's default message and the usual public line, and never reads a rule", async () => {
    world.msg = aComment();
    world.rules = [rule("r1", infoRule())];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe("Default DM from the shop");
    expect(jobOf("PUBLIC_REPLY")?.payload.requiresPrivate).toBe(true);
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(runJob).toHaveBeenCalledTimes(2);
    expect(db.shopRule.findMany).not.toHaveBeenCalled();
    expect(db.ruleRun.create).not.toHaveBeenCalled();
  });
});

describe("a comment, rules switched on", () => {
  beforeEach(() => {
    process.env.SHOP_RULES_ENABLED = "1";
  });

  it("sends the owner's text as the private reply (in the buyer's language), keeps the public line, and logs the rule as done", async () => {
    world.msg = aComment();
    world.rules = [rule("r1", infoRule())];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery", "ckb") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toContain("گەیاندن بۆ هەموو شارەکان");
    expect(textOf(jobOf("PRIVATE_REPLY"))).not.toContain("Default DM");
    expect(jobOf("PUBLIC_REPLY")?.payload.requiresPrivate).toBe(true);
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(world.runs).toHaveLength(1);
    expect(world.runs[0].status).toBe("DONE");
    expect((world.runs[0].actions[0] as { jobId?: string }).jobId).toBe(jobOf("PRIVATE_REPLY")?.id);
    expect(JSON.stringify(world.runs)).not.toContain("please");
  });

  it("with the rule saying no public line, only the private reply goes", async () => {
    world.msg = aComment();
    world.rules = [rule("r1", infoRule({ actions: [{ do: "reply", publicLine: "none", texts: { default: "Only private" } }] }))];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe("Only private");
    expect(jobOf("PUBLIC_REPLY")).toBeUndefined();
  });

  it("a comment no rule matches gets our reply as before, and only the matching rules leave a log row", async () => {
    world.msg = aComment("nice colour");
    world.rules = [rule("r1", infoRule())];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe("Default DM from the shop");
    expect(world.runs).toHaveLength(0);
  });

  it("a rule that only flags puts the message on the owner's pile and leaves our reply alone", async () => {
    world.msg = aComment("info about the dress");
    world.rules = [rule("r1", infoRule({ actions: [{ do: "flag_owner", note: "look at this" }] }))];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe("Default DM from the shop");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
    expect(world.runs[0].status).toBe("DONE");
  });

  it("a flag on a comment we would not answer is FLAGGED needs_you", async () => {
    world.msg = aComment("info");
    world.rules = [rule("r1", infoRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], keywords: { any: ["info"] }, types: ["OTHER"] }, actions: [{ do: "flag_owner" }], examples: [{ text: "info", match: true, as: { type: "OTHER" } }, { text: "hello there", match: false }] }))];
    await processMessage("m1", { classify: labelled("OTHER", "none") });
    expect(world.jobs).toHaveLength(0);
    expect(lastOutcome()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
  });

  it("a complaint is never answered by a rule, whatever words it holds", async () => {
    world.msg = aComment("info: the dress I got was torn");
    world.rules = [rule("r1", infoRule())];
    await processMessage("m1", { classify: labelled("COMPLAINT", "none") });
    expect(world.jobs).toHaveLength(0);
    expect(lastOutcome()).toEqual({ outcome: "FLAGGED", outcomeReason: "complaint" });
    expect(world.runs[0]).toMatchObject({ status: "SKIPPED", reason: "never_answered" });
  });

  it("where our answer is the product card, a rule that keeps the card stays silent; one that replaces it speaks", async () => {
    world.product = { id: "p1", active: true, name: "Red dress", photos: [], variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] };
    db.postAutomation.findUnique.mockResolvedValue({ id: "pa1", enabled: true, productId: "p1", templateId: null, postCreatedAt: new Date(Date.now() - 3_600_000), activeUntil: new Date(Date.now() + 86_400_000) });
    world.msg = aComment();
    world.rules = [rule("r1", infoRule())];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toContain("Red dress");
    expect(world.runs[0]).toMatchObject({ status: "SKIPPED", reason: "product_card" });

    Object.assign(world, { jobs: [], outcomes: [], runs: [], next: 0 });
    world.rules = [rule("r1", infoRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], keywords: { any: ["info"] }, productCard: "replace" } }))];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toContain("We deliver");
    expect(textOf(jobOf("PRIVATE_REPLY"))).not.toContain("Red dress");
  });

  it("a rule that breaks changes nothing: our reply goes out and the message is finished", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    world.msg = aComment();
    db.shopRule.findMany.mockRejectedValue(new Error("connection lost"));
    await expect(processMessage("m1", { classify: labelled("QUESTION", "delivery") })).resolves.toBeUndefined();
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe("Default DM from the shop");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(err).toHaveBeenCalled();
  });

  it("a second run of the same message (the stuck-message sweep) sends nothing more and decides nothing again", async () => {
    world.msg = aComment();
    world.rules = [rule("r1", infoRule())];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    const jobs = world.jobs.length;
    // the first run died before the outcome was stored: the sweep runs the message again
    world.msg = aComment();
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(world.jobs).toHaveLength(jobs);
    expect(world.runs).toHaveLength(1);
    expect(slots.takeDaily).toHaveBeenCalledTimes(1);
  });

  it("in test mode the rule is only written down: our reply goes out, the log says DRY", async () => {
    process.env.RULES_DRY_RUN = "1";
    world.msg = aComment();
    world.rules = [rule("r1", infoRule())];
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe("Default DM from the shop");
    expect(world.runs).toHaveLength(1);
    expect(world.runs[0].status).toBe("DRY");
    expect(slots.takeDaily).not.toHaveBeenCalled();
  });
});

describe("a rule for one post: whoever comments there gets the owner's exact text", () => {
  const OWNER_TEXT = "Salam gyan\nناونیشان: هەولێر، شەقامی گوڵان 🌹";
  const postRule = (over: Record<string, unknown> = {}) =>
    infoRule({
      name: "This post",
      trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [{ post: "https://www.facebook.com/111/posts/222", platform: "META_FACEBOOK", id: "111_222" }], productCard: "replace", ...over },
      actions: [{ do: "reply", texts: { default: OWNER_TEXT } }],
      examples: [{ text: "nice", match: true }],
    });
  const onPost = (post: string, content = "😍 nice") => ({ ...aComment(content), externalThreadId: post });
  beforeEach(() => {
    process.env.SHOP_RULES_ENABLED = "1";
    world.rules = [rule("general", infoRule()), rule("post", postRule())];
  });

  it("answers any comment on the post, and leaves every other post exactly as it was", async () => {
    world.msg = onPost("111_222");
    await processMessage("m1", { classify: labelled("PRAISE", "none", "ckb") });
    expect(world.jobs.map((j) => j.kind).sort()).toEqual(["PRIVATE_REPLY", "PUBLIC_REPLY"]);
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe(OWNER_TEXT);
    expect(jobOf("PUBLIC_REPLY")?.payload.requiresPrivate).toBe(true);
    expect(world.runs).toMatchObject([{ ruleId: "post", status: "DONE" }]);

    Object.assign(world, { jobs: [], outcomes: [], runs: [], next: 0, msg: onPost("111_333") });
    await processMessage("m1", { classify: labelled("PRAISE", "none", "ckb") });
    expect(jobOf("PRIVATE_REPLY")).toBeUndefined(); // the usual public thank-you and nothing else
    expect(world.runs).toHaveLength(0);
  });

  it("goes before a general rule that matches too, with one reply in all", async () => {
    world.msg = onPost("111_222", "info");
    await processMessage("m1", { classify: labelled("QUESTION", "delivery") });
    expect(world.jobs.filter((j) => j.kind === "PRIVATE_REPLY")).toHaveLength(1);
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe(OWNER_TEXT);
    expect(world.runs.find((r) => r.ruleId === "general")).toMatchObject({ status: "SKIPPED", reason: "reply_taken" });
  });

  it("finds the post through the second id Meta gives (the ad copy of a boosted post)", async () => {
    world.msg = onPost("999_888");
    await processMessage("m1", { classify: labelled("OTHER", "none"), samePostId: "111_222" });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe(OWNER_TEXT);
  });

  it("a person already answered on the post is not answered again under the ad copy of the same post", async () => {
    world.msg = onPost("999_888");
    db.conversationMessage.count.mockImplementation(async (a: { where: { externalThreadId: { in?: string[] } } }) => (a.where.externalThreadId.in?.includes("111_222") ? 1 : 0));
    await processMessage("m1", { classify: labelled("QUESTION", "price"), samePostId: "111_222" });
    expect(world.jobs).toHaveLength(0);
  });

  it("a person who comments twice on the post gets the text once, and no default answer either", async () => {
    const answered: string[] = [];
    db.conversationMessage.count.mockImplementation(async (a: { where: { externalThreadId: string } }) => answered.filter((p) => p === a.where.externalThreadId).length);
    for (const id of ["m1", "m2"]) {
      world.msg = { ...onPost("111_222", "price?"), id, externalMessageId: `c-${id}` };
      await processMessage(id, { classify: labelled("QUESTION", "price") });
      if (lastOutcome()?.outcome === "AUTO_REPLIED") answered.push("111_222");
    }
    expect(world.jobs.filter((j) => j.kind === "PRIVATE_REPLY").map(textOf)).toEqual([OWNER_TEXT]);
    expect(world.jobs.every((j) => j.messageId === "m1")).toBe(true);
  });

  it("answers 'I want it' too, and the order is still opened for the owner", async () => {
    world.msg = onPost("111_222", "I want it");
    await processMessage("m1", { classify: labelled("ORDER", "none") });
    expect(textOf(jobOf("PRIVATE_REPLY"))).toBe(OWNER_TEXT);
    expect(openOrder).toHaveBeenCalledTimes(1);
  });

  it("never answers a complaint or spam there, nor a person already answered on the post today, nor past the shop's replies of the day", async () => {
    for (const type of ["COMPLAINT", "SPAM", "ABUSE"]) {
      Object.assign(world, { jobs: [], runs: [], next: 0, msg: onPost("111_222") });
      await processMessage("m1", { classify: labelled(type, "none") });
      expect(world.jobs, type).toHaveLength(0);
    }
    Object.assign(world, { jobs: [], runs: [], next: 0, msg: onPost("111_222") });
    db.conversationMessage.count.mockResolvedValue(1);
    await processMessage("m1", { classify: labelled("OTHER", "none") });
    expect(world.jobs).toHaveLength(0);
    expect(world.runs).toMatchObject([{ ruleId: "post", status: "SKIPPED", reason: "limited" }]);
    db.conversationMessage.count.mockResolvedValue(0);
    db.outboxJob.count.mockResolvedValue(100); // Free: 100 replies a day
    await processMessage("m1", { classify: labelled("OTHER", "none") });
    expect(lastOutcome()).toMatchObject({ outcome: "SKIPPED", outcomeReason: "daily_cap" });
    expect(world.jobs).toHaveLength(0);
  });

  it("tells the buyer an AI answers where the notice is on, with the owner's text whole after it", async () => {
    world.msg = { ...onPost("111_222"), store: { ...store, aiNotice: true } };
    await processMessage("m1", { classify: labelled("OTHER", "none", "en") });
    const text = textOf(jobOf("PRIVATE_REPLY"))!;
    expect(text.startsWith(AI_NOTICE.en)).toBe(true);
    expect(text.endsWith(`\n\n${OWNER_TEXT}`)).toBe(true);
  });

  it("in test mode it only writes down what it would have done", async () => {
    process.env.RULES_DRY_RUN = "1";
    world.msg = onPost("111_222", "hello");
    await processMessage("m1", { classify: labelled("OTHER", "none") });
    expect(world.jobs).toHaveLength(0);
    expect(world.runs).toMatchObject([{ ruleId: "post", status: "DRY" }]);
  });
});

describe("a private message, rules switched on", () => {
  beforeEach(() => {
    process.env.SHOP_RULES_ENABLED = "1";
  });

  it("without a rule the shop (which knows no product here) leaves the message to the owner", async () => {
    world.msg = aChat();
    await processMessage("d1", { classify: labelled("QUESTION", "address") });
    expect(world.jobs).toHaveLength(0);
    expect(lastOutcome()).toEqual({ outcome: "FLAGGED", outcomeReason: "no_product" });
  });

  it("with a rule, the owner's text is the answer: one chat answer, no nudge afterwards, the message is settled", async () => {
    world.msg = aChat();
    world.rules = [rule("r2", addressRule())];
    await processMessage("d1", { classify: labelled("QUESTION", "address") });
    expect(world.jobs.map((j) => j.kind)).toEqual(["DM_ANSWER"]);
    expect(textOf(jobOf("DM_ANSWER"))).toBe("We are in Erbil, Gulan Street, opposite the park.");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(world.runs[0]).toMatchObject({ ruleId: "r2", status: "DONE" });
  });

  it("a buyer in the middle of giving order details is never interrupted by a rule", async () => {
    world.msg = aChat("my address is Erbil, Gulan, and my phone is 07501234567");
    world.rules = [rule("r2", addressRule())];
    // an order whose details are being collected: the buyer's message is the next answer (the order step handles it)
    db.order.findFirst.mockResolvedValueOnce({ id: "o1", productId: null, customerName: "", phone: null, city: null, address: null, productName: "Dress", variantLabel: null, amountMinor: 25000, currency: "IQD", collect: "ask" });
    await processMessage("d1", { classify: labelled("QUESTION", "address") });
    expect(db.shopRule.findMany).not.toHaveBeenCalled();
    expect(world.runs).toHaveLength(0);
    expect(world.jobs.map((j) => j.kind)).toEqual(["DM_ANSWER"]);
    expect(textOf(jobOf("DM_ANSWER"))).not.toContain("Gulan Street");
  });

  it("a flag rule marks the message needs_you even though no answer is sent", async () => {
    world.msg = aChat("I want a refund");
    world.rules = [rule("r3", flagRule())];
    await processMessage("d1", { classify: labelled("COMPLAINT", "none") });
    expect(world.jobs).toHaveLength(0);
    expect(lastOutcome()).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
    expect(world.runs[0]).toMatchObject({ status: "DONE" });
  });

  it("the second message of the same person on the same day is held by the person's cap", async () => {
    world.msg = aChat();
    world.rules = [rule("r2", addressRule())];
    await processMessage("d1", { classify: labelled("QUESTION", "address") });
    // the second message: the person's runs today now include the first (the log is the counter)
    db.ruleRun.findMany.mockImplementation(async (a: { where: { messageId?: string; ruleId?: unknown } }) => {
      if (a.where.messageId) return [];
      return a.where.ruleId ? [{ ruleId: "r2" }] : [];
    });
    world.msg = { ...aChat("address please"), id: "d2", externalMessageId: "mid2" };
    await processMessage("d2", { classify: labelled("QUESTION", "address") });
    expect(world.jobs.filter((j) => j.kind === "DM_ANSWER")).toHaveLength(1);
    expect(world.runs.find((r) => r.messageId === "d2")).toMatchObject({ status: "SKIPPED", reason: "cap_person" });
  });
});

describe("a chat the bot comes back to, and Kurdish in Latin letters", () => {
  const smart = async () => vi.mocked((await import("@/lib/shop/smart-glue")).smartTry);
  beforeEach(() => void db.product.findMany.mockResolvedValue([]));
  const chatty = (content: string) => ({ ...aChat(content), platform: "WHATSAPP", store: { ...store, aiReplies: true, tenant: { ...store.tenant, region: "IQ" } } });

  it("counts only the pauses in force now", async () => {
    world.msg = aChat();
    await processMessage("d1", { classify: labelled("QUESTION", "location") });
    const where = db.threadPause.count.mock.calls[0][0].where;
    expect(where).toMatchObject({ tenantId: "t1", threadKey: "u1" });
    expect(where.OR[0]).toEqual({ until: null });
    expect(where.OR[1].until.gt).toBeInstanceOf(Date);
  });

  it("late: a question is answered, a closing 'thanks' or an unsure label is left and marked so it is not asked about again", async () => {
    (await smart()).mockResolvedValue({ text: "وەڵام", needsOwner: false, unclear: false, model: "m" });
    world.msg = chatty("Salaja haya? la hawler");
    await processMessage("d1", { late: true, classify: labelled("QUESTION", "availability", "ku_latn") });
    expect(textOf(jobOf("DM_ANSWER"))).toContain("وەڵام");

    for (const c of [labelled("PRAISE", "none"), (async () => null) as unknown as Classify]) {
      world.jobs = [];
      db.conversationMessage.update.mockClear();
      await processMessage("d1", { late: true, classify: c });
      expect(world.jobs).toEqual([]);
      const data = db.conversationMessage.update.mock.calls.at(-1)![0].data;
      expect(data).toMatchObject({ outcome: "SKIPPED", outcomeReason: "thread_paused" });
      expect(data.commentType).toBeTruthy();
    }
  });

  it("asks for a Sorani answer to Latin Kurdish in Iraq, keeps Latin outside it, and stores the buyer's own language", async () => {
    const s = await smart();
    s.mockResolvedValue({ text: "x", needsOwner: false, unclear: false, model: "m" });
    world.msg = chatty("Shasha 65 bachanda");
    await processMessage("d1", { classify: labelled("QUESTION", "price", "ku_latn") });
    expect(s.mock.calls.at(-1)![0].lang).toBe("ckb");
    expect(db.conversationMessage.update.mock.calls.at(-1)![0].data.language).toBe("ku_latn");

    const m = chatty("Shasha 65 bachanda");
    world.msg = { ...m, store: { ...m.store, tenant: { ...m.store.tenant, region: "outside" } } };
    await processMessage("d1", { classify: labelled("QUESTION", "price", "ku_latn") });
    expect(s.mock.calls.at(-1)![0].lang).toBe("ku_latn");
  });
});

describe("comments stopped alone (commentRepliesOff)", () => {
  const off = { ...store, commentRepliesOff: true };

  it("leaves the comment without asking the AI or sending anything, and still answers a message", async () => {
    const classify = vi.fn(labelled("QUESTION", "INFO"));
    world.msg = { ...aComment(), store: off };
    await processMessage("m1", { classify });
    expect(classify).not.toHaveBeenCalled();
    expect(world.jobs).toEqual([]);
    expect(lastOutcome()).toEqual({ outcome: "SKIPPED", outcomeReason: "comments_off" });

    world.msg = { ...aChat(), store: off };
    await processMessage("d1", { classify });
    expect(classify).toHaveBeenCalledTimes(1);
    expect(lastOutcome()?.outcomeReason).not.toBe("comments_off");
  });
});
