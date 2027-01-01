import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { openOrder } from "@/lib/orders/auto";
import { fillBareOrder } from "@/lib/orders/fill";
import { keepWish, NOTED, wishOf } from "@/lib/orders/wish";
import { aiFor } from "@/lib/ai/for-store";
import { allowanceOf } from "@/lib/ai/meter";
import { noticeRequired, tellBuyer } from "./ai-notice";
import { pausedFor } from "./broken";
import { answersComplaints, isNudge, neverSilent, SHORT_ANSWER, waitingWords, weAsked } from "./chat-turn";
import { buyerMediaOn, canAsk, flagStickersAfter, isPaper, MEDIA_WAIT_MS, settleSticker, storedMedia, subjectOf, takeTurn, TEXT_WAIT_MS, wordsOf, type Turn } from "./buyer-media";
import { classifyText } from "./classify";
import { cityIn } from "@/lib/orders/cities";
import { cancelHowText, changeText, confirmText, extractDetails, followupText, hasDetails, isBareNo, isYes, missingFields, nextStep, parseDetails, questionText, quotedFeeNote, shopAsked, sureCancelOf, verdictOf, type CollectOrder, type Details, type Field } from "@/lib/orders/collect";
import { normalizePhone } from "@/lib/merchant/phone";
import { alternativeLine, answerText, COPY, DEFAULT_SAMPLES, dmText, fbCardElements, feeFor, waText, type CardProduct } from "./compose";
import { gate, gateDm, type GateInput } from "./gate";
import { buildCommentJobs, buildDmJobs, type JobPayload, type JobSpec } from "./jobs";
import { CANCELLED_TEXT, ORDER_WORDS, orderButtons, parseOrderTap } from "@/lib/whatsapp/buttons";
import { productNamedIn, typedText } from "@/lib/whatsapp/webhook";
import { accountFor, fetchPostCreatedAt, type MetaPlatform, type ShopPlatform } from "./meta-client";
import { wroteInApp } from "./wrote-in-app";
import { phraseLang, replyLang, tongueOf, type Lang } from "./money";
import { dailyCap } from "./plans";
import { capsOfStore, planInForce } from "./tenant-plans";
import { decideComment, decideDm, limitDecision, MIN_CONFIDENCE, type Classification, type CommentDecision, type DmAction } from "./policy";
import { runJob } from "./outbox";
import { activePause } from "./pause";
import { autoQuickRepliesOn, classificationFor, parsePayload, REPLY_KINDS, standardReplies } from "./quick-replies";
import { aiVaryUsed, countAiVary } from "./quota";
import { hasMcpUnlimited } from "./rules/db";
import { couldAct, isPostLimit, pastLimit, type PostLimit } from "./past-limit";
import { isFullStopMessage, stopMark } from "./rules/optout";
import { commentDecisionWithRule, dmActionsWithRule, finishRules, noneLeft, noteUnrun, ownerRule, rulesFor, type RuleCarry } from "./rules/pipeline-hook";
import { smartTry } from "./smart-glue";
import { smartShortage } from "./smart-room";
import { varySample } from "./vary";
import { commandOf, commandRequest, showTyping, withTelegramButtons } from "@/lib/telegram/dm";

const DAY = 86_400_000;
/** The kinds of buyer message the assistant may answer in the owner's words (complaints and abuse stay with the owner). */
const SMART_TYPES: readonly string[] = ["QUESTION", "NEGOTIATION", "OTHER", "ORDER"];
/** What is still answered when the bot comes back to a chat the merchant had taken over. */
const LATE_TYPES: readonly string[] = ["QUESTION", "NEGOTIATION", "ORDER"];
/** A message shorter than this may be the second half of a thought ("price?" after a shared post). */
const SHORT_TEXT = 60;
/**
 * A person is answered as often as they write (owner, 1 January 2027: no limit on answering; the plan's AI share is the only one).
 * So many answers in ten minutes is another bot talking back, never a person: the assistant rests in that chat and the owner is told.
 */
const LOOP_ANSWERS = 30;
const LOOP_MS = 10 * 60_000;
/** The same for a slow bot: so many in three hours is one answer every 72 seconds without a break. */
const LONG_LOOP_ANSWERS = 150;
const LONG_LOOP_MS = 3 * 3_600_000;
/** What the classifier and the smart reply read of a message (classify.ts, smart.ts). */
const MODEL_TEXT = 600;
/** Before Meta's 24 h messaging window closes. */
const FOLLOWUP_MS = 20 * 3_600_000;
/** Meta allows a private reply only within 7 days of the comment. */
const PRIVATE_REPLY_WINDOW = 7 * DAY;

export function jitterMs(rand: () => number = Math.random): number {
  return 8_000 + Math.floor(rand() * 22_000);
}
/** Midnight in Baghdad (UTC+3 all year), where the shops' days begin. */
export function startOfShopDay(d: Date): Date {
  const BAGHDAD = 3 * 3_600_000;
  return new Date(Math.floor((d.getTime() + BAGHDAD) / 86_400_000) * 86_400_000 - BAGHDAD);
}
export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
/** A whole short message that can only be Arabic or English. Any other short word may be Kurdish, and stays with the Sorani default. */
const OPENER_AR = /^(مرحبا|[اأ]هلا|هلا عيني|شلونك|شلونكم|بيش|بيش هذا|بكم|شكد|شكد سعره|السعر|كم السعر|كم سعره|[اأ]ريد|مهتم|التفاصيل)[\s?؟!.]*$/;
const OPENER_EN = /^(price|how much)[\s?!.]*$/i;
const openerLang = (text: string): Lang | null => (OPENER_AR.test(text) ? "ar" : OPENER_EN.test(text) ? "en" : null);

/** A Telegram message that carries no words of its own is written as a marker ("[sticker 😀]", "[location 1,2] <map>"). */
const MARKER = /^\[(?:sticker|location|contact|message|video|photo|document)\b[^\]]*\](?:\s+https:\/\/maps\.google\.com\/\S*)?$/;
/** Emoji, "?", a number or a sticker: nothing that says which language the buyer writes. */
const wordless = (text: string) => !/\p{L}/u.test(text.trim().replace(MARKER, ""));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pickOne = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

const load = (id: string) =>
  db.conversationMessage.findUnique({
    where: { id },
    include: { store: { include: { tenant: { select: { slug: true, whatsappNumber: true, region: true } } } } },
  });
type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;
type Msg = Loaded & { store: NonNullable<Loaded["store"]> };
type Store = Msg["store"];
/** What the planning of one message hands back besides its jobs. `short`: the AI was wanted and is used up. */
type Carry = RuleCarry & { short?: boolean };

/** Labels a buyer's message. The real one is classifyText; a test passes its own, so that no model is asked. */
export type Classify = typeof classifyText;

/**
 * Handle one stored comment or DM: gate → classify → decide → (the owner's rules) → compose →
 * outbox → send. Idempotent: a message with an outcome is never processed
 * again, and jobs are unique per (message, kind). `samePostId`: the second id Meta gave for the comment's
 * post (webhook-parse.ts); it is not stored, so a later re-run knows only the first.
 * `late`: the message waited while the bot rested (missed.ts); only a question, an order or a haggle is still answered.
 * `wait`: the webhook's run, which may wait a few seconds for the rest of a burst (buyer-media.ts); the sweep never does.
 */
export async function processMessage(messageId: string, opts: { delay?: boolean; classify?: Classify; payload?: string | null; samePostId?: string; late?: boolean; wait?: boolean } = {}): Promise<void> {
  const msg = await load(messageId);
  // Only what buyers sent: the shop's own manual sends and templates are stored too, and must never be "answered".
  if (!msg?.store || msg.outcome || msg.direction !== "INBOUND") return;
  const base = opts.classify ?? classifyText;
  // A tap on one of our own buttons ("price?", "delivery", ...) is already labelled: the buyer chose the question, so no model is asked.
  const own = msg.channelType === "DM" ? parsePayload(opts.payload) : null;
  const classify: Classify = own ? async () => classificationFor(own) : base;
  // What the owner's rules decided travels with the message, so it can be settled after the jobs ran.
  const carry: Carry = {};
  const jobIds = msg.channelType === "DM" ? await planDm(msg as Msg, classify, carry, opts.payload ?? null, opts.late, opts.wait) : await planComment(msg as Msg, classify, carry, opts.samePostId);
  if (jobIds.length) {
    if (opts.delay) await sleep(jitterMs());
    for (const id of jobIds) await runJob(id, { immediate: true });
  }
  // A rule that only flagged the message has no job; its log row is settled (and a pause applied) here all the same.
  if (carry.tail) await finishRules(carry.tail);
  // The owner is told when the AI runs low or out (src/lib/billing/ai-room.ts), also after a message that was only flagged.
  // Loaded here and inside a catch: a fault there must never stop an answer.
  const { tenantId } = msg.store;
  const sender = msg.authorId ?? msg.externalThreadId;
  if (msg.channelType === "DM" && sender && buyerMediaOn(tenantId)) await flagStickersAfter(msg, sender).catch(() => {});
  await import("@/lib/billing/ai-room").then((m) => m.noteAiRoom(tenantId, { short: !!carry.short })).catch(() => {});
}

/** How often a message the AI could not label is read again before it goes to the owner. */
export const AI_TRIES = 3;

/**
 * The AI did not answer for this message: it is left for a later try (retake.ts takes "ai_wait_N" up again). False once the
 * tries are used: then it goes to the owner.
 */
async function waitForAi(msg: { id: string; outcomeReason: string | null }): Promise<boolean> {
  const tried = Number(/^ai_wait_(\d)$/.exec(msg.outcomeReason ?? "")?.[1] ?? 0);
  if (tried >= AI_TRIES) return false;
  await finish(msg.id, "SKIPPED", `ai_wait_${tried + 1}`);
  return true;
}

/** A message the AI could not label: said plainly when the AI is used up (no allowance and no balance), so the owner knows why it waits. */
async function unlabelledReason(store: { tenantId: string }): Promise<"ai_limit" | "unclear"> {
  try {
    return (await allowanceOf({ scope: store.tenantId })).essentialOpen === false ? "ai_limit" : "unclear";
  } catch {
    return "unclear";
  }
}

async function finish(id: string, outcome: "AUTO_REPLIED" | "FLAGGED" | "SKIPPED", reason: string | null, extra: Prisma.ConversationMessageUpdateInput = {}): Promise<void> {
  await db.conversationMessage.update({ where: { id }, data: { outcome, outcomeReason: reason, ...extra } });
  if (process.env.TELEGRAM_OWNER_ALERTS === "1" && (reason === "needs_you" || reason === "unclear" || reason === "complaint")) void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.onNeedsYou(id)).catch(() => {});
}

