import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageTable, type Row } from "./buyer-media-fake";

// BUYER_MEDIA: what is answered to a shared post or a picture, and that one thought gets one answer whatever order its two
// messages arrive in. Fake timers and a fake message table; no model, no network.

type Job = { id: string; kind: string; messageId: string; payload: Record<string, unknown> };
type Product = { id: string; active: boolean; name: string; photos: string[]; variants: { label: string; amountMinor: number; currency: string; inStock: boolean }[] };
const world = vi.hoisted(() => ({ rows: [] as Row[], jobs: [] as Job[], products: [] as Product[] }));
const db = vi.hoisted(() => {
  const f = vi.fn;
  return {
    conversationMessage: { findUnique: f(), findMany: f(), findFirst: f(), count: f(), update: f(), updateMany: f() },
    threadPause: { count: f() },
    outboxJob: { count: f(), create: f(), findFirst: f(), findMany: f() },
    product: { findUnique: f(), findMany: f(), findFirst: f() },
    order: { count: f(), findFirst: f(), findUnique: f(), update: f() },
    shopRule: { findMany: f() },
    ruleRun: { findMany: f(), create: f(), findUnique: f(), updateMany: f() },
    usage: { findMany: f(), findUnique: f() },
    postAutomation: { findUnique: f(), upsert: f() },
  };
});

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2026-12-26") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob: vi.fn(async () => undefined) }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), fetchPostCreatedAt: vi.fn(), fetchSharedPost: vi.fn() }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn() }));
vi.mock("@/lib/shop/smart-room", () => ({ smartShortage: vi.fn(async () => null), countUsedUp: vi.fn(async () => false) }));
vi.mock("@/lib/shop/vary", () => ({ varySample: vi.fn(async (s: string) => ({ text: s, ai: false })) }));
vi.mock("@/lib/shop/quota", () => ({ aiVaryUsed: vi.fn(async () => 999_999), countAiVary: vi.fn() }));
vi.mock("@/lib/orders/auto", () => ({ openOrder: vi.fn(async () => null) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => ({ percent: 10 })) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));
vi.mock("@/lib/shop/rules/pipeline-hook", async () => {
  const actual = await vi.importActual<typeof import("@/lib/shop/rules/pipeline-hook")>("@/lib/shop/rules/pipeline-hook");
  return { ...actual, ownerRule: vi.fn() };
});
vi.mock("@/lib/billing/ai-room", () => ({ noteAiRoom: vi.fn(async () => undefined) }));

import { pendingMedia } from "@/lib/shop/buyer-media";
import { fetchSharedPost } from "@/lib/shop/meta-client";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { smartShortage } from "@/lib/shop/smart-room";
import { smartTry } from "@/lib/shop/smart-glue";
import { NO_RULE, ownerRule } from "@/lib/shop/rules/pipeline-hook";

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: "IG", igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: true, defaultDm: null,
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region: "IQ" },
};
const dress: Product = { id: "p1", active: true, name: "Red dress", photos: [], variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] };
const scarf: Product = { id: "p2", active: true, name: "Blue scarf", photos: [], variants: [{ label: "", amountMinor: 9000, currency: "IQD", inStock: true }] };

let n = 0;
/** A stored inbound DM, as the webhook inserts it, at the current (fake) time. */
function row(content: string, over: Record<string, unknown> = {}): string {
  const id = `m${String(++n).padStart(2, "0")}`;
  world.rows.push({
    id, storeId: "s1", platform: "META_INSTAGRAM", channelType: "DM", direction: "INBOUND", outcome: null, outcomeReason: null, reasoning: null,
    authorId: "u1", authorHandle: "u1", externalThreadId: "u1", externalMessageId: id, content, transcript: null, boundProductId: null, language: null,
    createdAt: new Date(), ...over,
  });
  return id;
}
/** A media row as it is after readBuyerMedia. */
const shared = (media: Record<string, unknown>, over: Record<string, unknown> = {}, content = "") => row(content, { transcript: JSON.stringify({ v: 1, state: "done", ...media }), ...over });
const ownPost = (over: Record<string, unknown> = {}) => shared({ kind: "post", own: true, caption: "New red dress" }, { boundProductId: "p1", ...over });

