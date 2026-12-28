import { beforeEach, describe, expect, it, vi } from "vitest";

// The AI notice, through the real pipeline: a fake database that remembers the jobs, the real gate, policy and job builder, and a
// smart reply that always says the same thing. What is pinned: an Iraqi or unknown shop sends exactly what it sent before.

type Job = { id: string; kind: string; status: string; recipientId: string | null; authorId: string | null; payload: { text?: string; fallbackText?: string; aiNotice?: boolean; message?: { text?: string } } };
const world = vi.hoisted(() => ({ msg: null as Record<string, unknown> | null, jobs: [] as Job[], product: null as Record<string, unknown> | null }));
const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), update: f(), count: f(), findFirst: f() },
    postAutomation: { findUnique: f(), count: f() },
    threadPause: { count: f() },
    outboxJob: { count: f(), create: f(), findFirst: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    automationTemplate: { findUnique: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f() },
    store: { findFirst: f(), update: f() },
  };
});
const smartTry = vi.hoisted(() => vi.fn());
const currentWorkspace = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/shop/outbox", () => ({ runJob: vi.fn(async (id: string) => void world.jobs.filter((j) => j.id === id).forEach((j) => (j.status = "SENT"))) }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(async () => null) }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn() }));
vi.mock("@/lib/shop/tenant-plans", () => ({ planInForce: vi.fn(async () => ({ own: "FREE", ai: null, caps: { posts: 3 } })), capsOfStore: vi.fn(async () => ({ aiVaryPerMonth: 0, smartPerMonth: 100 })) }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/app/app/data", () => ({ currentWorkspace }));
vi.mock("@/lib/i18n", async () => { const { en } = await import("@/lib/i18n/en"); return { dict: () => en, getLang: async () => "en" }; });
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { saveStoreSettingsAction } from "@/app/app/automation/actions";
import { storeView } from "@/app/app/automation/store-view";
import { AI_NOTICE, noticeOn, tellBuyer, withNotice } from "@/lib/shop/ai-notice";
import { LANGS } from "@/lib/shop/money";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { buildSystem, type SmartInput } from "@/lib/shop/smart";

const shop = (region: string | null, over: object = {}) => ({
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: null, igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: true, aiBrief: null, aiNotice: false, defaultDm: "Default DM",
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region }, ...over,
});
const PLATFORMS = ["META_FACEBOOK", "META_INSTAGRAM", "WHATSAPP"] as const;
let n = 0;
const base = (store: object, platform: string) => ({ id: `m${++n}`, storeId: "s1", platform, direction: "INBOUND", outcome: null, authorId: "u1", authorHandle: "Ali", parentCommentId: null, createdAt: new Date(), store });
const chat = (store: object, platform = "META_INSTAGRAM", content = "do you have this in a bigger size?") => ({ ...base(store, platform), channelType: "DM", externalThreadId: "u1", externalMessageId: `mid${n}`, content });
const comment = (store: object, platform = "META_FACEBOOK") => ({ ...base(store, platform), channelType: "COMMENT", externalThreadId: "post1", externalMessageId: `c${n}`, content: "how much is it?" });
const labelled = (type = "QUESTION", intent = "other", language = "en"): Classify => (async () => ({ type, intent, language, confidence: 0.9 })) as unknown as Classify;

const handle = async (msg: Record<string, unknown>, classify = labelled()) => {
  const before = world.jobs.length;
  world.msg = msg;
  await processMessage(msg.id as string, { classify });
  return world.jobs.slice(before);
};
const textOf = (j?: Job) => j?.payload.text ?? j?.payload.message?.text;
const of = (jobs: Job[], kind: string) => jobs.find((j) => j.kind === kind);

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(world, { msg: null, jobs: [], product: null });
  delete process.env.SHOP_RULES_ENABLED;
  smartTry.mockImplementation(async (c: { kind: string }) => ({ text: c.kind === "public" ? "Check your messages" : "Hello there", needsOwner: false, unclear: false, model: "x" }));
  db.conversationMessage.findUnique.mockImplementation(async () => world.msg);
  db.conversationMessage.count.mockResolvedValue(0);
  db.conversationMessage.findFirst.mockResolvedValue(null);
  db.postAutomation.findUnique.mockImplementation(async () => ({ id: "pa1", enabled: true, productId: world.product ? "p1" : null, templateId: null, postCreatedAt: new Date(Date.now() - 3_600_000), activeUntil: new Date(Date.now() + 86_400_000) }));
  db.postAutomation.count.mockResolvedValue(0);
  db.threadPause.count.mockResolvedValue(0);
  db.product.findUnique.mockImplementation(async () => world.product);
  db.product.findMany.mockResolvedValue([]);
  db.automationTemplate.findUnique.mockResolvedValue(null);
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockResolvedValue(null);
  db.outboxJob.findFirst.mockImplementation(async () => (world.product ? { message: { boundProductId: "p1" } } : null));
  db.outboxJob.create.mockImplementation(async (a: { data: Omit<Job, "id" | "status" | "authorId"> }) => {
    const job: Job = { ...a.data, id: `job${world.jobs.length + 1}`, status: "PENDING", recipientId: a.data.recipientId ?? null, authorId: (world.msg?.authorId as string | null) ?? null };
    world.jobs.push(job);
    return { id: job.id };
  });
  // Only the question "was this buyer told?" matters here; the other counts (caps, floods, photos) are none.
  db.outboxJob.count.mockImplementation(async (a: { where: { payload?: { path: string[] }; kind?: { in: string[] }; OR?: { recipientId?: string; message?: { authorId: string } }[] } }) =>
    a.where.payload?.path[0] !== "aiNotice"
      ? 0
      : world.jobs.filter((j) => j.status === "SENT" && j.payload.aiNotice && a.where.kind!.in.includes(j.kind) && a.where.OR!.some((o) => o.recipientId === j.recipientId || (o.message && o.message.authorId === j.authorId))).length,
  );
});