export function sentToday(storeId: string, now: Date): Promise<number> {
  return db.outboxJob.count({
    // Replies waiting to go out count too: a burst of comments must not all pass the cap before the first is sent.
    where: { storeId, status: { in: ["SENT", "PENDING"] }, kind: { in: ["PUBLIC_REPLY", "PRIVATE_REPLY", "DM_ANSWER"] }, updatedAt: { gte: startOfShopDay(now) } },
  });
}

async function loadProduct(id: string | null): Promise<(CardProduct & { id: string }) | null> {
  if (!id) return null;
  const p = await db.product.findUnique({ where: { id }, include: { variants: { orderBy: { position: "asc" } } } });
  if (!p?.active) return null;
  return { id: p.id, name: p.name, photos: p.photos, variants: p.variants.map((v) => ({ label: v.label, amountMinor: v.amountMinor, currency: v.currency, inStock: v.inStock })) };
}

/** Another product of the store that is in stock, newest first: offered when the asked one is sold out. */
async function alternativeProduct(storeId: string, notId: string): Promise<CardProduct | null> {
  const p = await db.product.findFirst({
    where: { storeId, active: true, id: { not: notId }, variants: { some: { inStock: true, amountMinor: { gt: 0 } } } },
    orderBy: { updatedAt: "desc" },
    include: { variants: { where: { inStock: true }, orderBy: { position: "asc" } } },
  });
  return p ? { name: p.name, photos: p.photos, variants: p.variants.map((v) => ({ label: v.label, amountMinor: v.amountMinor, currency: v.currency, inStock: v.inStock })) } : null;
}

function waUrl(tenant: Store["tenant"], text: string): string | null {
  return tenant.whatsappNumber ? `${SHOP_ORIGIN}/w/${tenant.slug}?t=${encodeURIComponent(text)}` : null;
}

async function vary(store: Store, sample: string, lang: Lang, tongue?: string): Promise<string> {
  if ((await aiVaryUsed(store.id)) >= (await capsOfStore(store)).aiVaryPerMonth) return sample;
  const r = await varySample(sample, lang, undefined, aiFor(store), tongue);
  if (r.ai) await countAiVary(store.id);
  return r.text;
}

/**
 * Every automatic reply is queued here (the 20-hour nudge only ever follows one), so the AI notice is added here too. `lang` is the
 * reply's language, `tongue` the buyer's own when there are no fixed phrases for it.
 */