const at = (id: string) => world.rows.find((r) => r.id === id)!;
const outcome = (id: string) => [at(id).outcome, at(id).outcomeReason];
const answers = () => world.jobs.filter((j) => j.kind === "DM_ANSWER");
const textOf = (j: Job) => (j.payload.message as { text: string }).text;
const smartArgs = (i = 0) => vi.mocked(smartTry).mock.calls[i][0];

const classify: Classify = (async (text: string) => ({ type: "QUESTION", intent: /price/i.test(text) ? "price" : "other", language: "en", confidence: 0.9 })) as unknown as Classify;
const process_ = (id: string, wait = true) => processMessage(id, { classify, wait });
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Runs one message to the end of all its waiting. */
async function run(id: string, wait = true) {
  const p = process_(id, wait);
  await tick(30_000);
  await p;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-26T10:00:00Z") });
  vi.stubEnv("BUYER_MEDIA", "1");
  n = 0;
  Object.assign(world, { rows: [], jobs: [], products: [dress, scarf] });
  for (const k of ["findMany", "findFirst", "count", "update", "updateMany"] as const) {
    db.conversationMessage[k].mockImplementation((a: never) => messageTable(world.rows)[k](a));
  }
  db.conversationMessage.findUnique.mockImplementation(async (a: { where: { id: string } }) => {
    const r = world.rows.find((x) => x.id === a.where.id);
    return r ? { ...r, store } : null;
  });
  db.threadPause.count.mockResolvedValue(0);
  db.outboxJob.count.mockResolvedValue(0);
  db.outboxJob.create.mockImplementation(async (a: { data: Omit<Job, "id"> }) => {
    const job = { ...a.data, id: `job${world.jobs.length + 1}` };
    world.jobs.push(job);
    return { id: job.id };
  });
  db.outboxJob.findFirst.mockResolvedValue(null);
  db.outboxJob.findMany.mockResolvedValue([]);
  db.product.findMany.mockImplementation(async () => world.products);
  db.product.findUnique.mockImplementation(async (a: { where: { id: string } }) => world.products.find((p) => p.id === a.where.id) ?? null);
  db.product.findFirst.mockResolvedValue(null);
  db.order.count.mockResolvedValue(0);
  db.order.findFirst.mockResolvedValue(null);
  db.shopRule.findMany.mockResolvedValue([]);
  db.ruleRun.findMany.mockResolvedValue([]);
  db.usage.findMany.mockResolvedValue([]);
  db.usage.findUnique.mockResolvedValue(null);
  vi.mocked(smartTry).mockResolvedValue({ text: "SMART", needsOwner: false, unclear: false, model: "m" });
  vi.mocked(smartShortage).mockResolvedValue(null);
  vi.mocked(ownerRule).mockResolvedValue(NO_RULE);
  store.aiReplies = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("a message with no words", () => {
  it("the shop's own post with a product is a price question about that product", async () => {
    const id = ownPost();
    await run(id);
    expect(smartArgs()).toMatchObject({ message: "", product: { id: "p1" }, shared: { kind: "post", own: true, caption: "New red dress" } });
    expect(outcome(id)).toEqual(["AUTO_REPLIED", null]);
    expect(at(id)).toMatchObject({ commentType: "QUESTION", intent: "price", boundProductId: "p1" });
  });

  it("... and is answered from the product card when no smart reply can be written", async () => {
    vi.mocked(smartTry).mockResolvedValue(null);
    const id = ownPost();
    await run(id);
    expect(textOf(answers()[0])).toContain("٢٥٬٠٠٠"); // a buyer who never wrote: the shop's default, Sorani
    expect(outcome(id)).toEqual(["AUTO_REPLIED", null]);
  });

  it("the shop's own post without a product: the smart reply is told the caption, with no product of another chat", async () => {
    row("old", { boundProductId: "p2", outcome: "AUTO_REPLIED" });
    await tick(120_000);
    const id = shared({ kind: "post", own: true, caption: "Winter is here" });
    await run(id);
    expect(smartArgs()).toMatchObject({ product: null, shared: { caption: "Winter is here" } });
    expect(textOf(answers()[0])).toBe("SMART");
  });

  it("a post that is not proven to be the shop's: one short question, no product", async () => {
    const id = shared({ kind: "reel", own: false });
    await run(id);
    expect(smartArgs()).toMatchObject({ product: null, message: "", shared: { kind: "reel", own: false } });
    expect(outcome(id)).toEqual(["AUTO_REPLIED", null]);
  });

  it("a reading that never finished (pending, seen by the sweep) counts as not proven", async () => {
    const id = row("", { transcript: pendingMedia({ kind: "post" }) });
    await run(id, false);
    expect(smartArgs()).toMatchObject({ product: null, shared: { kind: "post" } });
  });

  it("a picture of something: the smart reply is told what is in it", async () => {
    const id = shared({ kind: "image", sort: "product", sees: "a red dress" });
    await run(id);
    expect(smartArgs()).toMatchObject({ product: null, shared: { sees: "a red dress" } });
    expect(outcome(id)).toEqual(["AUTO_REPLIED", null]);
  });

  it.each(["receipt", "document", "private"])("a %s is never answered; the owner is told", async (sort) => {
    const id = shared({ kind: "image", sort });
    await run(id);
    expect(world.jobs).toEqual([]);
    expect(smartTry).not.toHaveBeenCalled();
    expect(outcome(id)).toEqual(["FLAGGED", "needs_you"]);
  });

  it("a receipt followed by words: no AI writes about it, and the owner is told", async () => {
    const a = shared({ kind: "image", sort: "receipt" });
    await tick(1_000);
    const b = row("did you get it?");
    await run(b);
    expect(smartTry).not.toHaveBeenCalled();
    expect(outcome(a)).toEqual(["SKIPPED", "with_next"]);
    expect(at(b).outcomeReason).toBe("needs_you");
    expect(answers()).toEqual([]);
  });

  it.each(["video", "mention", "other"])("%s is as before", async (kind) => {
    const id = shared({ kind });
    await run(id);
    expect(smartTry).not.toHaveBeenCalled();
    expect(outcome(id)).toEqual(["FLAGGED", "no_product"]);
  });

  it("a sticker gets no answer and no photos", async () => {
    world.products = [{ ...dress, photos: ["https://x/1.jpg"] }];
    const id = shared({ kind: "sticker" }, { boundProductId: "p1" });
    await run(id);
    expect(world.jobs).toEqual([]);
    expect(outcome(id)).toEqual(["SKIPPED", "sticker"]);
  });

  it("a Telegram sticker's emoji marker is not words", async () => {
    const id = shared({ kind: "sticker" }, { platform: "TELEGRAM" }, "[sticker 👍]");
    await run(id);
    expect(outcome(id)).toEqual(["SKIPPED", "sticker"]);
  });

  it("a sticker behind a flagged message keeps the owner's mark", async () => {
    row("you sold me a broken one", { outcome: "FLAGGED", outcomeReason: "complaint" });
    await tick(1_000);
    const id = shared({ kind: "sticker" });
    await run(id);
    expect(outcome(id)).toEqual(["FLAGGED", "complaint"]);
  });

  it("a sticker that came while the message before it was being answered gets the mark afterwards", async () => {
    vi.mocked(smartTry).mockImplementation(() => new Promise((r) => setTimeout(() => r({ text: "S", needsOwner: true, unclear: false, model: "m" }), 8_000)));
    const a = row("do you have it in green?");
    const pa = process_(a);
    await tick(6_000);
    const b = shared({ kind: "sticker" });
    const pb = process_(b);
    await tick(30_000);
    await Promise.all([pa, pb]);
    expect(outcome(a)).toEqual(["AUTO_REPLIED", "needs_you"]);
    expect(outcome(b)).toEqual(["SKIPPED", "sticker"]);
    // ... and where it is flagged, the sticker after it is too
    at(a).outcome = null;
    at(b).outcome = "SKIPPED";
    vi.mocked(smartTry).mockResolvedValue(null);
    world.jobs = [];
    at(a).transcript = null;
    await run(a, false);
    expect(at(a).outcome).toBe("FLAGGED");
    expect(outcome(b)).toEqual(["FLAGGED", at(a).outcomeReason]);
  });

  it("no smart reply and no product: as before, and ai_limit when the AI is used up", async () => {
    vi.mocked(smartTry).mockResolvedValue(null);
    const a = shared({ kind: "post", own: false });
    await run(a);
    expect(outcome(a)).toEqual(["FLAGGED", "no_product"]);
    vi.mocked(smartShortage).mockResolvedValue("allowance");
    await tick(120_000);
    const b = shared({ kind: "image" });
    await run(b);
    expect(outcome(b)).toEqual(["FLAGGED", "ai_limit"]);
  });
});

describe("one answer for one thought", () => {
  const oneAnswer = (silent: string[], speaker: string) => {
    for (const id of silent) expect(outcome(id)).toEqual(["SKIPPED", "with_next"]);
    expect(answers()).toHaveLength(1);
    expect(answers()[0].messageId).toBe(speaker);
    expect(smartTry).toHaveBeenCalledTimes(1);
  };

  it("post, then 'price?': the words answer, about the post", async () => {
    const a = ownPost();
    const pa = process_(a);
    await tick(1_000);
    const b = row("price?");
    const pb = process_(b);
    await tick(30_000);
    await Promise.all([pa, pb]);
    oneAnswer([a], b);
    expect(smartArgs()).toMatchObject({ message: "price?", product: { id: "p1" }, shared: { kind: "post" } });
  });

  it("'price?', then the post: the post answers, with the words", async () => {
    const a = row("price?");
    const pa = process_(a);
    await tick(1_000);
    const b = ownPost();
    const pb = process_(b);
    await tick(30_000);
    await Promise.all([pa, pb]);
    oneAnswer([a], b);
    expect(smartArgs()).toMatchObject({ message: "price?", product: { id: "p1" } });
    expect(at(b).boundProductId).toBe("p1");
  });

  it("three in a row: the last answers with all the words, oldest first", async () => {
    const a = row("hello");
    const pa = process_(a);
    await tick(1_000);
    const b = ownPost();
    const pb = process_(b);
    await tick(1_000);
    const c = row("price?");
    const pc = process_(c);
    await tick(30_000);
    await Promise.all([pa, pb, pc]);
    oneAnswer([a, b], c);
    expect(smartArgs()).toMatchObject({ message: "hello\nprice?", shared: { kind: "post" } });
  });

  it("a long question does not wait, and takes the short one before it", async () => {
    const a = row("hi");
    const pa = process_(a);
    await tick(500);
    const b = row("I would like to know whether you can deliver to Duhok before the end of this week please");
    const pb = process_(b);
    await tick(30_000);
    await Promise.all([pa, pb]);
    oneAnswer([a], b);
    expect(smartArgs().message).toMatch(/^hi\nI would like/);
  });

  it("the newer one processed first still gives one answer", async () => {
    const a = row("price?");
    await tick(1_000);
    const b = row("");
    at(b).transcript = JSON.stringify({ v: 1, kind: "post", state: "done", own: true });
    at(b).boundProductId = "p1";
    const pb = process_(b);
    await tick(6_000);
    const pa = process_(a);
    await tick(30_000);
    await Promise.all([pa, pb]);
    oneAnswer([a], b);
  });

  it("waits for an earlier message whose post is still being read", async () => {
    const a = row("", { transcript: pendingMedia({ kind: "post" }) });
    const b = row("which size is it?");
    at(b).boundProductId = "p2"; // a product is known, so the words do not wait by themselves
    const pb = process_(b);
    await tick(3_000);
    expect(smartTry).not.toHaveBeenCalled();
    Object.assign(at(a), { transcript: JSON.stringify({ v: 1, kind: "post", state: "done", own: true }), boundProductId: "p1" });
    await tick(30_000);
    await pb;
    await run(a); // its own run comes after the reading
    oneAnswer([a], b);
    expect(smartArgs().product).toMatchObject({ id: "p1" });
  });

  it("a voice note that is still being written down is left to its own run, and the words behind it do not wait", async () => {
    const a = row("[audio]", { createdAt: new Date() });
    await tick(1_000);
    const b = row("price?", { boundProductId: "p1" });
    const pb = process_(b);
    await tick(20_000);
    await pb;
    expect(outcome(a)).toEqual([null, null]); // never taken: it answers for itself
    expect(vi.mocked(ownerRule).mock.calls[0][0]).toMatchObject({ text: "price?", viaVoice: false });
    at(a).content = "[audio] is it cotton";
    await run(a);
    expect(at(a).outcome).toBe("AUTO_REPLIED");
  });

  it("an earlier message that was answered is not said again", async () => {
    row("do you deliver?", { outcome: "SKIPPED", outcomeReason: "with_next" });
    row("hello", { outcome: "AUTO_REPLIED" });
    await tick(1_000);
    const c = row("price?");
    await run(c);
    expect(smartArgs().message).toBe("price?");
  });

  it("a later sticker or /start never silences a question", async () => {
    const a = row("price?");
    const pa = process_(a);
    await tick(1_000);
    shared({ kind: "sticker" });
    row("/start");
    await tick(30_000);
    await pa;
    expect(at(a).outcomeReason).not.toBe("with_next");
    expect(smartTry).toHaveBeenCalled();
  });

  it("the same message run twice is answered once", async () => {
    const a = row("price?", { boundProductId: "p1" });
    await run(a);
    await run(a);
    expect(answers()).toHaveLength(1);
  });

  it("the sweep never waits: the older one is left to the newer one", async () => {
    const a = ownPost();
    await tick(1_000);
    const b = row("price?");
    await processMessage(a, { classify });
    await processMessage(b, { classify });
    oneAnswer([a], b);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("no waiting when the message is already old (a voice note took the time)", async () => {
    const a = row("[audio] price?", { createdAt: new Date(Date.now() - 30_000) });
    await processMessage(a, { classify, wait: true });
    expect(at(a).outcome).toBe("AUTO_REPLIED");
  });
});

describe("nothing is lost and nothing is answered twice", () => {
  const card = { boundProductId: "p1", outcome: "AUTO_REPLIED" };
  /** The product this buyer already asked about. */
  const known = async () => {
    row("hello", card);
    await tick(120_000);
  };
  const slip = () => shared({ kind: "image", sort: "receipt" });

  it("a captioned picture and the next line, for a buyer with a known product: one answer, whichever is ready first", async () => {
    const wa = { platform: "WHATSAPP", authorId: "9647700000001", externalThreadId: "9647700000001" };
    row("hello", { ...card, ...wa });
    await tick(120_000);
    const a = row("[image] how much is this", { ...wa, transcript: pendingMedia({ kind: "image" }) });
    await tick(1_000);
    const b = row("and delivery?", wa);
    const pb = process_(b); // does not wait by itself: the product is known
    await tick(1_300);
    at(a).transcript = JSON.stringify({ v: 1, kind: "image", read: true, state: "done", sort: "product", sees: "a red dress" });
    const pa = process_(a);
    await tick(30_000);
    await Promise.all([pa, pb]);
    expect(outcome(a)).toEqual(["SKIPPED", "with_next"]);
    expect(answers()).toHaveLength(1);
    expect(smartTry).toHaveBeenCalledTimes(1);
    expect(smartArgs()).toMatchObject({ message: "how much is this\nand delivery?", shared: { sees: "a red dress" } });
  });

  it("a slip taken along by words that an owner's rule answers still reaches the owner", async () => {
    vi.mocked(ownerRule).mockResolvedValue({ ...NO_RULE, reply: { text: "RULE TEXT" } } as never);
    slip();
    await tick(1_000);
    const b = row("paid");
    await run(b);
    expect(textOf(answers()[0])).toBe("RULE TEXT");
    expect(outcome(b)).toEqual(["AUTO_REPLIED", "needs_you"]);
  });

  it("a slip never hides behind the next message, and the words after it get no AI answer", async () => {
    const a = slip();
    const pa = process_(a);
    await tick(500);
    const b = row("did you get it?");
    const pb = process_(b);
    await tick(30_000);
    await Promise.all([pa, pb]);
    expect(outcome(a)).toEqual(["FLAGGED", "needs_you"]);
    expect(at(b).outcomeReason).toBe("needs_you");
    expect(smartTry).not.toHaveBeenCalled();
  });

  it("words, then the slip: the slip's run settles both, and the owner is told", async () => {
    const a = row("here it is");
    const pa = process_(a);
    await tick(1_000);
    const b = slip();
    const pb = process_(b);
    await tick(30_000);
    await Promise.all([pa, pb]);
    expect(at(b).outcomeReason).toBe("needs_you");
    expect(smartTry).not.toHaveBeenCalled();
    expect(outcome(a)[0]).not.toBeNull();
  });

  it.each(["video", "other"])("a %s followed by words: it keeps its own place on the owner's pile, and the words are answered", async (kind) => {
    const a = shared({ kind });
    const pa = process_(a);
    await tick(1_000);
    const b = row("do you have it in green?");
    const pb = process_(b);
    await tick(30_000);
    await Promise.all([pa, pb]);
    expect(outcome(a)).toEqual(["FLAGGED", "no_product"]);
    expect(outcome(b)).toEqual(["AUTO_REPLIED", null]);
  });

  it("a picture that could not be read and was taken along leaves the owner's mark on the answer", async () => {
    row("", { transcript: pendingMedia({ kind: "image" }) });
    await tick(1_000);
    const b = row("do you have it in green?");
    await run(b);
    expect(outcome(b)).toEqual(["AUTO_REPLIED", "needs_you"]);
  });

  it("under a story the card still answers when no smart reply can be written", async () => {
    await known();
    vi.mocked(smartTry).mockResolvedValue(null);
    const id = shared({ kind: "story", own: true }, {}, "price?");
    await run(id);
    expect(outcome(id)[0]).toBe("AUTO_REPLIED");
    expect(textOf(answers()[0])).toContain("Red dress");
  });

  it.each([
    ["the shop has no smart replies", () => void (store.aiReplies = false)],
    ["its AI is used up", () => void vi.mocked(smartShortage).mockResolvedValue("allowance")],
  ])("under a post that is not proven, the card answers as before when %s", async (_n, arrange) => {
    await known();
    arrange();
    vi.mocked(smartTry).mockResolvedValue(null);
    const id = shared({ kind: "post", own: false }, {}, "price?");
    await run(id);
    expect(textOf(answers()[0])).toContain("Red dress");
  });

  it("... and where a smart reply can be written, never with another product's price", async () => {
    await known();
    const id = shared({ kind: "post", own: false }, {}, "price?");
    await run(id);
    expect(smartArgs().product).toBeNull();
  });

  it("the product the bot asked about is the one the chat is about from then on", async () => {
    await known();
    vi.mocked(smartTry).mockResolvedValueOnce({ text: "Is it the Blue scarf? It is 9,000 IQD.", needsOwner: false, unclear: false, model: "m" });
    const a = shared({ kind: "image", sort: "product", sees: "a blue scarf" });
    await run(a);
    expect(at(a).boundProductId).toBe("p2");
    await tick(30_000);
    vi.mocked(smartTry).mockResolvedValue(null);
    const b = row("price?");
    await run(b);
    expect(textOf(answers().at(-1)!)).toContain("Blue scarf");
  });

  it("a typed yes to the order's summary is a turn of its own", async () => {
    const order = { id: "o1", productId: "p1", customerName: "Sara Ali", phone: "9647700000001", city: "erbil", address: "Street 1", productName: "Red dress", variantLabel: null, amountMinor: 25000, currency: "IQD", collect: "confirm" };
    db.order.findFirst.mockResolvedValue(order);
    db.order.findUnique.mockResolvedValue(order);
    const a = row("بەڵێ");
    await tick(200);
    const b = row("خێرا بینێرە");
    const all = [process_(a), process_(b)];
    await tick(30_000);
    await Promise.all(all);
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ collect: "done" }) }));
  });

  const openOrder = (collect: string) => {
    const order = { id: "o1", productId: "p1", customerName: "Sara Ali", phone: null, city: null, address: null, productName: "Red dress", variantLabel: null, amountMinor: 25000, currency: "IQD", collect };
    db.order.findFirst.mockResolvedValue(order);
    db.order.findUnique.mockResolvedValue(order);
  };

  it("details given by voice are not lost behind a typed ok", async () => {
    openOrder("ask");
    const a = row("[audio]");
    await tick(1_000);
    const b = row("ok");
    await run(b);
    expect(outcome(a)).toEqual([null, null]);
    at(a).content = "[audio] my number is 07701234567";
    await run(a);
    expect(db.order.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ phone: expect.stringContaining("7701234567") }) }));
  });

  it("words, a slow voice note, words: nothing is answered twice", async () => {
    const a = row("price?");
    const pa = process_(a);
    await tick(1_000);
    const v = row("[audio]");
    await tick(1_000);
    const b = row("do you deliver?");
    const pb = process_(b);
    await tick(30_000);
    at(v).content = "[audio] is it cotton";
    const pv = process_(v);
    await tick(30_000);
    await Promise.all([pa, pb, pv]);
    const said = vi.mocked(smartTry).mock.calls.flatMap((c) => c[0].message.split("\n"));
    expect(said.sort()).toEqual(["do you deliver?", "is it cotton", "price?"]);
  });

  it("a voice note nobody could hear stays on the owner's pile, also when it answers the words before it", async () => {
    const a = row("price?");
    const pa = process_(a);
    await tick(1_000);
    const v = row("[audio]");
    await tick(2_000);
    const pv = process_(v); // its transcription failed
    await tick(30_000);
    await Promise.all([pa, pv]);
    expect(answers()).toHaveLength(1);
    expect(outcome(v)).toEqual(["AUTO_REPLIED", "needs_you"]);
  });

  it("long earlier words never push the newest question out of what the models read", async () => {
    const wa = { platform: "WHATSAPP" };
    row(`[image] ${"x".repeat(900)}`, { ...wa, transcript: pendingMedia({ kind: "image" }) });
    await tick(500);
    const b = row("how much is delivery to Duhok?", wa);
    await run(b);
    expect(smartArgs().message).toHaveLength(600);
    expect(smartArgs().message.endsWith("how much is delivery to Duhok?")).toBe(true);
  });

  it("two shared posts and one 'price?': the newest is answered, and the owner is told about the other", async () => {
    ownPost();
    await tick(300);
    ownPost({ boundProductId: "p2" });
    await tick(300);
    const c = row("price?");
    await run(c);
    expect(smartArgs().product).toMatchObject({ id: "p2" });
    expect(outcome(c)).toEqual(["AUTO_REPLIED", "needs_you"]);
  });

  it("a phone number behind a very long message is still saved with the order", async () => {
    openOrder("ask");
    row("x ".repeat(405));
    await tick(5);
    const b = row("07701234567");
    await run(b);
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ phone: expect.stringContaining("7701234567") }) }));
  });

  it("a long run of short messages reaches the one answer whole", async () => {
    const all: Promise<void>[] = [];
    for (let i = 0; i < 24; i++) {
      all.push(process_(row(`word${i}`)));
      await tick(3_500);
    }
    await tick(30_000);
    await Promise.all(all);
    expect(smartTry).toHaveBeenCalledTimes(1);
    expect(smartArgs().message.split("\n")).toEqual(Array.from({ length: 24 }, (_, i) => `word${i}`));
  });
});

describe("switched off", () => {
  it("no wait, no Graph call, no AI call, and the row is left as before", async () => {
    vi.stubEnv("BUYER_MEDIA", "0");
    const a = row("", { transcript: null });
    row("price?");
    await processMessage(a, { classify, wait: true });
    expect(vi.getTimerCount()).toBe(0);
    expect(fetchSharedPost).not.toHaveBeenCalled();
    expect(smartTry).not.toHaveBeenCalled();
    expect(db.conversationMessage.updateMany).not.toHaveBeenCalled();
    expect(db.conversationMessage.findMany).not.toHaveBeenCalled();
    expect(outcome(a)).toEqual(["FLAGGED", "no_product"]);
    expect(at(a).transcript).toBeNull();
  });

  it("a comma list switches it on for those shops only", async () => {
    vi.stubEnv("BUYER_MEDIA", "t9, t2");
    const a = shared({ kind: "sticker" });
    await run(a);
    expect(at(a).outcomeReason).not.toBe("sticker");
  });
});