describe("a shop outside Iraq", () => {
  it.each(PLATFORMS)("says it once in a chat on %s", async (platform) => {
    expect(textOf(of(await handle(chat(shop("outside"), platform)), "DM_ANSWER"))).toBe(`${AI_NOTICE.en}\n\nHello there`);
    expect(textOf(of(await handle(chat(shop("outside"), platform)), "DM_ANSWER"))).toBe("Hello there");
  });
  it("says it in the first private message and in the first public line to a commenter, then no more, in the chat either", async () => {
    const first = await handle(comment(shop("outside")));
    expect(textOf(of(first, "PRIVATE_REPLY"))).toBe(`${AI_NOTICE.en}\n\nHello there`);
    expect(textOf(of(first, "PUBLIC_REPLY"))).toBe(`${AI_NOTICE.en}\n\nCheck your messages`);
    const second = await handle(comment(shop("outside")));
    expect(textOf(of(second, "PRIVATE_REPLY"))).toBe("Hello there");
    expect(textOf(of(second, "PUBLIC_REPLY"))).toBe("Check your messages");
    expect(textOf(of(await handle(chat(shop("outside"), "META_FACEBOOK")), "DM_ANSWER"))).toBe("Hello there");
  });
  it("speaks the reply's language", async () => {
    expect(textOf(of(await handle(chat(shop("outside")), labelled("QUESTION", "other", "ar")), "DM_ANSWER"))).toBe(`${AI_NOTICE.ar}\n\nHello there`);
    // A very short first message: its own language, not the Sorani default.
    world.jobs = [];
    const [job] = await handle(chat(shop("outside"), "WHATSAPP", "hi"));
    expect(textOf(job)).toContain(AI_NOTICE.en);
    expect(smartTry.mock.lastCall![0]).toMatchObject({ lang: "en" });
  });
  it("says it on the fixed texts too, and sends a product card as text so that the line fits", async () => {
    smartTry.mockResolvedValue(null);
    expect(textOf(of(await handle(comment(shop("outside"))), "PRIVATE_REPLY"))).toBe(`${AI_NOTICE.en}\n\nDefault DM`);
    world.jobs = [];
    world.product = { id: "p1", name: "Bag", active: true, photos: ["https://x/1.jpg"], variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] };
    const card = of(await handle(comment(shop("outside")), labelled("QUESTION", "price")), "PRIVATE_REPLY");
    expect(textOf(card)?.startsWith(`${AI_NOTICE.en}\n\n`)).toBe(true);
    expect(textOf(card)).toContain("Bag");
  });
  it("puts the answer with the line before the photos", async () => {
    world.product = { id: "p1", name: "Bag", active: true, photos: ["https://x/1.jpg"], variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] };
    expect((await handle(chat(shop("outside")), labelled("QUESTION", "price"))).map((j) => j.kind).slice(0, 2)).toEqual(["DM_ANSWER", "DM_PHOTOS"]);
  });
  it("tells the buyer again when the first one never went out", async () => {
    await handle(chat(shop("outside")));
    world.jobs[0].status = "FAILED";
    expect(textOf(of(await handle(chat(shop("outside"))), "DM_ANSWER"))).toContain(AI_NOTICE.en);
  });
});

