import { beforeEach, describe, expect, it, vi } from "vitest";

// The bot going quiet in the middle of a chat (a real shop): a one-word answer to its own question, a complaint the owner said
// how to answer, and the loop stop. A WhatsApp chat run through processMessage with a fake database; no model is called.

const world = vi.hoisted(() => ({
  msg: null as Record<string, unknown> | null,
  outcomes: [] as { outcome: string; outcomeReason: string | null }[],
  jobs: [] as string[],
  asked: null as string | null,
  recent: 0, threeHours: 0,
  paused: 0,
  next: 0,
}));
const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), findMany: f(), update: f(), count: f(), findFirst: f() },
    threadPause: { count: f(), create: f(), findFirst: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f(), updateMany: f() },
    shopRule: { findMany: f() },
    ruleRun: { findMany: f(), create: f(), findUnique: f(), updateMany: f() },
    usage: { findMany: f() },
  };
});
const smartTry = vi.hoisted(() => vi.fn());
const wroteInApp = vi.hoisted(() => vi.fn());
const accountFor = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2027-01-01") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob: vi.fn(async () => undefined) }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/wrote-in-app", () => ({ wroteInApp }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor, fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry }));
vi.mock("@/lib/shop/smart-room", () => ({ smartShortage: vi.fn(async () => false) }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn(async () => undefined) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));
const completeJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/provider", () => ({ completeJson }));
vi.mock("@/lib/billing/ai-room", () => ({ noteAiRoom: vi.fn() }));

import { answersComplaints, isNudge, neverSilent } from "@/lib/shop/chat-turn";
import { processMessage, type Classify } from "@/lib/shop/pipeline";

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: true, aiBrief: null as string | null, defaultDm: null,
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region: "IQ" },
};
const labelled = (type: string, confidence = 0.9, intent = "none"): Classify => (async () => ({ type, intent, language: "ckb", confidence })) as unknown as Classify;
const run = async (content: string, classify: Classify, over: Record<string, unknown> = {}, platform = "WHATSAPP") => {
  world.msg = {
    id: "d1", storeId: "s1", platform, direction: "INBOUND", outcome: null, authorId: "u1", authorHandle: "Ali", parentCommentId: null, createdAt: new Date(),
    channelType: "DM", externalThreadId: "u1", externalMessageId: "mid1", content, store: { ...store, ...over },
  };
  await processMessage("d1", { classify });
  return world.outcomes.at(-1);
};
const askedRead = () => db.outboxJob.findFirst.mock.calls.filter(([a]) => a.where.status === "SENT" && a.where.recipientId === "u1");
const COMPLAINTS = "ئەگەر گلەیی هەبوو داوای لێبوردن بکە و بڵێ تەماشای دەکەین";

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(world, { msg: null, outcomes: [], jobs: [], asked: null, recent: 0, threeHours: 0, paused: 0, next: 0 });
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.update.mockImplementation(async (a: { data: { outcome: string; outcomeReason: string | null } }) => void world.outcomes.push({ outcome: a.data.outcome, outcomeReason: a.data.outcomeReason }));
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.conversationMessage.findMany.mockResolvedValue([]);
  db.threadPause.count.mockImplementation(async () => world.paused);
  // The day's cap counts by status; the loop stop by the buyer.
  db.outboxJob.count.mockImplementation(async (a: { where: { recipientId?: string; createdAt?: { gt: Date } } }) => {
    if (!a.where.recipientId) return 0;
    return Date.now() - a.where.createdAt!.gt.getTime() > 3_600_000 ? Math.max(world.recent, world.threeHours) : world.recent;
  });
  db.outboxJob.create.mockImplementation(async (a: { data: { payload: { message?: { text?: string } } } }) => {
    world.jobs.push(a.data.payload.message?.text ?? "");
    return { id: `job${++world.next}` };
  });
  db.outboxJob.findFirst.mockImplementation(async (a: { where: { status?: string } }) => (a.where.status === "SENT" && world.asked ? { payload: { message: { text: world.asked } } } : null));
  db.outboxJob.findMany.mockResolvedValue([]);
  db.product.findMany.mockResolvedValue([]);
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockResolvedValue(null);
  db.shopRule.findMany.mockResolvedValue([]);
  db.ruleRun.findMany.mockResolvedValue([]);
  db.usage.findMany.mockResolvedValue([]);
  smartTry.mockResolvedValue({ text: "باشە", needsOwner: false, unclear: false, model: "m" });
});

