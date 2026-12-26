import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageTable, type Row } from "./buyer-media-fake";

// BUYER_MEDIA: random bursts of 2 to 5 messages from one buyer, run the way the webhooks run them (row inserted at arrival,
// run started once the reading or writing down is over, the sweep 5 minutes later). Fake timers, fake table, seeded generator:
// no model, no network. A failure prints the seed and the events: put the seed in ONLY_SEED to replay it alone.

const BURSTS = 450;
const ONLY_SEED = 0;

type Job = { kind: string; messageId: string; payload: Record<string, unknown> };
const world = vi.hoisted(() => ({ rows: [] as Row[], jobs: [] as Job[] }));
const db = vi.hoisted(() => ({
  conversationMessage: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  threadPause: { count: vi.fn() }, outboxJob: { count: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
  product: { findUnique: vi.fn(), findMany: vi.fn() }, order: { count: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: vi.fn(() => "2026-12-26") }));
vi.mock("@/lib/shop/outbox", () => ({ runJob: vi.fn(async () => undefined) }));
vi.mock("@/lib/shop/classify", () => ({ classifyText: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(), fetchPostCreatedAt: vi.fn(), fetchSharedPost: vi.fn() }));
vi.mock("@/lib/shop/smart-glue", () => ({ smartTry: vi.fn() }));
vi.mock("@/lib/shop/smart-room", () => ({ smartShortage: vi.fn(async () => null), countUsedUp: vi.fn(async () => false) }));
vi.mock("@/lib/shop/rules/pipeline-hook", async () => {
  const actual = await vi.importActual<typeof import("@/lib/shop/rules/pipeline-hook")>("@/lib/shop/rules/pipeline-hook");
  return { ...actual, ownerRule: vi.fn(async () => actual.NO_RULE) };
});
vi.mock("@/lib/billing/ai-room", () => ({ noteAiRoom: vi.fn(async () => undefined) }));

import { pendingMedia } from "@/lib/shop/buyer-media";
import { processMessage, type Classify } from "@/lib/shop/pipeline";
import { smartTry } from "@/lib/shop/smart-glue";
import type { DmMedia } from "@/lib/shop/webhook-parse";

const store = {
  id: "s1", tenantId: "t1", name: "Test shop", plan: "FREE", dailyCap: null, automationEnabled: true, pausedReason: null, stopBefore: null, expiryDays: 30,
  fbPageId: null, igUserId: "IG", igUsername: null, likeComments: false, autoHideSpam: false, aiReplies: true, defaultDm: null,
  defaultTemplateId: null, deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null, waPhoneNumberId: null,
  tenant: { slug: "shop", whatsappNumber: null, region: "IQ" },
};
const dress = { id: "p1", active: true, name: "Red dress", photos: [], variants: [{ label: "", amountMinor: 25000, currency: "IQD", inStock: true }] };

// ---- the generator --------------------------------------------------------------------------------
type Platform = "META_INSTAGRAM" | "WHATSAPP" | "TELEGRAM";
type Event = { at: number; kind: string; content: string; media?: DmMedia["kind"]; delay: number; read?: Record<string, unknown>; bound?: string; heard?: string };
type Burst = { seed: number; platform: Platform; known: boolean; events: Event[] };
const TEXTS = ["short", "long", "video", "sticker", "voice", "picProduct", "picReceipt", "picUnread"];
const KINDS: Record<Platform, string[]> = { META_INSTAGRAM: [...TEXTS, "ownPost", "unproven", "story"], WHATSAPP: TEXTS, TELEGRAM: TEXTS };

function generate(seed: number): Burst {
  let a = seed;
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(of: T[]) => of[int(0, of.length - 1)];
  const reading = () => (rnd() < 0.12 ? 15_000 : int(200, 6000));
  const platform = pick<Platform>(["META_INSTAGRAM", "WHATSAPP", "TELEGRAM"]);
  const known = rnd() < 0.5;
  let at = 0;
  const events = Array.from({ length: int(2, 5) }, (_, i): Event => {
    at += i ? (rnd() < 0.15 ? 0 : int(1, 8000)) : 0;
    const kind = pick(KINDS[platform]);
    const word = `tok${i}z`;
    const e: Event = { at, kind, content: "", delay: 0 };
    const marker = (type: string) => (platform === "WHATSAPP" ? `[${type}]` : platform === "TELEGRAM" ? (type === "image" ? "[photo]" : `[${type}]`) : "");
    if (kind === "short") e.content = `${word} ok?`;
    else if (kind === "long") e.content = `${word} I would like to know whether you can deliver it to my city before the end of the week`;
    else if (kind === "voice") Object.assign(e, { content: "[audio]", delay: int(1000, 14_000), heard: rnd() < 0.8 ? `${word} by voice` : undefined });
    else if (kind === "video") Object.assign(e, { media: "video", content: marker("video") });
    else if (kind === "sticker") Object.assign(e, { media: "sticker", content: platform === "TELEGRAM" ? "[sticker 👍]" : marker("sticker") });
    else if (kind.startsWith("pic")) {
      // On WhatsApp and Telegram a picture may carry a caption.
      const caption = platform !== "META_INSTAGRAM" && rnd() < 0.25 ? word : "";
      const content = !caption ? marker("image") : platform === "WHATSAPP" ? `[image] ${caption}` : caption;
      const read = kind === "picProduct" ? { read: true, sort: "product", sees: "a red dress" } : kind === "picReceipt" ? { read: true, sort: "receipt" } : {};
      Object.assign(e, { media: "image", content, delay: reading(), read });
    } else if (kind === "story") Object.assign(e, { media: "story", content: `${word} this one?`, delay: reading(), read: { own: rnd() < 0.5 } });
    else if (kind === "unproven") Object.assign(e, { media: pick<DmMedia["kind"]>(["post", "reel"]), delay: reading(), read: { own: false } });
    else {
      // The shop's own post: sometimes the reading runs out of time and nothing is proven.
      const delay = reading();
      Object.assign(e, { media: "post", delay, read: delay === 15_000 ? {} : { own: true, caption: "New red dress" }, bound: delay < 15_000 && rnd() < 0.7 ? "p1" : undefined });
    }
    return e;
  });
  return { seed, platform, known, events };
}

// ---- the webhook, the sweep and what was seen -----------------------------------------------------
type Run = { id: string; from: number };
const als = new AsyncLocalStorage<Run>();
const seen = { classified: [] as string[], smart: [] as { by: string; message: string }[], takenBy: new Map<string, string>(), faults: [] as string[] };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const classify: Classify = (async (text: string) => {
  const run = als.getStore()!;
  seen.classified.push(text);
  if (Date.now() - run.from > 25_000) seen.faults.push(`(6) ${run.id} classified after ${Date.now() - run.from} ms`);
  return { type: "QUESTION", intent: "other", language: "en", confidence: 0.9 };
}) as unknown as Classify;
const run = (id: string, wait: boolean) =>
  als.run({ id, from: Date.now() }, () => processMessage(id, { classify, wait })).catch((e) => void seen.faults.push(`run of ${id} threw: ${e}`));

async function play(b: Burst): Promise<string[]> {
  Object.assign(world, { rows: [], jobs: [] });
  Object.assign(seen, { classified: [], smart: [], takenBy: new Map(), faults: [] });
  const insert = (id: string, content: string, over: Record<string, unknown> = {}) =>
    world.rows.push({
      id, storeId: "s1", platform: b.platform, channelType: "DM", direction: "INBOUND", outcome: null, outcomeReason: null, reasoning: null,
      authorId: "u1", authorHandle: "u1", externalThreadId: "u1", externalMessageId: id, content, transcript: null, boundProductId: null, language: null,
      createdAt: new Date(), ...over,
    });
  if (b.known) insert("m0", "earlier chat", { outcome: "AUTO_REPLIED", boundProductId: "p1" });
  await vi.advanceTimersByTimeAsync(120_000);
  const all = b.events.map(async (e, i) => {
    const id = `m${i + 1}`;
    await sleep(e.at);
    insert(id, e.content, e.media ? { transcript: pendingMedia({ kind: e.media }) } : {});
    await sleep(e.delay);
    const row = world.rows.find((r) => r.id === id)!;
    if (e.heard) row.content = `[audio] ${e.heard}`;
    // As readBuyerMedia writes: only while the row still says pending.
    if (e.read && String(row.transcript).includes('"state":"pending"'))
      Object.assign(row, { transcript: JSON.stringify({ v: 1, kind: e.media, state: "done", ...e.read }), ...(e.bound ? { boundProductId: e.bound } : {}) });
    await run(id, true);
  });
  await vi.advanceTimersByTimeAsync(120_000);
  await Promise.all(all);
  await vi.advanceTimersByTimeAsync(300_000);
  for (const r of world.rows.filter((x) => x.outcome === null)) await run(r.id, false);
  return check(b);
}

// ---- the rules ------------------------------------------------------------------------------------
function check(b: Burst): string[] {
  const bad = [...seen.faults];
  const rows = b.events.map((_, i) => world.rows.find((r) => r.id === `m${i + 1}`)!);
  const flagged = (r: Row) => r.outcome === "FLAGGED" || ["needs_you", "complaint", "unclear"].includes(r.outcomeReason as string);
  /** The row whose run answered for this one. */
  const answering = (id: string): Row => (seen.takenBy.has(id) ? answering(seen.takenBy.get(id)!) : world.rows.find((r) => r.id === id)!);
  const answers = world.jobs.filter((j) => j.kind === "DM_ANSWER").map((j) => ({ by: j.messageId, text: (j.payload.message as { text: string }).text }));
  b.events.forEach((e, i) => {
    const r = rows[i];
    if (r.outcome === null) bad.push(`(1) ${r.id} has no outcome after the sweep`);
    const dropped = r.outcomeReason === "with_next" && !seen.takenBy.has(r.id);
    if (dropped) bad.push(`(2) ${r.id} stepped aside and no run took it`);
    if (answers.filter((j) => j.by === r.id).length > 1) bad.push(`(3) ${r.id} has more than one answer job`);
    const word = `tok${i}z`;
    if (!e.content.includes(word) && !e.heard) return;
    const classified = seen.classified.filter((t) => t.includes(word)).length;
    const smart = seen.smart.filter((s) => s.message.includes(word)).length;
    const excused = flagged(r) || flagged(answering(r.id));
    if (classified > 1 || smart > 1) bad.push(`(2) ${word} read twice (classifier ${classified}, smart reply ${smart})`);
    if (!excused && (classified !== 1 || smart !== 1)) bad.push(`(2) ${word} lost and nobody told (classifier ${classified}, smart reply ${smart}, ${r.outcome}/${r.outcomeReason})`);
    if (answers.filter((j) => j.text.includes(word)).length > 1) bad.push(`(3) ${word} is in two answers`);
  });
  // An unread picture with a caption is answered for its caption, as with the switch off: it need not be flagged.
  const owner = b.events.some((e) => e.kind === "picReceipt" || e.kind === "video" || (e.kind === "picUnread" && !e.content.includes("tok")) || (e.kind === "voice" && !e.heard));
  if (owner && !rows.some(flagged)) bad.push("(4) something nobody could answer, and nothing is on the owner's pile");
  for (const s of seen.smart) {
    const together = [s.by, ...[...seen.takenBy.keys()].filter((id) => answering(id).id === s.by)];
    if (together.some((id) => b.events[Number(id.slice(1)) - 1]?.kind === "picReceipt")) bad.push(`(5) smart reply for ${s.by} about a payment slip`);
  }
  return bad;
}

const report = (b: Burst, bad: string[]) =>
  `seed ${b.seed} ${b.platform}${b.known ? " known product" : ""}: ${bad.join("; ")}\n` +
  b.events.map((e, i) => `  m${i + 1} at ${e.at} ms ${e.kind}${e.content ? ` "${e.content.slice(0, 30)}"` : ""} ready after ${e.delay} ms${e.heard ? " heard" : ""}${e.bound ? " product" : ""}`).join("\n");

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-26T10:00:00Z") });
  vi.stubEnv("BUYER_MEDIA", "1");
  vi.stubEnv("TELEGRAM_ENABLED", "0");
  vi.stubEnv("TELEGRAM_OWNER_ALERTS", "0");
  for (const k of ["findMany", "findFirst", "count", "update"] as const) db.conversationMessage[k].mockImplementation((a: never) => messageTable(world.rows)[k](a));
  // Who took whom: a row marked with_next by another message's run.
  db.conversationMessage.updateMany.mockImplementation(async (a: { where: { id: string }; data: { outcomeReason?: string } }) => {
    const done = await messageTable(world.rows).updateMany(a);
    const by = als.getStore()?.id;
    if (!done.count || a.data.outcomeReason !== "with_next" || !by) return done;
    if (by !== a.where.id) seen.takenBy.set(a.where.id, by);
    return done;
  });
  db.conversationMessage.findUnique.mockImplementation(async (a: { where: { id: string } }) => {
    const r = world.rows.find((x) => x.id === a.where.id);
    return r ? { ...r, store } : null;
  });
  for (const none of [db.threadPause.count, db.outboxJob.count, db.order.count]) none.mockResolvedValue(0);
  db.outboxJob.create.mockImplementation(async (a: { data: Job }) => ({ id: `job${world.jobs.push(a.data)}` }));
  for (const nothing of [db.outboxJob.findFirst, db.order.findFirst]) nothing.mockResolvedValue(null);
  db.product.findMany.mockResolvedValue([dress]);
  db.product.findUnique.mockImplementation(async (a: { where: { id: string } }) => (a.where.id === "p1" ? dress : null));
  vi.mocked(smartTry).mockImplementation(async (a) => {
    seen.smart.push({ by: als.getStore()!.id, message: a.message });
    return { text: `re: ${a.message}`, needsOwner: false, unclear: false, model: "m" };
  });
});
afterEach(() => void (vi.useRealTimers(), vi.unstubAllEnvs()));

describe("random bursts", () => {
  it("every message is settled, no word is lost or answered twice, and the owner is told", { timeout: 50_000 }, async () => {
    const failures: string[] = [];
    for (let seed = ONLY_SEED || 1; seed <= (ONLY_SEED || BURSTS); seed++) {
      const burst = generate(seed);
      const bad = await play(burst);
      if (bad.length) failures.push(report(burst, bad));
    }
    expect(failures.length, `${failures.length} bursts broke a rule:\n${failures.slice(0, 8).join("\n")}`).toBe(0);
  });

  // The voice note is still being written down while m2 is answered. m3 looks back only as far as the answered m2, so the note,
  // once heard, must answer for itself.
  it("a heard voice note never steps aside for a message that cannot reach it", async () => {
    const events: Event[] = [
      { at: 0, kind: "voice", content: "[audio]", delay: 7000, heard: "tok0z by voice" },
      { at: 1000, kind: "long", content: "tok1z I would like to know whether you can deliver it to my city before the end of the week", delay: 0 },
      { at: 8000, kind: "short", content: "tok2z ok?", delay: 0 },
    ];
    expect(await play({ seed: 0, platform: "META_INSTAGRAM", known: false, events })).toEqual([]);
  });
});