describe("every other shop", () => {
  it.each([["iraq"], ["unknown"], [null]])("sends what it always sent (%s)", async (region) => {
    expect((await handle(chat(shop(region)))).map((j) => j.payload)).toEqual([{ recipientId: "u1", message: { text: "Hello there" } }]);
    const jobs = await handle(comment(shop(region)));
    expect(textOf(of(jobs, "PRIVATE_REPLY"))).toBe("Hello there");
    expect(textOf(of(jobs, "PUBLIC_REPLY"))).toBe("Check your messages");
    expect(db.outboxJob.count.mock.calls.some(([a]) => a.where.payload)).toBe(false);
  });
  it("says it when its owner switched it on", async () => {
    expect(textOf(of(await handle(chat(shop("iraq", { aiNotice: true }))), "DM_ANSWER"))).toBe(`${AI_NOTICE.en}\n\nHello there`);
    expect(noticeOn({ aiNotice: true, tenant: { region: null } })).toBe(true);
    expect(noticeOn({ aiNotice: false, tenant: { region: "unknown" } })).toBe(false);
  });
});

describe("the line itself", () => {
  it("is one short line in every language a shop answers in, and keeps the buttons of the message", () => {
    for (const l of LANGS) expect(AI_NOTICE[l].length > 20 && AI_NOTICE[l].length <= 110 && !AI_NOTICE[l].includes("\n"), l).toBe(true);
    const buttons = [{ content_type: "text" as const, title: "Price", payload: "x" }];
    expect(withNotice({ kind: "DM_ANSWER", payload: { recipientId: "u", message: { text: "Hi", quick_replies: buttons } } }, "en").payload.message).toEqual({ text: `${AI_NOTICE.en}\n\nHi`, quick_replies: buttons });
  });
});

describe("a language with no fixed phrases", () => {
  const job = { kind: "DM_ANSWER" as const, payload: { recipientId: "u", message: { text: "Bonjour" } } };
  const said = async (tongue?: string) => {
    const [out] = await tellBuyer(shop("outside"), null, "en", [job], tongue);
    return (out.payload.message as { text: string }).text.split("\n\n")[0];
  };
  it("gets the line in its own language when there is one, else in English", async () => {
    expect(await said("fr")).toMatch(/^Ceci est une réponse automatique/);
    expect(await said("de")).toMatch(/^Dies ist/);
    expect(await said("it")).toMatch(/^Questa è/);
    expect(await said("tr")).toMatch(/^Bu, mağazanın/);
    expect(await said("nl")).toBe(AI_NOTICE.en);
    expect(await said()).toBe(AI_NOTICE.en);
    for (const t of ["fr", "de", "it", "tr"]) expect((await said(t)).length, t).toBeLessThanOrEqual(110);
  });
});

describe("the assistant's orders", () => {
  const input = (over: Partial<SmartInput> = {}): SmartInput => ({ kind: "dm_followup", lang: "en", brief: "", message: "hi", facts: { shop: "Rose", tagline: null, delivery: [], asked: null, catalog: [], orderLink: null }, ...over });
  it("are unchanged without the notice", () => {
    const s = buildSystem(input());
    expect(s).toContain('the shop "Rose", a small business in Iraqi Kurdistan, replying');
    expect(s).toContain("- Never pressure, insult or promise what you cannot keep, and never say you are an AI.\n- Understand before you answer.");
    expect(buildSystem(input({ outside: false, aiNotice: false }))).toBe(s);
  });
  it("tell the truth where buyers are told, and only call an Iraqi shop Iraqi", () => {
    const outside = buildSystem(input({ outside: true, aiNotice: true }));
    expect(outside).not.toMatch(/never say you are an AI|Kurdistan|Iraq/);
    expect(outside).toContain("Never deny being an AI");
    expect(buildSystem(input({ aiNotice: true }))).toContain("Iraqi Kurdistan");
  });
});

describe("the switch", () => {
  beforeEach(() => void db.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1", expiryDays: 30, defaultTemplateId: null, fbPageId: null, igUserId: null }));
  const as = (region: string | null) => currentWorkspace.mockResolvedValue({ id: "t1", role: "OWNER", region });

  it("turns on and off in Iraq", async () => {
    as("iraq");
    for (const aiNotice of [true, false]) {
      expect((await saveStoreSettingsAction("s1", { aiNotice })).ok).toBe(true);
      expect(db.store.update).toHaveBeenLastCalledWith({ where: { id: "s1" }, data: { aiNotice } });
    }
  });
  it("cannot be turned off outside Iraq, and shows as on", async () => {
    as("outside");
    expect((await saveStoreSettingsAction("s1", { aiNotice: false })).ok).toBe(false);
    expect(db.store.update).not.toHaveBeenCalled();
    expect(storeView(shop("outside") as never, "outside")).toMatchObject({ aiNotice: true, aiNoticeLocked: true });
    expect(storeView(shop("iraq") as never, "iraq")).toMatchObject({ aiNotice: false, aiNoticeLocked: false });
  });
});