describe("a buyer still waiting for an answer", () => {
  const row = (content: string, over: Record<string, unknown> = {}) => ({ direction: "INBOUND", outcome: "FLAGGED", outcomeReason: "no_product", createdAt: new Date(Date.now() - 3_600_000), content, ...over });
  // Newest first, as the database gives them.
  const before = (over: Record<string, unknown> = {}) =>
    db.conversationMessage.findMany.mockResolvedValue([row("[image] چۆن داوای کەم؟", over), row("[image]"), row("نرخەکەی؟"), row("کۆن", { outcome: "AUTO_REPLIED", outcomeReason: null }), row("کۆنتر")]);

  it("is answered when they only send a question mark", async () => {
    before();
    expect(await run("…?", labelled("OTHER", 0.4))).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    // The model is given the words that wait, not the "?".
    expect(smartTry.mock.calls[0][0]).toMatchObject({ message: "نرخەکەی؟\nچۆن داوای کەم؟" });
    expect(wroteInApp).not.toHaveBeenCalled();
    const q = db.conversationMessage.findMany.mock.calls[0][0];
    expect(q.where).toMatchObject({ storeId: "s1", platform: "WHATSAPP", channelType: "DM", authorId: "u1", id: { not: "d1" } });
    expect(Date.now() - q.where.createdAt.gt.getTime()).toBeLessThan(86_401_000);
  });

  it("has the waiting words answered when the label is sure too", async () => {
    before();
    expect((await run("؟", labelled("QUESTION", 0.9)))?.outcome).toBe("AUTO_REPLIED");
    expect(smartTry.mock.calls[0][0].message).toContain("چۆن داوای کەم؟");
  });

  it("has words answered that waited with a product in the chat too", async () => {
    for (const outcomeReason of ["low_confidence", "other", "negotiation", "ai_limit"]) {
      before({ outcomeReason });
      expect((await run("?", labelled("OTHER", 0.4)))?.outcome, outcomeReason).toBe("AUTO_REPLIED");
    }
  });

  it("is never answered a second time after the owner answered in the Instagram or Messenger app", async () => {
    accountFor.mockResolvedValue({ platform: "META_INSTAGRAM", accountId: "ig", token: "t" });
    for (const [wrote, outcome] of [[true, "FLAGGED"], [null, "FLAGGED"], ["token", "FLAGGED"], [false, "AUTO_REPLIED"]] as const) {
      before();
      wroteInApp.mockResolvedValue(wrote);
      expect((await run("?", labelled("OTHER", 0.4), {}, "META_INSTAGRAM"))?.outcome, String(wrote)).toBe(outcome);
    }
    expect(wroteInApp.mock.calls[0][0]).toMatchObject({ storeId: "s1", authorId: "u1" });
    // Not with a sure label either, nor where the owner wants no silence: they did answer.
    smartTry.mockClear();
    before();
    wroteInApp.mockResolvedValue(true);
    await run("?", labelled("QUESTION", 0.9), {}, "META_INSTAGRAM");
    await run("?", labelled("OTHER", 0.4), { aiBrief: "بێدەنگ مەبە" }, "META_INSTAGRAM");
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("has only the words answered that came after the owner last took the chat over", async () => {
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    db.conversationMessage.findMany.mockResolvedValue([row("کەی دەگات؟", { createdAt: at(10) }), row("نرخەکەی؟", { createdAt: at(90) })]);
    db.threadPause.findFirst.mockResolvedValue({ createdAt: at(60) });
    await run("?", labelled("OTHER", 0.4));
    expect(smartTry.mock.calls[0][0].message).toBe("کەی دەگات؟");
  });

  it("is left alone when nobody is waiting, the chat is the owner's, or it is a complaint on their pile", async () => {
    for (const over of [{ outcome: "AUTO_REPLIED", outcomeReason: null }, { direction: "OUTBOUND", outcome: null }, { outcomeReason: "complaint" }, { outcomeReason: "needs_you" }]) {
      before(over);
      expect((await run("؟", labelled("OTHER", 0.4)))?.outcome, JSON.stringify(over)).toBe("FLAGGED");
    }
    for (const rows of [[], [row("[image]")], [row("👍")]]) {
      db.conversationMessage.findMany.mockResolvedValue(rows);
      expect((await run("?", labelled("OTHER", 0.4)))?.outcome).toBe("FLAGGED");
    }
    before();
    await run("باشە", labelled("OTHER", 0.4));
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("knows a question mark alone", () => {
    for (const s of ["?", "؟؟", "…?", " ?! ", "...؟"]) expect(isNudge(s), s).toBe(true);
    for (const s of ["", "...", "!", "نرخ؟", "👍?"]) expect(isNudge(s), s).toBe(false);
  });
});

describe("an owner who wants no message left without an answer", () => {
  const BRIEF = "بڵێ بەڕێزم.\nبێدەنگ مەبە، جگە لە ستیکەر/ئیمۆجی. گلەیی/نەتزانی/لۆگۆ: «ببوورە بەڕێزم، ئێستا بۆت دەپشکنم».";

  it("has thanks and unsure words answered too", async () => {
    // Thanks get fixed words back and cost no AI.
    expect(await run("دەست خۆش", labelled("PRAISE", 0.93), { aiBrief: BRIEF })).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(world.jobs.at(-1)).toMatch(/سوپاس|دەستت خۆش/);
    expect(smartTry).not.toHaveBeenCalled();
    for (const [q, type, sure] of [["Kamera", "OTHER", 0.4], ["?", "OTHER", 0.4]] as const) {
      expect((await run(q, labelled(type, sure), { aiBrief: BRIEF }))?.outcome, q).toBe("AUTO_REPLIED");
    }
  });

  it("says with the thanks that an order still waits for its yes", async () => {
    db.order.findFirst.mockResolvedValue({ id: "o1", productId: null, productName: "کوپ", customerName: "ئەحمەد", phone: "964750", city: "erbil", address: "x", variantLabel: "", amountMinor: 7000, currency: "IQD", deliveryFeeMinor: 0, collect: "confirm", status: "NEW" });
    completeJson.mockResolvedValue({ data: {} });
    await run("دەست خۆش", labelled("PRAISE", 0.93), { aiBrief: BRIEF });
    expect(world.jobs.at(-1)).toMatch(/(سوپاس|دەستت خۆش)[\s\S]*«بەڵێ»/);
  });

  it("has emoji, spam and abuse left alone, and nothing changes for other shops", async () => {
    for (const [q, type] of [["👍", "PRAISE"], ["کڕین لێرە بکە", "SPAM"], ["گەمژە", "ABUSE"]] as const) await run(q, labelled(type), { aiBrief: BRIEF });
    await run("دەست خۆش", labelled("PRAISE"), { aiBrief: "بە کورتی وەڵام بدەرەوە" });
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("is read from the instructions, and its opposite is not", () => {
    for (const s of [BRIEF, "وەڵامی هەموو نامەیەک بدەرەوە", "رد على كل رسالة", "جاوب على جميع الرسائل", "Answer every message", "never stay silent", "لا تترك أي رسالة بدون رد", "لا تسكت"]) expect(neverSilent(s), s).toBe(true);
    for (const s of [null, "", "وەڵامی هەموو نامەیەک مەدەرەوە", "Do not answer every message", "لا ترد على كل رسالة", "نرخ بڵێ", "لا تترك العنوان فارغاً", "لا تترك ملاحظة على الطلب", "لا تترك الزبون ينتظر طويلا", "وەڵامی هەموو کەس نادەیتەوە", "نابێت وەڵامی هەموو نامەیەک بدەیتەوە", "ليس من الضروري أن ترد على كل الرسائل", "مو لازم تجاوب على كل الرسائل", "You don't need to reply to every message"]) expect(neverSilent(s), String(s)).toBe(false);
    // "do not be silent" beside the word complaint is no order to leave complaints alone
    expect(answersComplaints("گلەیی: بێدەنگ مەبە و داوای لێبوردن بکە")).toBe(true);
    expect(answersComplaints("گلەیی: بێدەنگ بە")).toBe(false);
  });
});

describe("a short answer to our own question", () => {
  it("is answered although the label is unsure", async () => {
    world.asked = "بۆ کام شار بگەیەنین؟";
    expect(await run("هەولێر", labelled("OTHER", 0.5))).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: null });
    expect(world.jobs).toEqual(["باشە"]);
    const where = askedRead()[0][0].where;
    expect(where).toMatchObject({ storeId: "s1", recipientId: "u1", status: "SENT", kind: { in: ["DM_ANSWER", "PRIVATE_REPLY"] } });
    expect(Date.now() - where.updatedAt.gt.getTime()).toBeLessThan(86_401_000);
  });

  it("stays quiet when we asked nothing", async () => {
    world.asked = "سوپاس";
    expect((await run("کوپ", labelled("OTHER", 0.4)))?.outcome).toBe("FLAGGED");
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("does not look for a question for a long message, praise, an unread one, or a sure label", async () => {
    world.asked = "کام بەرهەم؟";
    await run("x".repeat(41), labelled("OTHER", 0.4));
    await run("جوانە", labelled("PRAISE", 0.4));
    await run("کوپ", (async () => null) as Classify);
    expect(smartTry).not.toHaveBeenCalled();
    await run("کوپ", labelled("OTHER", 0.9));
    expect(askedRead()).toHaveLength(0);
  });

  it("stays quiet in a chat the owner took over", async () => {
    world.asked = "کام بەرهەم؟";
    world.paused = 1;
    expect((await run("کوپ", labelled("ORDER", 0.55)))?.outcomeReason).toBe("thread_paused");
    expect(smartTry).not.toHaveBeenCalled();
  });
});

describe("no limit on answering a person", () => {
  it("only 30 answers in ten minutes, or 150 in three hours, are a bot talking back", async () => {
    world.recent = 29;
    expect((await run("ناونیشانم", labelled("QUESTION")))?.outcome).toBe("AUTO_REPLIED");
    expect(smartTry).toHaveBeenCalledTimes(1);
    // A long chat is no loop: 140 answers in three hours, 5 of them in the last ten minutes.
    Object.assign(world, { recent: 5, threeHours: 140 });
    expect((await run("ناونیشانم", labelled("QUESTION")))?.outcome).toBe("AUTO_REPLIED");
    // A slow bot answers every 25 seconds for hours.
    Object.assign(world, { recent: 24, threeHours: 150 });
    expect(await run("ناونیشانم", labelled("QUESTION"))).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
  });

  it("tells the owner about a message left only because of it", async () => {
    world.recent = 30;
    expect(await run("ناونیشانم", labelled("QUESTION"))).toEqual({ outcome: "FLAGGED", outcomeReason: "needs_you" });
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("leaves the reason of a message that would not be answered anyway", async () => {
    world.recent = 30;
    expect((await run("زۆر جوانە", labelled("PRAISE")))?.outcomeReason).toBe("no_product");
    expect((await run("کوپ", labelled("OTHER", 0.4)))?.outcomeReason).toBe("no_product");
  });
});

describe("a complaint", () => {
  it("is answered when the owner said what to do, and stays with the owner", async () => {
    expect(await run("بۆچی وەڵامم نادەنەوە", labelled("COMPLAINT"), { aiBrief: COMPLAINTS })).toEqual({ outcome: "AUTO_REPLIED", outcomeReason: "complaint" });
    expect(world.jobs).toEqual(["باشە"]);
  });

  it("waits for the owner without such words, or with an unsure label", async () => {
    expect(await run("بۆچی وەڵامم نادەنەوە", labelled("COMPLAINT"), { aiBrief: "وەڵامی هەموو نامەیەک بدەرەوە" })).toEqual({ outcome: "FLAGGED", outcomeReason: "complaint" });
    await run("بۆچی وەڵامم نادەنەوە", labelled("COMPLAINT", 0.4), { aiBrief: COMPLAINTS });
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("keeps its name when the model gives nothing or the loop stop holds it", async () => {
    smartTry.mockResolvedValue(null);
    expect(await run("خراپە", labelled("COMPLAINT"), { aiBrief: COMPLAINTS })).toEqual({ outcome: "FLAGGED", outcomeReason: "complaint" });
    smartTry.mockClear();
    world.recent = 30;
    expect(await run("خراپە", labelled("COMPLAINT"), { aiBrief: COMPLAINTS })).toEqual({ outcome: "FLAGGED", outcomeReason: "complaint" });
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("is the owner's own when they say not to answer it", () => {
    for (const s of ["ئەگەر گلەیی هەبوو وەڵام مەدەرەوە، خۆم وەڵامی دەدەمەوە", "گلەیی: جواب مەدە", "If someone complains, do not reply", "الشكاوى لا ترد عليها"]) expect(answersComplaints(s), s).toBe(false);
    // "no promise of compensation" is no order to be silent, and neither is a rule about something else
    for (const s of ["گلەیی: «ببوورە، ئێستا بۆت دەپشکنم»، بەڵێنی قەرەبوو مەدە.", "وەڵامی سیاسەت مەدەرەوە.\nگلەیی: داوای لێبوردن بکە"]) expect(answersComplaints(s), s).toBe(true);
  });

  it("knows the words owners write", () => {
    for (const s of [COMPLAINTS, "ئەگەر سکاڵایان هەبوو", "عند الشكوى اعتذر", "الشكاوى", "لو الزبون يشتكي", "If they complain, apologise"]) expect(answersComplaints(s), s).toBe(true);
    for (const s of [null, "", "وەڵامی هەموو نامەیەک بدەرەوە", "نرخی گەیاندن ٥ هەزار"]) expect(answersComplaints(s), String(s)).toBe(false);
  });
});

describe("an order with no product", () => {
  it("gets the phone from the chat it was opened in", async () => {
    db.order.findFirst.mockImplementation(async (a: { where: { productId?: null } }) => (a.where.productId === null ? { id: "o1", phone: null, city: null, address: null } : null));
    await run("دەوێت", labelled("ORDER"), { aiReplies: false });
    expect(db.order.updateMany.mock.calls.map(([a]) => a.data)).toEqual([]);
    world.msg = null;
    await run("هەولێر گەڕەکی ئازادی 0750 123 4567", labelled("OTHER"), { aiReplies: false });
    expect(db.order.updateMany.mock.calls.map(([a]) => a.data)).toEqual([{ phone: "9647501234567" }, { city: "erbil" }, { address: "هەولێر گەڕەکی ئازادی" }]);
    expect(world.jobs).toEqual([]);
  });

  it("is left alone when the bot is out of the chat", async () => {
    world.paused = 1;
    await run("0750 123 4567", labelled("OTHER"));
    expect(db.order.findFirst).not.toHaveBeenCalled();
  });
});
