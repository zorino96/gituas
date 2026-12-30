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
    conversationMessage: { findUnique: f(), update: f(), updateMany: f(), count: f(), findFirst: f() },
    threadPause: { count: f(), create: f(), findMany: f() },
    store: { findFirst: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f() },
    shopRule: { findMany: f() },
    ruleRun: { findMany: f(), create: f(), findUnique: f(), updateMany: f() },
    usage: { findMany: f() },
    $transaction: f(), $queryRaw: f(),
  };
});
const runJob = vi.hoisted(() => vi.fn());
const ownerRuleSpy = vi.hoisted(() => vi.fn());
const typing = vi.hoisted(() => vi.fn());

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
vi.mock("@/lib/telegram/dm", async (orig) => {
  const real = await orig<typeof import("@/lib/telegram/dm")>();
  return { ...real, showTyping: typing };
});
vi.mock("@/lib/shop/rules/pipeline-hook", async (orig) => {
  const real = await orig<typeof import("@/lib/shop/rules/pipeline-hook")>();
  return { ...real, ownerRule: ownerRuleSpy };
});

import { NO_RULE } from "@/lib/shop/rules/pipeline-hook";
import { smartTry } from "@/lib/shop/smart-glue";
import { classifyText } from "@/lib/shop/classify";
import { answerMissed, sweepMissed } from "@/lib/shop/missed";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { withTelegramButtons } from "@/lib/telegram/dm";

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
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(db));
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

  it("asks the owner rules about a Telegram chat like any other chat: the platform and the chat id are passed on", async () => {
    smartSays("ok");
    for (const platform of ["TELEGRAM", "WHATSAPP", "META_FACEBOOK", "META_INSTAGRAM"]) {
      ownerRuleSpy.mockClear();
      world.jobs = [];
      world.msg = chat(platform, "price?");
      await processMessage("d1", { classify: labelled("QUESTION", "price") });
      expect(ownerRuleSpy).toHaveBeenCalledTimes(1);
      expect(ownerRuleSpy.mock.calls[0][0]).toMatchObject({ channel: "dm", platform, buyerKey: "777", threadKey: "777" });
    }
  });

  it("an owner rule's fixed text is the whole answer to a Telegram chat, and the pipeline's own answer and the AI stay quiet", async () => {
    world.msg = chat("TELEGRAM", "price?");
    smartSays("The AI would say this");
    ownerRuleSpy.mockResolvedValue({
      reply: { text: "Our prices are on the channel.", textLang: "default", lang: "en", channel: "dm", publicLine: "none" },
      flag: false, flagNotes: [], pause: false, tail: null,
    });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    const answer = jobOf("DM_ANSWER");
    expect(textOf(answer)).toBe("Our prices are on the channel.");
    expect(answer?.recipientId).toBe("777");
    expect(smartTry).not.toHaveBeenCalled();
    expect(kinds()).not.toContain("PRIVATE_REPLY");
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
    // A buyer past the day's replies waits for the owner (counted with "needs you").
    expect(lastOutcome()).toEqual({ outcome: "FLAGGED", outcomeReason: "daily_cap" });
    expect(world.jobs).toHaveLength(0);
  });

  it("is skipped when the shop's bot is off; a refused Meta connection does not silence Telegram", async () => {
    world.msg = chat("TELEGRAM", "price?", { automationEnabled: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(lastOutcome()).toEqual({ outcome: "SKIPPED", outcomeReason: "store_off" });
    world.outcomes = [];
    world.msg = chat("TELEGRAM", "price?", { pausedReason: "token" });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(lastOutcome()?.outcomeReason).not.toBe("store_paused");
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

  it("a bare /start is not answered by the assistant (the webhook sent the welcome): settled, no job, no AI", async () => {
    world.msg = chat("TELEGRAM", "/start");
    const classify = vi.fn();
    await processMessage("d1", { classify: classify as unknown as Classify });
    expect(world.jobs).toHaveLength(0);
    expect(classify).not.toHaveBeenCalled();
    expect(smartTry).not.toHaveBeenCalled();
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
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

  it.each(["META_FACEBOOK", "META_INSTAGRAM"])("%s binds the product through the private-reply card we sent when the message names none", async (platform) => {
    world.bound = true;
    world.products = [dress([v("M", true)])];
    world.msg = chat(platform, "price?", { aiReplies: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(db.outboxJob.findFirst.mock.calls[0][0].where).toMatchObject({ kind: "PRIVATE_REPLY", recipientId: "777" });
    expect(db.threadPause.count.mock.calls[0][0].where).toMatchObject({ platform, threadKey: "777" });
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Red dress");
  });
});

const withPhotos = { ...dress([v("M", true)]), photos: ["https://x.test/a.jpg", "https://x.test/b.jpg"] };

describe("Telegram product binding and the product card (TP14)", () => {
  it("a /start p_<id> link row (boundProductId set by the webhook) opens the chat with that product's photos and price, no AI", async () => {
    world.products = [withPhotos];
    world.msg = { ...chat("TELEGRAM", "/start"), boundProductId: "p1" };
    await processMessage("d1", { classify: vi.fn() as unknown as Classify });
    expect(kinds()).toEqual(["DM_PHOTOS", "DM_ANSWER"]);
    expect(db.outboxJob.create.mock.calls.some((c) => c[0].data.id === "dmphotos_s1_777_p1")).toBe(true);
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Red dress");
    expect(textOf(jobOf("DM_ANSWER"))).not.toContain("wa.me");
    expect(jobOf("DM_ANSWER")?.recipientId).toBe("777");
    expect(smartTry).not.toHaveBeenCalled();
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
  });

  it("the same link again does not resend the photos", async () => {
    world.products = [withPhotos];
    db.outboxJob.count.mockImplementation(async (a: { where: { id?: string } }) => (a.where.id ? 1 : 0));
    world.msg = { ...chat("TELEGRAM", "/start"), boundProductId: "p1" };
    await processMessage("d1", { classify: vi.fn() as unknown as Classify });
    expect(kinds()).toEqual(["DM_ANSWER"]);
  });

  it("a sold-out linked product goes to the owner's pile and offers the other product", async () => {
    world.products = [dress([v("M", false)]), scarf];
    world.msg = { ...chat("TELEGRAM", "/start"), boundProductId: "p1" };
    await processMessage("d1", { classify: vi.fn() as unknown as Classify });
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Blue scarf");
    expect(lastOutcome()).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "needs_you" });
  });

  it("a product named in the text is the product, looked up by name for this shop", async () => {
    world.products = [dress([v("M", true)])];
    world.msg = chat("TELEGRAM", "Red dress, how much?", { aiReplies: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Red dress");
    expect(db.product.findMany).toHaveBeenCalled();
  });

  it("with no product named, the chat's own history (platform TELEGRAM, this chat id) binds it", async () => {
    world.products = [dress([v("M", true)])];
    db.conversationMessage.findFirst.mockResolvedValue({ boundProductId: "p1" });
    world.msg = chat("TELEGRAM", "and the price?", { aiReplies: false });
    await processMessage("d1", { classify: labelled("QUESTION", "price") });
    expect(db.conversationMessage.findFirst.mock.calls.some((c) => c[0].where.platform === "TELEGRAM" && c[0].where.authorId === "777" && c[0].where.boundProductId)).toBe(true);
    expect(textOf(jobOf("DM_ANSWER"))).toContain("Red dress");
  });

  it("never links the shop's WhatsApp page, even when the workspace has a WhatsApp number", async () => {
    world.products = [dress([v("M", true)])];
    world.msg = chat("TELEGRAM", "Red dress, how much?", { aiReplies: false, tenant: { slug: "shop", whatsappNumber: "9647701234567", region: "IQ" } });
    const tenant = { slug: "shop", whatsappNumber: "9647701234567", region: "IQ" };
    await processMessage("d1", { classify: labelled("ORDER", "order") });
    expect(textOf(jobOf("DM_ANSWER")) ?? "").not.toContain("/w/");
    // the same shop's Messenger buyer does get it
    world.jobs = [];
    world.bound = true;
    world.msg = chat("META_FACEBOOK", "Red dress, how much?", { aiReplies: false, tenant });
    await processMessage("d1", { classify: labelled("ORDER", "order") });
    expect(textOf(jobOf("DM_ANSWER")) ?? "").toContain("/w/");
  });

  it("shows the typing sign while the assistant composes, for Telegram only", async () => {
    world.msg = chat("TELEGRAM", "hello?");
    await processMessage("d1", { classify: labelled("QUESTION", "other") });
    expect(typing).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }), "777");
    typing.mockClear();
    world.msg = chat("WHATSAPP", "hello?");
    await processMessage("d1", { classify: labelled("QUESTION", "other") });
    expect(typing).not.toHaveBeenCalled();
  });
});

describe("Telegram commands", () => {
  it.each([["/products", "show my products"], ["/order", "I want to place an order"], ["/contact@MyBot", "how can I contact you"], ["/location", "where is your shop"]])(
    "%s reaches the assistant as a plain request",
    async (cmd, plain) => {
      world.msg = chat("TELEGRAM", cmd);
      const classify = vi.fn(async () => ({ type: "QUESTION", intent: "other", language: "en", confidence: 0.9 })) as unknown as Classify;
      await processMessage("d1", { classify });
      expect(vi.mocked(classify as unknown as (t: string) => Promise<unknown>).mock.calls[0][0]).toBe(plain);
    },
  );

  it.each(["WHATSAPP", "META_FACEBOOK", "META_INSTAGRAM"])("%s: the same words are left exactly as typed", async (platform) => {
    for (const text of ["/products", "/start"]) {
      world.msg = chat(platform, text);
      const classify = vi.fn(async () => ({ type: "OTHER", intent: "none", language: "en", confidence: 0.9 })) as unknown as Classify;
      await processMessage("d1", { classify });
      expect(vi.mocked(classify as unknown as (t: string) => Promise<unknown>).mock.calls[0][0]).toBe(text);
    }
  });
});

describe("Telegram order buttons", () => {
  const collecting = { id: "o1", productId: "p1", customerName: "Ali Hassan", phone: "07701234567", city: "erbil", address: "Street 5", productName: "Red dress", variantLabel: "M", amountMinor: 25000, currency: "IQD", collect: "confirm" };

  it("a tap on Cancel closes the order and says so, exactly as on WhatsApp", async () => {
    for (const platform of ["TELEGRAM", "WHATSAPP"]) {
      world.jobs = [];
      db.order.update.mockClear();
      db.order.findFirst.mockResolvedValue(collecting);
      world.msg = chat(platform, "Cancel order");
      await processMessage("d1", { classify: labelled("OTHER", "none"), payload: "gt:cancel:en" });
      expect(db.order.update).toHaveBeenCalledWith({ where: { id: "o1" }, data: { status: "CANCELLED", collect: "done" } });
      expect(textOf(jobOf("DM_ANSWER"))).toContain("cancelled");
      world.outcomes = [];
      world.msg = null;
    }
  });

  it("a tap on Cancel is ignored on Messenger (its buttons are other ones)", async () => {
    db.order.findFirst.mockResolvedValue(collecting);
    world.msg = chat("META_FACEBOOK", "Cancel order");
    await processMessage("d1", { classify: labelled("OTHER", "none"), payload: "gt:cancel:en" });
    expect(db.order.update).not.toHaveBeenCalledWith({ where: { id: "o1" }, data: { status: "CANCELLED", collect: "done" } });
  });

  it("the confirm summary carries the three order buttons as inline buttons (quick replies), never wa_buttons", async () => {
    process.env.SHOP_QUICK_REPLIES = "1";
    try {
      db.order.findFirst.mockResolvedValue({ ...collecting, collect: "ask" });
      world.products = [dress([v("M", true)])];
      world.msg = chat("TELEGRAM", "yes");
      await processMessage("d1", { classify: labelled("OTHER", "none") });
      const message = jobOf("DM_ANSWER")?.payload.message as { wa_buttons?: unknown; quick_replies?: { payload: string }[] } | undefined;
      expect(message?.wa_buttons).toBeUndefined();
      expect(message?.quick_replies?.map((q) => q.payload)).toEqual(["gt:ok:ckb", "gt:address:ckb", "gt:cancel:ckb"]);
    } finally {
      delete process.env.SHOP_QUICK_REPLIES;
    }
  });

  it("withTelegramButtons turns the WhatsApp shape into quick replies and leaves every other payload alone", () => {
    const wa = { recipientId: "1", message: { text: "x", wa_buttons: [{ type: "reply", reply: { id: "gt:ok:en", title: "Confirm" } }] } };
    expect(withTelegramButtons(wa as never)).toEqual({ recipientId: "1", message: { text: "x", quick_replies: [{ content_type: "text", title: "Confirm", payload: "gt:ok:en" }] } });
    const plain = { recipientId: "1", message: { text: "x" } };
    expect(withTelegramButtons(plain as never)).toBe(plain);
    const urls = { recipientId: "1", urls: ["u"] };
    expect(withTelegramButtons(urls as never)).toBe(urls);
  });
});

describe("catch-up after the bot's rest", () => {
  const late = { id: "m9", direction: "INBOUND", outcome: "SKIPPED", outcomeReason: "thread_paused", commentType: null, createdAt: new Date(Date.now() - 20 * 60_000) };
  beforeEach(() => {
    db.conversationMessage.updateMany.mockResolvedValue({ count: 1 });
    vi.mocked(classifyText).mockResolvedValue({ type: "QUESTION", intent: "other", language: "en", confidence: 0.9 } as never);
    smartSays("Sorry for the wait.");
  });

  it("answers the Telegram message that arrived during the rest, looked up by platform TELEGRAM", async () => {
    db.conversationMessage.findFirst.mockResolvedValueOnce(late);
    world.msg = { ...chat("TELEGRAM", "are you there?"), id: "m9" };
    expect(await answerMissed("s1", "777", new Date(Date.now() - 3_600_000), new Date(), "TELEGRAM")).toBe(true);
    expect(db.conversationMessage.findFirst.mock.calls[0][0].where).toMatchObject({ platform: "TELEGRAM", authorId: "777", channelType: "DM" });
    expect(textOf(jobOf("DM_ANSWER"))).toBe("Sorry for the wait.");
  });

  it("without the platform argument it is the WhatsApp catch-up, as before", async () => {
    db.conversationMessage.findFirst.mockResolvedValueOnce(null);
    expect(await answerMissed("s1", "777", new Date(Date.now() - 3_600_000))).toBe(false);
    expect(db.conversationMessage.findFirst.mock.calls[0][0].where).toMatchObject({ platform: "WHATSAPP" });
  });

  it("the sweep looks at Telegram rests only when the Telegram switch is on", async () => {
    db.threadPause.findMany.mockImplementation(async (a: { where: { platform: string } }) =>
      a.where.platform === "TELEGRAM" ? [{ tenantId: "t1", threadKey: "777", createdAt: new Date(Date.now() - 3_600_000) }] : [],
    );
    db.store.findFirst.mockResolvedValue({ id: "s1" });
    db.conversationMessage.findFirst.mockResolvedValue(null);
    await sweepMissed();
    expect(db.threadPause.findMany.mock.calls.map((c) => c[0].where.platform)).toEqual(["WHATSAPP"]);
    process.env.TELEGRAM_ENABLED = "1";
    try {
      db.threadPause.findMany.mockClear();
      await sweepMissed();
      expect(db.threadPause.findMany.mock.calls.map((c) => c[0].where.platform)).toEqual(["WHATSAPP", "TELEGRAM"]);
      expect(db.store.findFirst.mock.calls.at(-1)?.[0].where).toMatchObject({ tenantId: "t1", tgBotId: { not: null }, automationEnabled: true });
    } finally {
      delete process.env.TELEGRAM_ENABLED;
    }
  });
});