async function createJobs(msg: Msg, lang: Lang, planned: JobSpec[], productId: string | null = null, tongue?: string): Promise<string[]> {
  const { id: messageId, store: { id: storeId } } = msg;
  // A comment's thread id is its post, so only a chat may fall back to it for the buyer.
  const specs = await tellBuyer(msg.store, msg.authorId ?? (msg.channelType === "DM" ? msg.externalThreadId : null), lang, planned, tongue);
  // Telegram carries the order buttons as inline buttons (quick replies); the flags above built them in the WhatsApp shape.
  if (msg.platform === "TELEGRAM") for (const s of specs) s.payload = withTelegramButtons(s.payload);
  // Outside Iraq every message a "yes" could answer says whether it was an order's summary. No mark at all: it was queued by
  // the version before the marks, and counts as it did then (lastSent, handSinceSummary).
  if (noticeRequired(msg.store.tenant.region)) for (const s of specs) if (s.kind === "DM_ANSWER" || s.kind === "PRIVATE_REPLY") s.payload.summary ??= false;
  const ids: string[] = [];
  for (const s of specs) {
    // reserved for the immediate run; the sweep only takes it if that run died
    const nextAttemptAt = new Date(Date.now() + 2 * 60_000);
    if (s.kind === "DM_PHOTOS" && s.recipientId) {
      // One photo job per buyer per product: a fixed id makes a racing second insert fail instead of sending twice.
      try {
        const job = await db.outboxJob.create({
          data: { id: `dmphotos_${storeId}_${s.recipientId}_${productId ?? "none"}`, storeId, messageId, kind: s.kind, payload: s.payload as Prisma.InputJsonValue, recipientId: s.recipientId, nextAttemptAt },
          select: { id: true },
        });
        ids.push(job.id);
      } catch (e) {
        if ((e as { code?: string }).code !== "P2002") throw e;
      }
      continue;
    }
    // Only jobs this call created are returned for the immediate run; one that already exists
    // belongs to the run that made it, or to the sweep.
    try {
      const job = await db.outboxJob.create({
        data: { storeId, messageId, kind: s.kind, payload: s.payload as Prisma.InputJsonValue, recipientId: s.recipientId ?? null, nextAttemptAt },
        select: { id: true },
      });
      ids.push(job.id);
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
  }
  return ids;
}

async function ensurePost(store: Store, platform: MetaPlatform, postId: string, now: Date) {
  const key = { storeId_platform_externalPostId: { storeId: store.id, platform, externalPostId: postId } };
  const found = await db.postAutomation.findUnique({ where: key });
  if (found) return found;
  const acc = await accountFor(store, platform);
  const created = (acc && (await fetchPostCreatedAt(acc, postId))) || now;
  return db.postAutomation.upsert({
    where: key,
    create: { storeId: store.id, platform, externalPostId: postId, postCreatedAt: created, activeUntil: new Date(created.getTime() + store.expiryDays * DAY) },
    update: {},
  });
}

/**
 * A comment outside the plan's posts or days (past-limit.ts): with a live MCP Unlimited the owner's rules, and only they, may
 * still act. The rules are read first and the plan only if one could act, both before any model is asked, so a comment no rule
 * could meet costs one query. Without MCP Unlimited the rules it would have met say in their log why they were silent. null: the
 * comment ends as the gate said.
 */
async function pastPost(msg: Msg, input: GateInput, platform: MetaPlatform, postIds: [string, ...string[]]): Promise<{ reason: PostLimit; limited: boolean } | null> {
  // Whether a post limit is what stops it does not depend on the plan.
  if (pastLimit(input, false).do === "stop") return null;
  const privateClosed = input.now.getTime() - msg.createdAt.getTime() >= PRIVATE_REPLY_WINDOW;
  const comment = { platform, postIds, text: msg.content ?? "", limited: false, privateClosed, outside: noticeRequired(msg.store.tenant.region) };
  const met = await rulesFor(msg.store.id, comment);
  if (!met.length) return null;
  const past = pastLimit(input, await hasMcpUnlimited(msg.store.tenantId, input.now));
  if (past.do === "stop") return null;
  if (past.do === "note") {
    await noteUnrun(met, { storeId: msg.store.id, messageId: msg.id, buyerKey: msg.authorId, postId: postIds[0], reason: past.reason });
    return null;
  }
  const limited = past.limited;
  // An author already answered on this post today gets no second reply: only a rule that flags can still act.
  const rules = limited ? met.filter((r) => couldAct(r, { ...comment, limited })) : met;
  // No rule runs for an author Meta does not name: its caps could not be kept (rules/pipeline-hook.ts).
  if (!msg.authorId || !rules.length || (await noneLeft(rules, { storeId: msg.store.id, messageId: msg.id, buyerKey: msg.authorId, now: input.now }))) return null;
  return { reason: past.reason, limited };
}

/**
 * Store.rulesOnly: the rules that can still act on this message. None: no model is asked about it at all, so a shop whose rules
 * are about a few words pays for no other label. As pastPost, for an author Meta does not name or rules whose day is used up.
 */
async function rulesThatMayAct(msg: Msg, buyerKey: string | null, comment: Parameters<typeof rulesFor>[1], now: Date): Promise<boolean> {
  const rules = await rulesFor(msg.store.id, comment);
  return !!buyerKey && !!rules.length && !(await noneLeft(rules, { storeId: msg.store.id, messageId: msg.id, buyerKey, now }));
}

async function planComment(msg: Msg, classify: Classify, carry: Carry, samePostId?: string): Promise<string[]> {
  const store = msg.store;
  const now = new Date();
  const platform = msg.platform as MetaPlatform;
  const postId = msg.externalThreadId;
  const commentId = msg.externalMessageId;
  if (!postId || !commentId) {
    await finish(msg.id, "SKIPPED", "no_post");
    return [];
  }
  const post = await ensurePost(store, platform, postId, now);
  const threadKeys = [msg.parentCommentId, commentId].filter((k): k is string => !!k);
  const [newer, repliedBefore, paused, sent] = await Promise.all([
    db.postAutomation.count({ where: { storeId: store.id, enabled: true, activeUntil: { gt: now }, postCreatedAt: { gt: post.postCreatedAt } } }),
    msg.authorId
      ? db.conversationMessage.count({ where: { storeId: store.id, authorId: msg.authorId, externalThreadId: samePostId ? { in: [postId, samePostId] } : postId, outcome: "AUTO_REPLIED", createdAt: { gt: new Date(now.getTime() - DAY) }, NOT: { id: msg.id } } })
      : Promise.resolve(0),
    db.threadPause.count({ where: { tenantId: store.tenantId, platform, threadKey: { in: threadKeys } } }),
    sentToday(store.id, now),
  ]);
  const plan = await planInForce(store);
  const gateInput: GateInput = {
    now,
    store: { ...store, pausedReason: pausedFor(store.pausedReason, platform) },
    self: { ids: [store.fbPageId, store.igUserId].filter((x): x is string => !!x), username: platform === "META_INSTAGRAM" ? store.igUsername : null },
    author: { id: msg.authorId, name: msg.authorHandle },
    post,
    newerAutomatedPosts: newer,
    postSlots: plan.caps.posts,
    repliedToAuthorOnPostToday: repliedBefore > 0,
    threadPaused: paused > 0,
    sentToday: sent,
    dailyCap: dailyCap(plan.own, store.dailyCap, plan.ai),
  };
  const g = gate(gateInput);
  const past = !g.ok && isPostLimit(g.reason) ? await pastPost(msg, gateInput, platform, samePostId ? [postId, samePostId] : [postId]) : null;
  if (!g.ok && g.reason !== "author_limit" && !past) {
    await finish(msg.id, "SKIPPED", g.reason);
    return [];
  }
  // Already answered this author on this post today: classify anyway, so spam is still hidden and complaints still flagged.
  const limited = past ? past.limited : !g.ok;
  // Rules only (Store.rulesOnly): as past the limits, nothing of the shop's own acts.
  const only = !!past || !!store.rulesOnly;
  if (store.rulesOnly && !past) {
    const outside = noticeRequired(store.tenant.region);
    const privateClosed = now.getTime() - msg.createdAt.getTime() >= PRIVATE_REPLY_WINDOW;
    const comment = { platform, postIds: samePostId ? [postId, samePostId] : [postId], text: msg.content ?? "", limited, privateClosed, outside };
    if (!(await rulesThatMayAct(msg, msg.authorId, comment, now))) {
      // A request to stop is heard without a model.
      if (outside && isFullStopMessage(msg.content ?? "")) await finish(msg.id, "FLAGGED", "needs_you", { intent: stopMark(true, null) });
      else await finish(msg.id, "SKIPPED", g.ok ? "rules_only" : g.reason);
      return [];
    }
  }

  const product = await loadProduct(post.productId);
  const outside = noticeRequired(store.tenant.region);
  const noPrice = unpriced(outside, product);
  let c = await classify(msg.content ?? "", { channel: "comment", productName: product?.name, ai: aiFor(store), ...(outside ? { outside } : {}) });
  // Outside Iraq a comment with no letters is answered in the language the buyer wrote before; with none, in English that is not stored.
  let unworded: Known | null = null;
  if (c && outside && wordless(msg.content ?? "")) {
    unworded = msg.authorId ? await buyerLang(store.id, msg.authorId, outside) : { lang: "en", code: null };
    c = { ...c, language: unworded.lang, tongue: unworded.tongue };
  }
  if (!c) {
    const why = await unlabelledReason(store);
    carry.short = why === "ai_limit";
    // The AI did not answer (not used up): read again in a while (retake.ts).
    if (!past && why === "unclear" && (msg.content ?? "").trim() && (await waitForAi(msg))) return [];
    // Past the limits nothing but a rule could have acted, and no rule acts without a label: it ends as the gate said.
    await finish(msg.id, past ? "SKIPPED" : "FLAGGED", past ? past.reason : why === "unclear" && (msg.content ?? "").trim() ? "needs_you" : why);
    return [];
  }
  // Outside Iraq a writer who asks to be left alone gets nothing automatic, and the owner sees it (rules/optout.ts).
  const said = outside && isFullStopMessage(msg.content ?? "");
  const stop = said || !!c.stop;
  const intent = stopMark(said, c) ?? c.intent;
  const say = replyLang(c.language, outside);
  const templateId = post.templateId ?? store.defaultTemplateId;
  const template = templateId ? await db.automationTemplate.findUnique({ where: { id: templateId } }) : null;
  const canPrivateReply = now.getTime() - msg.createdAt.getTime() < PRIVATE_REPLY_WINDOW;
  const full = decideComment(c, {
    hasProduct: !!product && product.variants.length > 0,
    hasDefaultDm: !!store.defaultDm?.trim(),
    likeComments: store.likeComments,
    autoHideSpam: store.autoHideSpam,
    isFacebook: platform === "META_FACEBOOK",
    whatsappAlways: template?.whatsappAlways ?? false,
    canPrivateReply,
  });
  // Past the post limits, and in a rules-only shop, the shop plans nothing of its own: no reply, like, hide, thanks, card or flag.
  const base: CommentDecision = only ? { actions: [], flag: null } : limited || stop ? limitDecision(full) : full;

  // The owner's rules (SHOP_RULES_ENABLED): their fixed text for this kind of comment replaces our reply; a flag goes to "needs you".
  // ownerRule never throws: any failure is "no rule" and everything below is exactly what it was before rules existed.
  const rule = await ownerRule({
    channel: "comment", tenantId: store.tenantId, storeId: store.id, messageId: msg.id, platform, buyerKey: msg.authorId, threadKey: commentId,
    postIds: samePostId ? [postId, samePostId] : [postId],
    text: msg.content ?? "", viaVoice: false, c, canPrivateReply, limited,
    hasProductCard: base.actions.some((a) => a.kind === "PRIVATE_REPLY" && a.content === "card"), orderInProgress: false, outside: noticeRequired(store.tenant.region),
  });
  carry.tail = rule.tail;
  // There no order is made and no card goes out, so an "I want it" goes on the owner's pile, answered or not. Only a comment a
  // rule could meet has a label at all (pastPost, rulesThatMayAct), so no model is asked for this.
  const wanted = only && !stop && c.type === "ORDER" && c.confidence >= MIN_CONFIDENCE;
  if (only && !rule.reply && !rule.flag) {
    // What needs the owner reaches them in a rules-only shop too: a request to stop, an "I want it", a complaint.
    const complaint = !!store.rulesOnly && c.type === "COMPLAINT" && c.confidence >= MIN_CONFIDENCE;
    const owed = wanted || (!!store.rulesOnly && stop) ? "needs_you" : complaint ? "complaint" : null;
    await finish(msg.id, owed ? "FLAGGED" : "SKIPPED", owed ?? past?.reason ?? (limited ? "author_limit" : "rules_only"), { commentType: c.type, intent, language: unworded ? unworded.code : (c.tongue ?? c.language), confidence: c.confidence });
    return [];
  }
  const decision = rule.reply ? commentDecisionWithRule(base, rule.reply) : base;

  const pub = decision.actions.find((a) => a.kind === "PUBLIC_REPLY");
  const priv = decision.actions.find((a) => a.kind === "PRIVATE_REPLY");

  // Smart replies: the assistant writes the first message (and the public line) in the owner's words. The fixed
  // texts below are what goes out when they are off, over the month's allowance, or the writing fails the guard.
  // They are asked for first, so the wording variation (one more AI call) is not paid for a line that is replaced.
  let defaultDm = rule.reply?.text ?? store.defaultDm;
  // The assistant said the team has to confirm something: the comment goes to the owner's "needs you" pile.
  let smartNeedsOwner = false;
  let smartDm: string | null = null;
  let smartPublic: string | null = null;
  if (store.aiReplies && priv?.kind === "PRIVATE_REPLY" && !rule.reply) {
    const link = product && priv.whatsapp ? waUrl(store.tenant, waText(product, say)) : null;
    const s = await smartTry({ store, kind: "dm_first", lang: say, tongue: c.tongue, message: msg.content ?? "", product, waLink: link });
    if (s) {
      smartNeedsOwner = s.needsOwner;
      smartDm = s.text;
      if (pub?.kind === "PUBLIC_REPLY") {
        const sp = await smartTry({ store, kind: "public", lang: say, tongue: c.tongue, message: msg.content ?? "", product, waLink: null });
        if (sp) smartPublic = sp.text;
      }
    }
  }

  let publicText: string | null = null;
  if (pub?.kind === "PUBLIC_REPLY") {
    if (smartPublic !== null) publicText = smartPublic;
    else {
      const own = pub.style === "answer" ? template?.publicSamples : template?.thanksSamples;
      const samples = own?.length ? own : DEFAULT_SAMPLES[pub.style][say];
      publicText = await vary(store, pickOne(samples), say, c.tongue);
    }
  }

  let card: { text: string; elements: ReturnType<typeof fbCardElements> } | null = null;
  if (priv?.kind === "PRIVATE_REPLY" && priv.content === "card" && product) {
    if (smartDm !== null) {
      card = { text: smartDm, elements: [] };
    } else {
      const wa = priv.whatsapp ? waUrl(store.tenant, waText(product, say)) : null;
      const greeting = template?.dmGreeting === false ? COPY[say].hello : await vary(store, COPY[say].hello, say, c.tongue);
      card = { text: dmText({ greeting, product, store, lang: say, waUrl: wa }), elements: fbCardElements(product, store, say, wa) };
    }
  } else if (priv?.kind === "PRIVATE_REPLY" && priv.content === "default_dm" && smartDm !== null) {
    defaultDm = smartDm;
  }

  const specs = buildCommentJobs({ decision, platform, commentId, authorName: msg.authorHandle, publicText, card, defaultDm });
  const ids = await createJobs(msg, say, specs, null, c.tongue);
  const language = unworded ? unworded.code : (c.tongue ?? c.language);
  if (limited && !stop && !decision.flag && !specs.length && !rule.flag) {
    await finish(msg.id, "SKIPPED", "author_limit", { commentType: c.type, intent, language, confidence: c.confidence });
    // No second reply for this buyer today, but an order is still an order.
    if (c.type === "ORDER" && c.confidence >= MIN_CONFIDENCE && !noPrice) await openOrder(msg, product);
    return [];
  }
  const replied = specs.some((s) => s.kind === "PUBLIC_REPLY" || s.kind === "PRIVATE_REPLY");
  await finish(msg.id, replied ? "AUTO_REPLIED" : "FLAGGED", rule.flag || stop || wanted || (!only && noPrice && SMART_TYPES.includes(c.type)) ? "needs_you" : decision.flag ?? (replied ? (smartNeedsOwner ? "needs_you" : null) : "no_action"), {
    commentType: c.type, intent, language, confidence: c.confidence, boundProductId: product?.id ?? null,
  });
  // A buyer asking to order is an order whatever the shop answered, even when it only flagged the comment for the merchant.
  // Low confidence is a guess, and a guess must not open an order the merchant then has to sort out.
  // No order is started where only the owner's rules act (a post past the limits, a rules-only shop).
  if (c.type === "ORDER" && c.confidence >= MIN_CONFIDENCE && !noPrice && !only && !stop) await openOrder(msg, product);
  return ids;
}

/** Messenger/Instagram: the product whose card we sent this buyer in the last 7 days. */
async function boundProduct(storeId: string, senderId: string, now: Date) {
  const bound = await db.outboxJob.findFirst({
    where: { storeId, kind: "PRIVATE_REPLY", status: "SENT", recipientId: senderId, updatedAt: { gt: new Date(now.getTime() - PRIVATE_REPLY_WINDOW) } },
    orderBy: { updatedAt: "desc" },
    select: { updatedAt: true, message: { select: { boundProductId: true } } },
  });
  const product = await loadProduct(bound?.message.boundProductId ?? null);
  return product ? { product, sentAt: bound!.updatedAt } : null;
}

const productNames = (storeId: string) => db.product.findMany({ where: { storeId, active: true }, select: { id: true, name: true } });

/**
 * Messenger/Instagram: the product this message names, else the one the buyer's chat moved to since the card we sent them, else
 * the card's. A buyer who got no card is answered for the product they name; where `noCard` (buyer-media.ts is on) also for the
 * product of their newest message of the last 7 days that had one (a shared post of the shop's), as on WhatsApp.
 */
async function metaProduct(storeId: string, platform: ShopPlatform, senderId: string, text: string, now: Date, noCard = false) {
  const card = await boundProduct(storeId, senderId, now);
  const lastSince = () =>
    db.conversationMessage.findFirst({
      where: { storeId, platform, channelType: "DM", authorId: senderId, boundProductId: { not: null }, createdAt: { gt: card?.sentAt ?? new Date(now.getTime() - PRIVATE_REPLY_WINDOW) } },
      orderBy: { createdAt: "desc" },
      select: { boundProductId: true },
    });
  const named = productNamedIn(text, await productNames(storeId));
  if (named) return loadProduct(named);
  if (!card && !noCard) return null;
  return (await loadProduct((await lastSince())?.boundProductId ?? null)) ?? card?.product ?? null;
}

/**
 * WhatsApp has no comment card to bind the thread: the product the message names
 * (the shop's wa.me link pre-fills "<product> — <price>"), else the one this buyer
 * asked about in the last 7 days.
 */
async function whatsappProduct(storeId: string, senderId: string, text: string, now: Date) {
  const products = await db.product.findMany({ where: { storeId, active: true }, select: { id: true, name: true } });
  const named = productNamedIn(text, products);
  if (named) return loadProduct(named);
  const last = await db.conversationMessage.findFirst({
    where: { storeId, platform: "WHATSAPP", authorId: senderId, boundProductId: { not: null }, createdAt: { gt: new Date(now.getTime() - PRIVATE_REPLY_WINDOW) } },
    orderBy: { createdAt: "desc" },
    select: { boundProductId: true },
  });
  return loadProduct(last?.boundProductId ?? null);
}

/** Telegram has no comment card to bind the thread: the product the buyer names, else the one this chat asked about in the last 7 days. */
async function telegramProduct(storeId: string, senderId: string, text: string, now: Date) {
  const products = await db.product.findMany({ where: { storeId, active: true }, select: { id: true, name: true } });
  const named = productNamedIn(text, products);
  if (named) return loadProduct(named);
  const last = await db.conversationMessage.findFirst({
    where: { storeId, platform: "TELEGRAM", authorId: senderId, boundProductId: { not: null }, createdAt: { gt: new Date(now.getTime() - PRIVATE_REPLY_WINDOW) } },
    orderBy: { createdAt: "desc" },
    select: { boundProductId: true },
  });
  return loadProduct(last?.boundProductId ?? null);
}

/**
 * A bare /start. The webhook already sent the shop's welcome, so the assistant says nothing more, except after a product link
 * (t.me/<bot>?start=p_<id>, the webhook set boundProductId): then the chat opens with that product's photos and price.
 */
async function planStart(msg: Msg, senderId: string, outside: boolean): Promise<string[]> {
  const store = msg.store;
  const product = await loadProduct(msg.boundProductId ?? null);
  if (!product) {
    await finish(msg.id, "AUTO_REPLIED", null);
    return [];
  }
  // Outside Iraq a product with no price gets no card: the owner is told instead.
  if (unpriced(outside, product)) {
    await finish(msg.id, "FLAGGED", "needs_you", { commentType: "QUESTION", intent: "price", boundProductId: product.id });
    return [];
  }
  const known = await buyerLang(store.id, senderId, outside, null, true);
  const lang = replyLang(known.lang, outside);
  const photosSent = await db.outboxJob.count({ where: { id: `dmphotos_${store.id}_${senderId}_${product.id}` } });
  let answer = answerText("price", product, store, lang, null);
  if (answer && product.variants.length && !inStockOf(product).length) {
    const alt = await alternativeProduct(store.id, product.id);
    if (alt) answer = `${answer}\n\n${alternativeLine(alt, lang)}`;
  }
  const actions: DmAction[] = [...(photosSent === 0 && product.photos.length ? [{ kind: "DM_PHOTOS" as const }] : []), { kind: "DM_ANSWER", intent: "price", whatsapp: false }];
  // The buttons are fixed phrases: a buyer whose language has none gets no buttons in another one.
  const quickReplies = answer && !known.tongue && autoQuickRepliesOn() ? standardReplies(lang, REPLY_KINDS.filter((k) => k !== "price")) : undefined;
  const specs = buildDmJobs({ actions, recipientId: senderId, photos: product.photos, answerText: answer, quickReplies });
  const ids = await createJobs(msg, lang, specs, product.id, known.tongue);
  await finish(msg.id, specs.length ? "AUTO_REPLIED" : "FLAGGED", fullySoldOut(product) ? "needs_you" : null, { commentType: "QUESTION", intent: "price", language: outside ? known.code : lang, boundProductId: product.id });
  return ids;
}

/**
 * A chat of a rules-only shop (Store.rulesOnly): only the owner's rules act. No card, photos, order step, AI answer or reminder.
 * A message no rule could meet is not labelled and is left alone, except a request to stop, which the owner sees.
 */
async function planRulesDm(msg: Msg, senderId: string, classify: Classify, carry: Carry, late: boolean): Promise<string[]> {
  const store = msg.store;
  const now = new Date();
  const platform = msg.platform as ShopPlatform;
  const outside = noticeRequired(store.tenant.region);
  const telegram = platform === "TELEGRAM";
  const own = buyerMediaOn(store.tenantId) ? storedMedia(msg.transcript) : null;
  let text = own ? wordsOf(msg.content, own) : typedText(msg.content ?? "").trim();
  const command = telegram ? commandOf(text) : null;
  // /order, /contact... are plain requests a rule's words may meet; a bare /start asks for nothing.
  if (command) text = commandRequest(text) ?? (command === "start" ? "" : text);
  const viaVoice = (msg.content ?? "").trimStart().startsWith("[audio]");
  const said = outside && isFullStopMessage(text);
  const asked = !!text && (await rulesThatMayAct(msg, senderId, { channel: "dm", platform, postIds: [], text, viaVoice, limited: false, outside }, now));
  if (!asked) {
    if (said) await finish(msg.id, "FLAGGED", "needs_you", { intent: stopMark(true, null) });
    else await finish(msg.id, "SKIPPED", "rules_only");
    return [];
  }
  let c = await classify(text, { channel: "dm", ai: aiFor(store), ...(outside ? { outside } : {}) });
  // Outside Iraq a message with no letters says nothing about its language: the one known from before answers.
  let unworded: Known | null = null;
  if (c && outside && (command || wordless(text))) {
    unworded = await buyerLang(store.id, senderId, outside, null, telegram);
    c = { ...c, language: unworded.lang, tongue: unworded.tongue };
  }
  const stop = said || !!c?.stop;
  const mark = stopMark(said, c);
  if (late && !(c && c.confidence >= MIN_CONFIDENCE && LATE_TYPES.includes(c.type))) {
    await finish(msg.id, "SKIPPED", "thread_paused", { commentType: c?.type ?? "OTHER", ...(mark ? { intent: mark } : {}) });
    return [];
  }
  const rule = await ownerRule({
    channel: "dm", tenantId: store.tenantId, storeId: store.id, messageId: msg.id, platform, buyerKey: senderId, threadKey: senderId,
    text, viaVoice, c, canPrivateReply: true, limited: false, hasProductCard: false, orderInProgress: false, outside,
  });
  carry.tail = rule.tail;
  const data = {
    commentType: c?.type ?? null, intent: mark ?? c?.intent ?? null, language: unworded ? unworded.code : (c?.tongue ?? c?.language ?? null), confidence: c?.confidence ?? null,
  };
  if (stop) {
    await finish(msg.id, "FLAGGED", "needs_you", data);
    return [];
  }
  const specs = rule.reply
    ? buildDmJobs({ actions: [{ kind: "DM_ANSWER", intent: c?.intent ?? "none", whatsapp: false }], recipientId: senderId, photos: [], answerText: rule.reply.text })
    : [];
  const ids = await createJobs(msg, c ? replyLang(c.language, outside) : outside ? "en" : "ckb", specs, null, c?.tongue);
  // What needs the owner: a rule's flag, an "I want it" (no order is taken here), a complaint, a message the AI could not read.
  const sure = !!c && c.confidence >= MIN_CONFIDENCE;
  let flag: string | null = rule.flag || (sure && c?.type === "ORDER") ? "needs_you" : sure && c?.type === "COMPLAINT" ? "complaint" : null;
  if (!flag && !rule.reply && !c) {
    flag = await unlabelledReason(store);
    carry.short = flag === "ai_limit";
    if (flag === "unclear" && text) {
      if (await waitForAi(msg)) return [];
      flag = "needs_you";
    }
  }
  await finish(msg.id, specs.length ? "AUTO_REPLIED" : flag ? "FLAGGED" : "SKIPPED", flag ?? (specs.length ? null : "rules_only"), data);
  return ids;
}

async function planDm(msg: Msg, classify: Classify, carry: Carry, payload: string | null = null, late = false, wait = false): Promise<string[]> {
  // The shop's /w/ page opens WhatsApp: a Telegram chat is never sent there, so no answer built below carries that link.
  if (msg.platform === "TELEGRAM") msg = { ...msg, store: { ...msg.store, tenant: { ...msg.store.tenant, whatsappNumber: null } } };
  const store = msg.store;
  const now = new Date();
  const platform = msg.platform as ShopPlatform;
  const senderId = msg.authorId ?? msg.externalThreadId;
  if (!senderId) {
    await finish(msg.id, "SKIPPED", "no_sender");
    return [];
  }
  const [paused, sent] = await Promise.all([
    db.threadPause.count({ where: { tenantId: store.tenantId, platform, threadKey: senderId, ...activePause(now) } }),
    sentToday(store.id, now),
  ]);
  const plan = await planInForce(store);
  const g = gateDm({ store: { ...store, pausedReason: pausedFor(store.pausedReason, platform) }, threadPaused: paused > 0, sentToday: sent, dailyCap: dailyCap(plan.own, store.dailyCap, plan.ai) });
  if (!g.ok) {
    // Outside Iraq the bot stays out, but a cancel written meanwhile is not lost: the owner finds it on their pile and on the order.
    const cancelled = g.reason === "thread_paused" && noticeRequired(store.tenant.region) ? await cancelWhileResting(msg, senderId, payload, now) : null;
    if (cancelled) await finish(msg.id, "FLAGGED", "needs_you", { commentType: "ORDER", boundProductId: cancelled.productId });
    // A buyer past the day's replies waits for the owner: counted with "needs you".
    else await finish(msg.id, g.reason === "daily_cap" ? "FLAGGED" : "SKIPPED", g.reason);
    return [];
  }

  if (store.rulesOnly) return planRulesDm(msg, senderId, classify, carry, late);

  const whatsapp = platform === "WHATSAPP";
  const outside = noticeRequired(store.tenant.region);
  // Shared posts and pictures (buyer-media.ts). Off: everything below is as it was.
  const media = buyerMediaOn(store.tenantId);
  const own = media ? storedMedia(msg.transcript) : null;
  // typedText: a media token's caption, or a voice note's transcript ("[audio] <words>"), on every platform.
  let text = own ? wordsOf(msg.content, own) : typedText(msg.content ?? "").trim();
  if (own?.kind === "sticker" && !text) {
    await settleSticker(msg, senderId);
    return [];
  }
  const telegram = platform === "TELEGRAM";
  const command = telegram && !!commandOf(text);
  // Telegram commands: /products, /order, /contact, /location are plain requests; a bare /start is not a question for the assistant.
  let requested = false;
  if (telegram) {
    const request = commandRequest(text);
    if (request) {
      text = request;
      requested = true;
    } else if (commandOf(text) === "start" && !payload) return planStart(msg, senderId, outside);
  }

  // A tap on our "Confirm / Change address / Cancel order" buttons (WhatsApp) while the order's details are being collected.
  // Confirm is a plain "yes" turn; the other two are answered here, since their words alone would not tell the order flow what to do.
  const tap = whatsapp || telegram ? parseOrderTap(payload) : null;
  const tapped = tap ? await collectingOrder(store.id, senderId, now) : null;
  if (tap && tapped) {
    if (tap.action === "ok") text = ORDER_WORDS[tap.lang].ok.says;
    else {
      const reply = tap.action === "cancel" ? CANCELLED_TEXT[tap.lang] : questionText(["address"], tap.lang);
      await db.order.update({ where: { id: tapped.id }, data: tap.action === "cancel" ? { status: "CANCELLED", collect: "done" } : { address: null, collect: "ask" } });
      if (outside && tap.action === "cancel") await leaveOthers(store.id, senderId, tapped.id);
      // An English button may belong to a buyer whose language has none: that language is kept.
      const tongue = outside && tap.lang === "en" ? (await buyerLang(store.id, senderId, outside)).tongue : undefined;
      const ids = await createJobs(msg, tap.lang, [{ kind: "DM_ANSWER", payload: { recipientId: senderId, message: { text: reply } }, recipientId: senderId }], null, tongue);
      await finish(msg.id, "AUTO_REPLIED", null, { commentType: "ORDER", language: tongue ?? tap.lang, boundProductId: tapped.productId ?? null });
      return ids;
    }
  }

  // Outside Iraq, a whole message that asks to be left alone is no answer to the order being collected (rules/optout.ts).
  const said = outside && isFullStopMessage(text);

  const find = (words: string) =>
    whatsapp ? whatsappProduct(store.id, senderId, words, now) : telegram ? telegramProduct(store.id, senderId, words, now) : metaProduct(store.id, platform, senderId, words, now, media && !!words);

  // One answer for one thought: a message that is only media, or a short one about nothing known yet, waits a moment; if a newer
  // one came, that one answers. Else this one answers, with what the unanswered ones before it said.
  let turn: Turn | null = null;
  let unsaid = false;
  // What the models read: they keep the first 600 characters, so long earlier words are cut and never the newest message.
  let read = text;
  if (media) {
    const plain = !payload && !command;
    const short = plain && !!text && text.length < SHORT_TEXT;
    const open = short ? await collectingOrder(store.id, senderId, now) : null;
    // A "yes" to the order's summary, typed or tapped, is a turn of its own: nothing is put in front of it. Outside Iraq so is a "no".
    const yes = (!!open && (isYes(text, outside) || (outside && (isBareNo(text) || !!sureCancelOf(text))))) || !!(tap && tapped);
    // What nobody can ask about (a payment slip, a picture that was not read, a video, a voice note without words) settles itself
    // at once, as it does without the switch: it must never be lost behind the next message.
    const slip = !!own && isPaper({ stored: own, productId: null });
    const settles = slip || (!text && !(own && canAsk(own)));
    const waitMs = !wait || settles ? 0 : !text ? MEDIA_WAIT_MS : short && !open && !(await find(text)) ? TEXT_WAIT_MS : 0;
    turn = await takeTurn(msg, senderId, { wait, waitMs, yields: plain && !yes && !settles, alone: yes });
    if (!turn) return [];
    if (!yes) {
      const before = turn.words.join("\n");
      const room = Math.max(0, MODEL_TEXT - text.length - 1);
      read = [room ? before.slice(-room) : "", text].filter(Boolean).join("\n");
      text = [before, text].filter(Boolean).join("\n");
    }
    unsaid = yes && turn.words.length > 0;
  }
  // A payment slip, a paper or a private picture: the owner looks, and no AI writes about it.
  const paper = !!turn?.media.some(isPaper);
  // ... and so does whatever came along and is not answered: the answer below then carries the owner's mark.
  // Two shared posts and one "price?": only the newest can be answered about.
  const several = (turn?.media.filter((s) => s.stored.kind !== "story" && canAsk(s.stored)).length ?? 0) > 1;
  const owed = paper || !!turn?.unseen || unsaid || several;
  if (paper && !text) {
    await finish(msg.id, "FLAGGED", "needs_you");
    return [];
  }
  const shared = turn ? subjectOf(turn) : null;
  const viaVoice = (msg.content ?? "").trimStart().startsWith("[audio]") || !!turn?.viaVoice;
  const withPicture = (msg.content ?? "").trimStart().startsWith("[image]");

  // A buyer in the middle of giving their order details (or whose order comment we answered privately): this message is the next answer.
  const collecting = text && !said ? ((await collectingOrder(store.id, senderId, now)) ?? (whatsapp ? null : await commentOrder(store.id, senderId, now))) : null;
  // Outside Iraq: an order just taken up from a comment is the only one this buyer's next "yes" may record.
  if (outside && collecting && collecting.collect == null) await leaveOthers(store.id, senderId, collecting.id);
  /** A fixed reply about the order being collected, in the buyer's language. */
  const tellOrder = async (order: CollectRow, say: (lang: Lang) => string, more: { flag: boolean; yesAsked?: boolean; cancelAsked?: boolean }) => {
    const known = await buyerLang(store.id, senderId, outside, order.sourceLang ?? sureCancelOf(text), telegram);
    const lang = replyLang(known.lang, outside);
    const waButtons = (more.yesAsked || more.cancelAsked) && order.collect === "confirm" && (whatsapp || telegram) && autoQuickRepliesOn() ? orderButtons(lang) : undefined;
    const specs = buildDmJobs({ actions: [{ kind: "DM_ANSWER", intent: "none", whatsapp: false }], recipientId: senderId, photos: [], answerText: say(lang), waButtons });
    for (const s of specs) {
      if (s.kind !== "DM_ANSWER") continue;
      if (more.yesAsked) s.payload.yesAsked = true;
      if (more.cancelAsked) s.payload.cancelAsked = true;
    }
    const ids = await createJobs(msg, lang, specs, null, known.tongue);
    await finish(msg.id, "AUTO_REPLIED", more.flag || owed ? "needs_you" : null, { commentType: "ORDER", language: known.code, boundProductId: order.productId ?? null });
    return ids;
  };
  // Outside Iraq a bare "no" to the summary asks what to change. It confirms nothing and cancels nothing, so no model is asked;
  // the summary is shown again before any yes records the order.
  if (outside && collecting?.collect === "confirm" && isBareNo(text)) {
    await db.order.update({ where: { id: collecting.id }, data: { collect: "ask" } });
    return tellOrder(collecting, changeText, { flag: false });
  }
  // What this message says about the order, when it was already read for the order being collected: one model call a message.
  let seen: Details | null = null;
  if (collecting) {
    const cp = await loadProduct(collecting.productId);
    const inStock = inStockOf(cp);
    const exact = isYes(text, outside);
    const missing = outside ? missingFields(collecting, msg.authorHandle, inStock, true) : [];
    // Outside Iraq an exact yes to the summary needs no model.
    const got: Details = outside && exact && collecting.collect === "confirm" ? {} : await extractDetails(read, inStock, aiFor(store), outside, outside ? shopAsked(collecting.collect, missing) : undefined);
    // Outside Iraq with a dead model the phone is only a guess (a parcel or order number looks like one): it never replaces
    // the one the order has, and the owner is told either way.
    const guessed = outside && !!got.failed && !!got.phone;
    const kept = guessed && !!collecting.phone && got.phone !== collecting.phone;
    const d: Details = guessed && collecting.phone ? { ...got, phone: undefined } : got;
    seen = d;
    let verdict = outside ? verdictOf({ text, yes: exact, cancel: !!sureCancelOf(text), stance: d.failed ? undefined : (d.stance ?? null), newDetail: hasDetails(d) }) : null;
    // Outside Iraq: a cancel is in the air, and what was last sent to this buyer says what their answer is an answer to.
    const sure = outside ? sureCancelOf(text) : null;
    const cancelSeen = !!sure || d.stance === "cancel";
    const last = verdict === "again" || verdict === "confirm" ? await lastSent(store.id, senderId) : null;
    // We told them which word cancels: that word does, whatever the model makes of it.
    if (verdict === "again" && sure && last?.cancelAsked) verdict = "cancel";
    if (verdict === "cancel") {
      // As the Cancel button does. A cancelled order is the owner's to see.
      await db.order.update({ where: { id: collecting.id }, data: { status: "CANCELLED", collect: "done" } });
      await leaveOthers(store.id, senderId, collecting.id);
      return tellOrder(collecting, (lang) => CANCELLED_TEXT[lang], { flag: true });
    }
    // A yes records only what the bot showed last: after its own answer, question or private reply to another post, the
    // summary is shown again. A tapped button names what it confirms.
    if (collecting.collect === "confirm" && !tapped && !cancelSeen && (verdict === "confirm" || verdict === "again") && last?.stale) verdict = "summary";
    // Nothing is missing and no summary is waiting ("nothing to change"): it is shown, not asked about.
    if (verdict === "again" && !cancelSeen && collecting.collect !== "confirm" && !missing.length) verdict = "summary";
    if (verdict === "again" && !hasDetails(d)) {
      // Nothing is recorded or cancelled. Asked once more, never twice in a row.
      if (cancelSeen ? last?.cancelAsked : await yesJustAsked(store.id, senderId)) {
        await finish(msg.id, "FLAGGED", "needs_you", { commentType: "ORDER", boundProductId: collecting.productId });
        return [];
      }
      if (cancelSeen) {
        return tellOrder(collecting, (lang) => [cancelHowText(lang), collecting.collect === "confirm" ? confirmText(lang) : null].filter(Boolean).join("\n"), { flag: true, cancelAsked: true });
      }
      return tellOrder(collecting, (lang) => (missing.length && collecting.collect !== "confirm" ? questionText(missing, lang) : confirmText(lang)), { flag: true, yesAsked: true });
    }
    // The number set aside above: the buyer sees what the order holds.
    if (kept) verdict = "summary";
    // The owner wrote to this buyer after the summary: a yes may answer the owner, so the summary is shown again first.
    if (verdict === "confirm" && collecting.collect === "confirm" && (await handSinceSummary(store, platform, senderId))) verdict = "summary";
    if (hasDetails(d) || (outside ? verdict === "confirm" || verdict === "summary" : exact)) {
      // Outside Iraq an order of 0 for a product with no price is never recorded: the owner prices it.
      if (unpriced(outside, cp) && !collecting.amountMinor) {
        await finish(msg.id, "FLAGGED", "needs_you", { commentType: "ORDER", boundProductId: collecting.productId });
        return [];
      }
      // An order opened from a comment: its author id is not the chat id, so the comment's own language is what is known.
      const known = await buyerLang(store.id, senderId, outside, collecting.sourceLang, telegram);
      const lang = replyLang(known.lang, outside);
      // Sold out: nothing is collected or confirmed; the buyer is told, with what the shop does have.
      const gone = cp && fullySoldOut(cp) ? cp : null;
      const { reply: stepReply, confirm, soldOut } = gone
        ? { reply: await withAlternative(store.id, gone.id, answerText("availability", gone, store, lang, null)!, lang), confirm: false, soldOut: false }
        : await collectStep(store, collecting, d, text, lang, msg.authorHandle, inStock, outside ? { yes: verdict === "confirm" && collecting.collect === "confirm", gone: soldOutSizes(cp) } : undefined);
      // Words that came with a picture say what to make of it, whatever else was read from them.
      const reply = withPicture && !paper && !gone && !exact && !cancelSeen && (await keepWish(collecting.id, wishOf(text, true, { outside }))) ? `${NOTED[lang]}\n\n${stepReply}` : stepReply;
      const waButtons = (whatsapp || telegram) && confirm && autoQuickRepliesOn() ? orderButtons(lang) : undefined;
      const specs = buildDmJobs({ actions: [{ kind: "DM_ANSWER", intent: "none", whatsapp: false }], recipientId: senderId, photos: [], answerText: reply, waButtons });
      if (outside && confirm) markSummary(specs);
      const ids = await createJobs(msg, lang, specs, null, known.tongue);
      // The order step names a variant that is sold out: the shop owner is told (the buyer gets no extra message).
      // Outside Iraq only a language that is known is stored: a phone number or an address is no guide to it.
      await finish(msg.id, "AUTO_REPLIED", owed || guessed || cancelSeen || gone || soldOut || (cp && soldOutLabelIn(text, cp.variants)) ? "needs_you" : null, { commentType: "ORDER", language: outside ? known.code : lang, boundProductId: cp?.id ?? null });
      return ids;
    }
  }

  let product = await find(text);
  // What the buyer shared is what they ask about, unless their words name a product: never another product's price for it. Words
  // under a story keep the chat's product (a story names no other), and so do all words where no smart reply can be written: the
  // card then answers as it does without the switch.
  if (shared && !(text && productNamedIn(text, await productNames(store.id)))) {
    const tied = await loadProduct(shared.stored.kind === "image" ? null : shared.productId);
    const keep = !!product && !!text && !tied && (shared.stored.kind === "story" || !store.aiReplies || !!(await smartShortage(store)));
    if (!keep) product = tied;
  }
  if (telegram && text && store.aiReplies) showTyping(store, senderId);
  const photosSent = product ? await db.outboxJob.count({ where: { id: `dmphotos_${store.id}_${senderId}_${product.id}` } }) : 0;
  // Nothing typed: what was shared is the question. A post of the shop's with a product is a question about its price.
  const asks = !text && !!shared;
  const kept = asks && product ? await buyerLang(store.id, senderId, outside, null, telegram) : null;
  let c: Classification | null = text
    ? await classify(read, { channel: "dm", productName: product?.name, ai: aiFor(store), ...(outside ? { outside } : {}) })
    : kept ? { type: "QUESTION", intent: "price", language: kept.lang, tongue: kept.tongue, confidence: 1 } : null;
  // Outside Iraq some messages say nothing about the buyer's language: what was shared with no words, emoji or a number, and a
  // Telegram command (its English sentence is ours). The language known from before answers, and only that one is stored.
  let unworded: Known | null = outside ? kept : null;
  if (c && outside && text && (command || wordless(text))) {
    unworded = await buyerLang(store.id, senderId, outside, null, telegram);
    c = { ...c, language: unworded.lang, tongue: unworded.tongue };
  }
  const say = replyLang(c?.language ?? "ckb", outside);
  // The fixed list, or the label: nothing automatic is sent and the owner sees the chat. Nobody is stored on a list: the next
  // message of theirs is answered as any other.
  const stop = said || !!c?.stop;
  const mark = stopMark(said, c);
  // The type is stored, so the sweep does not look at (and pay for) this message again.
  if (late && !(c && c.confidence >= MIN_CONFIDENCE && LATE_TYPES.includes(c.type))) {
    await finish(msg.id, "SKIPPED", "thread_paused", { commentType: c?.type ?? "OTHER", ...(mark ? { intent: mark } : {}) });
    return [];
  }
  const decision = decideDm(c, { boundProduct: !!product, firstReply: photosSent === 0, hasPhotos: (product?.photos.length ?? 0) > 0 });
  const ordering = !stop && c?.type === "ORDER" && c.confidence >= MIN_CONFIDENCE;
  // Iraq's governorates say nothing about a buyer abroad ("Babil Road, London").
  const city = outside ? null : cityIn(text);
  const noPrice = unpriced(outside, product);
  const orderId = ordering && !noPrice ? await openOrder(msg, product, { city, deliveryFeeMinor: feeFor(store, city) }) : null;
  // An order with no product gets no step-by-step questions: what the buyer writes is put on it here (orders/fill.ts).
  if (text && !stop && !collecting && !(orderId && product)) {
    await fillBareOrder({ storeId: store.id, buyerKey: senderId, text, type: c?.type ?? null, intent: c?.intent ?? null, outside, whatsapp, picture: withPicture && !paper, ai: store.aiReplies ? aiFor(store) : null });
  }

  // How they want the thing made, on the order this chat is about: the one this message opened, else the one being collected.
  const wishOn = orderId && product ? orderId : collecting?.id;
  const noted = !!text && !!wishOn && !stop && !paper && (c?.type === "ORDER" || c?.type === "OTHER") && (await keepWish(wishOn, wishOf(text, withPicture, { outside, first: !collecting })));

  // The owner's rules (SHOP_RULES_ENABLED): after the order being collected had its turn, so a buyer giving an address is never
  // interrupted. Their fixed text replaces our answer; a flag goes to "needs you". Never throws: any failure is "no rule".
  // Owner rules cover Telegram chats too (rules/types.ts PLATFORMS, channel dm only: Telegram has no comments).
  const rule = await ownerRule({
    channel: "dm", tenantId: store.tenantId, storeId: store.id, messageId: msg.id, platform, buyerKey: senderId, threadKey: senderId,
    text, viaVoice, c, canPrivateReply: true, limited: false,
    hasProductCard: decision.actions.some((a) => a.kind === "DM_ANSWER"), orderInProgress: !!collecting, outside,
  });
  carry.tail = rule.tail;
  if (stop) {
    await finish(msg.id, "FLAGGED", "needs_you", {
      commentType: c?.type ?? null, intent: mark ?? c?.intent ?? null, language: unworded ? unworded.code : (c?.tongue ?? c?.language ?? null), confidence: c?.confidence ?? null, boundProductId: product?.id ?? null,
    });
    return [];
  }

  // The AI did not answer and no rule of the owner's did: nothing is sent yet, the message is read again (retake.ts).
  let unread = false;
  if (!c && text && !said && !paper && !rule.reply && !rule.flag && (await unlabelledReason(store)) === "unclear") {
    if (await waitForAi(msg)) return [];
    unread = true;
  }

  let answer: string | null = null;
  let waButtons: ReturnType<typeof orderButtons> | undefined;
  // Outside Iraq: the answer is the order's summary (remembered, for a "yes" after the owner wrote by hand).
  let summed = false;
  const ans = decision.actions.find((a) => a.kind === "DM_ANSWER");
  if (ans?.kind === "DM_ANSWER" && product && c && ordering && orderId && fullySoldOut(product)) {
    // Sold out: said so, and no details are asked for. The order row still shows the owner the demand.
    answer = answerText("availability", product, store, say, null);
  } else if (ans?.kind === "DM_ANSWER" && product && c && ordering && orderId) {
    // An order: ask for the details the order still lacks, in this same chat.
    const order = await db.order.findUnique({ where: { id: orderId }, select: COLLECT_SELECT });
    if (order && order.collect !== "done") {
      const inStock = inStockOf(product);
      // Outside Iraq collecting starts here: the buyer's other unfinished orders are left for the owner.
      if (outside) await leaveOthers(store.id, senderId, orderId);
      // What was read for the earlier order is read; only the size is matched again, against this product's sizes.
      const d: Details = outside && seen ? { ...seen, variant: parseDetails({ variant: seen.variant }, text, inStock, true).variant } : await extractDetails(read, inStock, aiFor(store), outside);
      // On WhatsApp the sender id is the buyer's own number.
      if (whatsapp && !d.phone) {
        const p = normalizePhone(`+${senderId}`);
        if (p.ok) d.phone = p.digits;
      }
      // A yes is only ever taken above, from the order being collected.
      const step = await collectStep(store, order, d, text, say, msg.authorHandle, inStock, outside ? { yes: false, gone: soldOutSizes(product) } : undefined);
      answer = noted ? `${NOTED[say]}\n\n${step.reply}` : step.reply;
      summed = outside && step.confirm;
      if ((whatsapp || telegram) && step.confirm && autoQuickRepliesOn()) waButtons = orderButtons(say);
    }
  }
  // With no price there is no card to send; only what delivery costs can still be said.
  if (!answer && ans?.kind === "DM_ANSWER" && product && c && !(noPrice && ans.intent !== "delivery")) {
    // Inside WhatsApp a "message us on WhatsApp" link points back at the same chat.
    const wa = ans.whatsapp && !whatsapp ? waUrl(store.tenant, waText(product, say)) : null;
    answer = answerText(ans.intent, product, store, say, wa, city);
  }
  // The rule's text is the whole answer: no sold-out alternative is added to it, no AI writes over it, no nudge follows it.
  if (rule.reply) answer = rule.reply.text;
  if (!rule.reply && answer && product && c && product.variants.length && !inStockOf(product).length) {
    const alt = await alternativeProduct(store.id, product.id);
    if (alt) answer = `${answer}\n\n${alternativeLine(alt, say)}`;
  }
  // Smart replies: where the fixed answers cannot (a question they do not cover, a haggle, a message with no
  // product yet) the assistant answers in the owner's words, within the guards. An order being collected keeps
  // its own step-by-step answers.
  let actions = rule.reply ? dmActionsWithRule(decision.actions, c?.intent ?? "none") : decision.actions;
  let smartFlag: string | null | undefined;
  let namedId: string | null = null;
  let answerLang: Lang = (c && say) ?? (outside ? "en" : "ckb");
  let answerTongue = c?.tongue;
  // Outside Iraq: the buyer's stored language, when a short message answered in it did not show it. It is stored again.
  let keptCode: string | undefined;
  // Two bots answering each other would use up the shop's AI share.
  const answersIn = (ms: number) =>
    db.outboxJob.count({ where: { storeId: store.id, recipientId: senderId, kind: { in: ["DM_ANSWER", "PRIVATE_REPLY"] }, createdAt: { gt: new Date(now.getTime() - ms) } } });
  const lately = store.aiReplies && (text || asks) && !rule.reply ? await answersIn(LONG_LOOP_MS) : 0;
  const looping = lately >= LONG_LOOP_ANSWERS || (lately >= LOOP_ANSWERS && (await answersIn(LOOP_MS)) >= LOOP_ANSWERS);
  const complaint = c?.type === "COMPLAINT" && c.confidence >= MIN_CONFIDENCE;
  const eligible = store.aiReplies && !rule.reply && !paper && !(ordering && orderId && answer);
  // A complaint is answered only where the owner's instructions say what to do with one; it stays on their pile all the same.
  let wanted = asks || (!!text && !!c && c.confidence >= MIN_CONFIDENCE && SMART_TYPES.includes(c.type)) || (!!text && complaint && answersComplaints(store.aiBrief));
  // "Erbil" after "which city?": a short answer to our own question is answered although its label is unsure.
  if (eligible && !wanted && text && c && c.confidence < MIN_CONFIDENCE && SMART_TYPES.includes(c.type) && Array.from(text).length <= SHORT_ANSWER) {
    wanted = await weAsked({ storeId: store.id, tenantId: store.tenantId, platform: msg.platform, senderId, now });
  }
  let waiting: string | null = null;
  // "…?" from somebody nobody answered; and every message in words, where the owner's instructions say so (never spam or abuse).
  if (eligible && text && c && !["SPAM", "ABUSE", "COMPLAINT"].includes(c.type)) {
    const all = neverSilent(store.aiBrief);
    if (isNudge(text)) {
      // Also when the label is sure ("?" read as a question): the model is given the words that wait either way.
      waiting = await waitingWords({ storeId: store.id, tenantId: store.tenantId, platform: msg.platform, senderId, messageId: msg.id, now, byHand: (since) => answeredByHand(store, platform, senderId, since) });
      // The owner answered in the app: the "?" is theirs too, whatever its label.
      wanted = waiting !== null && (wanted || all || !!waiting);
      // Outside Iraq thanks for an order that waits for its yes have their own answer below.
    } else if (!wanted && all && /\p{L}/u.test(text) && !(c.type === "PRAISE" && outside && collecting?.collect === "confirm")) {
      wanted = true;
      // Thanks get thanks: a model, seeing only them, asks what the buyer wants to order. In a language with no fixed words it writes them.
      if (c.type === "PRAISE" && c.confidence >= MIN_CONFIDENCE && !looping && !c.tongue) {
        const thanks = pickOne(DEFAULT_SAMPLES.thanks[say]);
        // Thanks are no yes: an order still waiting for one says so, or the buyer takes it for placed.
        answer = collecting?.collect === "confirm" ? `${thanks}\n\n${confirmText(say)}` : thanks;
        smartFlag = null;
        actions = [{ kind: "DM_ANSWER", intent: "none", whatsapp: false }];
      }
    }
  }
  // Only the loop keeps the assistant from this one.
  const held = eligible && wanted && looping;
  const thanked = smartFlag === null;
  if (eligible && wanted && !held && !thanked) {
    const link = !whatsapp && product ? waUrl(store.tenant, waText(product, say)) : null;
    // A one-word message is no guide to the language: the buyer's earlier messages are. A buyer who never wrote before is Sorani by
    // default. Outside Iraq a short message labelled with another language than English is a guide by itself.
    let smartLang = say;
    let smartTongue = c?.tongue;
    let stored = false;
    if (text.length < 12 && !outside) smartLang = replyLang((await buyerLang(store.id, senderId, outside, openerLang(text) ?? "ckb")).lang, outside);
    else if (!unworded && text.length < 12 && (!c || (say === "en" && !c.tongue))) {
      const known = await buyerLang(store.id, senderId, outside);
      smartLang = replyLang(known.lang, outside);
      smartTongue = known.tongue;
      stored = !!c;
    }
    // A voice note reaches here as its transcript ("[audio] <words>" is what is stored): speech recognition can mishear.
    const s = await smartTry({ store, kind: "dm_followup", lang: smartLang, tongue: smartTongue, message: waiting || read, product, waLink: link, senderId, messageId: msg.id, viaVoice, ...(shared ? { shared: shared.stored } : {}) });
    if (s) {
      answer = s.text;
      answerLang = smartLang;
      answerTongue = smartTongue;
      if (stored) keptCode = smartTongue ?? smartLang;
      // "unclear" is the dashboard's pile for messages the assistant could not make sense of: the buyer got a
      // polite request to say it again, and the owner can listen to the voice note on the platform.
      smartFlag = s.unclear ? "unclear" : s.needsOwner ? "needs_you" : null;
      // "Is it the Blue scarf?": the chat is about that product now, or a later "price?" would be answered for an older one.
      if (shared && !product) {
        const named = (await productNames(store.id)).filter((p) => productNamedIn(s.text, [p]));
        if (named.length === 1) namedId = named[0].id;
      }
      if (!actions.some((a) => a.kind === "DM_ANSWER")) actions = [...actions, { kind: "DM_ANSWER", intent: c?.intent ?? "none", whatsapp: false }];
    } else {
      // A reply was wanted and none came: whether the AI is used up, or the writing only failed this once.
      carry.short = !!(await smartShortage(store));
    }
  }
  // Outside Iraq an order waiting for its yes is not met with silence: the request for the yes goes once more, never twice in a
  // row. A chat the owner took over never gets here (gateDm).
  let reasked = false;
  if (outside && !late && collecting?.collect === "confirm" && !answer && !paper && !rule.reply && !rule.flag && !["COMPLAINT", "ABUSE", "SPAM"].includes(c?.type ?? "")) {
    if (!(await yesJustAsked(store.id, senderId))) {
      const known = await buyerLang(store.id, senderId, outside, collecting.sourceLang, telegram);
      reasked = true;
      answerLang = replyLang(known.lang, outside);
      answerTongue = known.tongue;
      answer = confirmText(answerLang);
      if (known.code && (!c || (say === "en" && !c.tongue))) keptCode = known.tongue ?? known.lang;
      if ((whatsapp || telegram) && autoQuickRepliesOn()) waButtons = orderButtons(answerLang);
      if (!actions.some((a) => a.kind === "DM_ANSWER")) actions = [...actions, { kind: "DM_ANSWER", intent: "none", whatsapp: false }];
    }
  }
  // Instagram and Messenger only, and only where the deployment switched them on: the buttons for the questions not yet answered.
  // Outside Iraq the buttons and the nudge follow the language the answer was written in.
  const fixedLang = outside ? answerLang : say;
  const quickReplies =
    !whatsapp && !waButtons && answer && product && c && !answerTongue && !noPrice && !reasked && !complaint && autoQuickRepliesOn()
      ? standardReplies(fixedLang, REPLY_KINDS.filter((k) => k !== c.intent && !(k === "order" && (ordering || collecting))))
      : undefined;
  const specs = buildDmJobs({ actions, recipientId: senderId, photos: product?.photos ?? [], answerText: answer, quickReplies, waButtons: answer && !rule.reply ? waButtons : undefined });
  if (reasked) for (const s of specs) if (s.kind === "DM_ANSWER") s.payload.yesAsked = true;
  if (summed && !rule.reply) markSummary(specs);
  let flag = smartFlag !== undefined ? smartFlag : decision.flag ?? (ans && !answer ? "needs_you" : null);
  if (!c && text && (flag === "unclear" || flag === "no_product") && (await unlabelledReason(store)) === "ai_limit") {
    flag = "ai_limit";
    carry.short = true;
  }
  // A rule that answered settles the message (unless it also asked for the owner); a rule that flagged puts it on the owner's pile.
  if (rule.reply) flag = rule.flag || owed ? "needs_you" : null;
  else if (rule.flag) flag = "needs_you";
  // A complaint waits for the owner, with or without a product in the chat.
  else if (complaint) flag = "complaint";
  else if (paper) flag = "needs_you";
  // The buyer is asking about something sold out (the whole product, or a size or colour they name): the owner sees it, whatever the model said.
  else if (c && SMART_TYPES.includes(c.type) && flag !== "unclear" && product && (noPrice || fullySoldOut(product) || soldOutLabelIn(text, product.variants))) flag = "needs_you";
  if (owed && !flag) flag = "needs_you";
  // Read as often as it will be and still no label: the owner takes it, not "unclear" (the buyer's words were never read).
  if (unread && flag === "unclear") flag = "needs_you";
  // Nothing is said to them only because of the loop: the owner is told, and a complaint keeps its own name.
  if (held && !answer && flag !== "complaint") flag = "needs_you";
  // A picture that was not read because the AI is used up waits for that reason.
  if (!text && !shared && !product && store.aiReplies && turn?.media.some((m) => m.stored.kind === "image")) carry.short = !!(await smartShortage(store));
  // No product card is not why this one waits when the AI, which answers without a card, is used up.
  if (carry.short && flag === "no_product") flag = "ai_limit";
  const ids = await createJobs(msg, answerLang, specs, product?.id ?? null, answerTongue);
  // Answered a question but no order yet: one nudge in 20 h, cancelled if the buyer writes or orders first.
  if (!rule.reply && !paper && !reasked && !noPrice && answer && product && !fullySoldOut(product) && c?.type === "QUESTION" && !(await db.order.count({ where: { storeId: store.id, buyerKey: senderId, status: { in: ["NEW", "CONFIRMED"] } } }))) {
    await db.outboxJob.create({
      data: { storeId: store.id, messageId: msg.id, kind: "DM_FOLLOWUP", payload: { recipientId: senderId, message: { text: followupText(product.name, fixedLang) } }, recipientId: senderId, nextAttemptAt: new Date(now.getTime() + FOLLOWUP_MS) },
    }).catch((e: { code?: string }) => { if (e.code !== "P2002") throw e; });
  }
  await finish(msg.id, specs.length ? "AUTO_REPLIED" : "FLAGGED", flag, {
    commentType: c?.type ?? null, intent: c?.intent ?? null, language: unworded ? unworded.code : (keptCode ?? c?.tongue ?? c?.language ?? null), confidence: c?.confidence ?? null, boundProductId: product?.id ?? namedId,
  });
  return ids;
}

const COLLECT_SELECT = {
  id: true, productId: true, customerName: true, phone: true, city: true, address: true, productName: true,
  variantLabel: true, amountMinor: true, currency: true, collect: true,
} as const;
/** `sourceLang`: the stored language code of the comment the order came from. */
type CollectRow = CollectOrder & { id: string; productId: string | null; sourceLang?: string | null };

/** The sold-out answer, with another product of the shop that is in stock when there is one. */
async function withAlternative(storeId: string, notId: string, answer: string, lang: Lang): Promise<string> {
  const alt = await alternativeProduct(storeId, notId);
  return alt ? `${answer}\n\n${alternativeLine(alt, lang)}` : answer;
}

const inStockOf = (p: CardProduct | null) => (p?.variants ?? []).filter((v) => v.inStock);

/** Every variant of the product is out of stock (a product with no variants is not "sold out"). */
export const fullySoldOut = (p: CardProduct | null): boolean => !!p && p.variants.length > 0 && !inStockOf(p).length;

/** A product saved with no price at all, which is not "sold out". Outside Iraq it gets no price card and no order of 0. */
const unpriced = (outside: boolean, p: CardProduct | null): boolean => outside && !!p && p.variants.length === 0;

const TOKEN = /[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu;
const tokensOf = (s: string): string[] => s.normalize("NFKC").toLowerCase().match(TOKEN) ?? [];

/**
 * The buyer's text names a variant (a size, a colour) that is out of stock right now. A label of one word
 * must be a word of the text ("M" is not found inside "I'm"); a label of several words must appear in order.
 * A guess is harmless: it only puts the chat on the owner's pile.
 */
export function soldOutLabelIn(text: string, variants: CardProduct["variants"]): string | null {
  const words = tokensOf(text);
  if (!words.length) return null;
  const padded = ` ${words.join(" ")} `;
  const live = new Set(variants.filter((v) => v.inStock).map((v) => tokensOf(v.label).join(" ")));
  for (const v of variants) {
    if (v.inStock || !v.label.trim()) continue;
    const label = tokensOf(v.label).join(" ");
    if (label && !live.has(label) && padded.includes(` ${label} `)) return v.label.trim();
  }
  return null;
}

/** The sizes of a product that are sold out right now. */
const soldOutSizes = (p: CardProduct | null): string[] => (p?.variants ?? []).filter((v) => !v.inStock && v.label).map((v) => v.label);

/** Outside Iraq: the job that carries the order's summary says so (handSinceSummary reads it). */
function markSummary(specs: JobSpec[]): void {
  for (const s of specs) if (s.kind === "DM_ANSWER") s.payload.summary = true;
}

/** The newest answer in this chat was already the one repeated request for the order's yes. */
async function yesJustAsked(storeId: string, senderId: string): Promise<boolean> {
  const last = await db.outboxJob.findFirst({ where: { storeId, recipientId: senderId, kind: "DM_ANSWER" }, orderBy: { createdAt: "desc" }, select: { payload: true } });
  return !!(last?.payload as JobPayload | undefined)?.yesAsked;
}

/**
 * What the bot last sent this buyer (outside Iraq). `stale`: something else came after the order's summary, so a "yes" would
 * answer that. The repeated request for the yes is no such thing. `cancelAsked`: the newest message said how to cancel.
 */
async function lastSent(storeId: string, senderId: string): Promise<{ stale: boolean; cancelAsked: boolean }> {
  const jobs = await db.outboxJob.findMany({ where: { storeId, recipientId: senderId, kind: { in: ["DM_ANSWER", "PRIVATE_REPLY"] } }, orderBy: { createdAt: "desc" }, take: 5, select: { payload: true } });
  const payloads = jobs.map((j) => (j.payload ?? {}) as JobPayload);
  const shown = payloads.find((p) => !p.yesAsked);
  return { stale: shown?.summary === false, cancelAsked: !!payloads[0]?.cancelAsked };
}

/** The owner wrote in this chat by hand (the pause says when) and no summary was shown since. */
async function handSinceSummary(store: Store, platform: ShopPlatform, senderId: string): Promise<boolean> {
  const hand = await db.threadPause.findFirst({ where: { tenantId: store.tenantId, platform, threadKey: senderId }, select: { createdAt: true } });
  if (!hand) return false;
  const since = await db.outboxJob.findMany({ where: { storeId: store.id, recipientId: senderId, kind: "DM_ANSWER", createdAt: { gt: hand.createdAt } }, select: { payload: true } });
  return !since.some((j) => (j.payload as JobPayload | undefined)?.summary !== false);
}

/**
 * Outside Iraq: collecting moved to another order, or one was cancelled. The buyer's other unfinished orders stay NEW for the
 * owner to see but leave the chat ("left"), so a later "ok" cannot record them. Not null: that would let a comment's order be
 * taken up again.
 */
async function leaveOthers(storeId: string, buyerKey: string, keepId: string): Promise<void> {
  await db.order.updateMany({ where: { storeId, buyerKey, status: "NEW", collect: { in: ["ask", "confirm"] }, id: { not: keepId } }, data: { collect: "left" } });
}

const RESTING_CANCEL_NOTE = "The buyer wrote to cancel this order while you were answering the chat by hand.";

/**
 * Outside Iraq, while the bot rests in this chat: a message that cancels the order being collected. Nothing is sent and the order
 * is not changed beyond a note; the owner decides. Null when the message is no cancel.
 */
async function cancelWhileResting(msg: Msg, senderId: string, payload: string | null, now: Date): Promise<{ productId: string | null } | null> {
  const store = msg.store;
  const order = await collectingOrder(store.id, senderId, now);
  if (!order) return null;
  if (parseOrderTap(payload)?.action !== "cancel") {
    const text = typedText(msg.content ?? "").trim();
    if (!text || isYes(text, true)) return null;
    if (!sureCancelOf(text)) {
      const inStock = inStockOf(await loadProduct(order.productId));
      const missing: Field[] = order.collect === "ask" ? missingFields(order, msg.authorHandle, inStock, true) : [];
      const d = await extractDetails(text, inStock, aiFor(store), true, shopAsked(order.collect, missing));
      if (d.stance !== "cancel") return null;
    }
  }
  const row = await db.order.findUnique({ where: { id: order.id }, select: { note: true } });
  if (!row?.note?.includes(RESTING_CANCEL_NOTE)) await db.order.update({ where: { id: order.id }, data: { note: [row?.note, RESTING_CANCEL_NOTE].filter(Boolean).join("\n") } });
  return { productId: order.productId };
}

/** This buyer's order whose details the bot is still collecting, from the last day. */
function collectingOrder(storeId: string, buyerKey: string, now: Date): Promise<CollectRow | null> {
  return db.order.findFirst({
    where: { storeId, buyerKey, status: "NEW", collect: { in: ["ask", "confirm"] }, updatedAt: { gt: new Date(now.getTime() - DAY) } },
    orderBy: { updatedAt: "desc" },
    select: COLLECT_SELECT,
  });
}

/**
 * An order opened from this buyer's comment that we answered with a private reply in the last
 * day: its details are collected in the chat. The comment author id differs from the chat id,
 * so the order moves to the chat's buyer key.
 */
async function commentOrder(storeId: string, senderId: string, now: Date): Promise<CollectRow | null> {
  const priv = await db.outboxJob.findFirst({
    where: { storeId, kind: "PRIVATE_REPLY", status: "SENT", recipientId: senderId, updatedAt: { gt: new Date(now.getTime() - DAY) } },
    orderBy: { updatedAt: "desc" },
    select: { messageId: true },
  });
  if (!priv) return null;
  const o = await db.order.findFirst({ where: { storeId, sourceMessageId: priv.messageId, status: "NEW", collect: null }, select: COLLECT_SELECT });
  if (!o) return null;
  await db.order.update({ where: { id: o.id }, data: { buyerKey: senderId } });
  const source = await db.conversationMessage.findUnique({ where: { id: priv.messageId }, select: { language: true } });
  return { ...o, sourceLang: source?.language ?? null };
}

/**
 * The buyer's Telegram app language (language_code, kept on the contact by the webhook), for a chat of a shop outside Iraq that has no
 * language yet: es, pt, ar or ckb. Any other reads English, and that is not stored, so a command never pins a chat to English.
 */
async function telegramAppLang(storeId: string, chatId: string): Promise<Lang | null> {
  try {
    const row = await db.telegramContact.findUnique({ where: { storeId_chatId: { storeId, chatId } }, select: { lang: true } });
    const base = (row?.lang ?? "").toLowerCase().split(/[-_]/)[0];
    if (base === "ku" || base === "ckb") return "ckb";
    return base === "es" || base === "pt" || base === "ar" ? base : null;
  } catch {
    return null;
  }
}

/** `code` is the language that is known (stored, or given), null when `lang` is only the fallback. */
type Known = { lang: Lang; tongue?: string; code: string | null };

/**
 * The language this buyer last wrote in, else `unknown`, else (outside Iraq, in a `telegramChat`) their app's: the language of the fixed
 * phrases and, outside Iraq, their own code when there are none for it. A stored code is free text and is never used as a table key as it is.
 */
async function buyerLang(storeId: string, authorId: string, outside: boolean, unknown?: string | null, telegramChat = false): Promise<Known> {
  const m = await db.conversationMessage.findFirst({ where: { storeId, authorId, language: { not: null } }, orderBy: { createdAt: "desc" }, select: { language: true } });
  const fallback: Lang = outside ? "en" : "ckb";
  const code = m?.language ?? unknown ?? (outside && telegramChat ? await telegramAppLang(storeId, authorId) : null);
  return { lang: phraseLang(code, fallback), tongue: outside ? tongueOf(code) : undefined, code };
}

/** The owner answered this buyer in the Messenger or Instagram app, of which no copy reaches us. Elsewhere such an answer is a row or a pause. */
async function answeredByHand(store: Store, platform: ShopPlatform, authorId: string, since: Date): Promise<boolean | "token" | null> {
  if (platform !== "META_FACEBOOK" && platform !== "META_INSTAGRAM") return false;
  const acc = await accountFor(store, platform);
  return acc ? wroteInApp({ storeId: store.id, authorId, createdAt: since }, acc) : "token";
}

/** Saves what the buyer gave and returns the next message: a question, the summary, or the thank-you. */
async function collectStep(store: Store, order: CollectRow, d: Details, text: string, lang: Lang, handle: string | null, inStock: ReturnType<typeof inStockOf>, abroad?: { yes: boolean; gone: string[] }): Promise<{ reply: string; confirm: boolean; soldOut?: boolean }> {
  const outside = noticeRequired(store.tenant.region);
  // Quick messages are handled at the same time, each after its own AI call: the row is locked and read again, so each one
  // adds to what the others saved instead of writing its old copy over it.
  // Database work only between the lock and the commit: no AI call and no send (timeouts: src/lib/db.ts).
  const save = async (tx: Prisma.TransactionClient) => {
    const fresh: CollectOrder & { note?: string | null } = (await tx.order.findUnique({ where: { id: order.id }, select: { ...COLLECT_SELECT, note: true } })) ?? order;
    const { order: next, reply, step, soldOut } = nextStep(fresh, d, text, { handle, inStock, store, lang, outside, ...abroad });
    const fee = feeFor(store, next.city);
    const note = outside ? quotedFeeNote(fresh.note, fee, store.deliveryCurrency, next.currency) : null;
    await tx.order.update({
      where: { id: order.id },
      data: {
        customerName: next.customerName, phone: next.phone, city: next.city, address: next.address,
        variantLabel: next.variantLabel, amountMinor: next.amountMinor, currency: next.currency,
        // Outside Iraq a fee saved in another money than the price is left off: the order holds one currency (orders/auto.ts),
        // and the fee the buyer was told goes into the note, which is written only when that changes it.
        deliveryFeeMinor: outside && store.deliveryCurrency !== next.currency ? null : fee, collect: next.collect,
        ...(outside && note !== (fresh.note || null) ? { note } : {}),
      },
    });
    return { reply, confirm: step === "confirm", soldOut };
  };
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${order.id} FOR UPDATE`;
      return save(tx);
    });
  } catch (e) {
    // The locked step failed (no free connection, timed out): saved without the lock. Left to the sweep, a tapped Confirm
    // would be lost, because the tap's payload is not stored. A database that is down fails here too, and the sweep retries.
    console.error("[shop] order step without the row lock:", e instanceof Error ? e.message : "unknown error");
    return save(db);
  }
}
