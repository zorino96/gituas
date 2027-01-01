// The database side of smart replies: what the assistant is told about the shop, the plan's monthly
// allowance, and the chat so far. The writing and the checking are in ./smart.ts.

import { aiFor, trialAiFor } from "@/lib/ai/for-store";
import { releaseTrialReply, reserveTrialReply } from "@/lib/billing/free-trial";
import { db } from "@/lib/db";
import { cityLabel } from "@/lib/orders/cities";
import { noticeOn, noticeRequired } from "./ai-notice";
import { COPY, cityTerms, cityTimes, deliveryLine, termCities, type CardProduct, type CardStore } from "./compose";
import { cityLangOf, formatMoney, tongueMoney, type Lang } from "./money";
import { playbookEnabled } from "./playbook/flag";
import { playbookPromptLines } from "./playbook/store";
import { countSmart } from "./quota";
import { loadProfile, profileLines } from "./profile";
import { smartGate } from "./smart-gate";
import { countUsedUp } from "./smart-room";
import { smartReply, type SmartFacts, type SmartInput, type SmartKind, type SmartOutput, type SmartProduct } from "./smart";

const DAY = 86_400_000;
const CATALOG_MAX = 10;
/** More rows are read than shown, so that fully sold-out products only fill the places the in-stock ones leave. */
const CATALOG_READ = 20;

/** A product as the assistant is told about it: the name and the prices as the shop shows them, money as `tongue` writes it. */
export function productFacts(p: CardProduct, lang: Lang, tongue?: string): SmartProduct {
  const c = COPY[lang];
  const price = (v: CardProduct["variants"][number]) => (v.inStock ? (tongueMoney(v.amountMinor, v.currency, tongue) ?? formatMoney(v.amountMinor, v.currency, lang)) : c.soldOut);
  const single = p.variants.length === 1 && !p.variants[0].label.trim();
  const named = (inStock: boolean) => p.variants.filter((v) => v.inStock === inStock && v.label.trim()).map((v) => v.label.trim());
  return {
    name: p.name,
    lines: single ? [price(p.variants[0])] : p.variants.map((v) => `${v.label}: ${price(v)}`),
    soldOut: named(false),
    available: named(true),
    allSoldOut: p.variants.length > 0 && p.variants.every((v) => !v.inStock),
  };
}

/** The shop's delivery terms as lines: the general fee and time, then each city that has its own fee or time. */
export function deliveryFacts(s: CardStore, lang: Lang, tongue?: string): string[] {
  const out: string[] = [];
  const general = deliveryLine(s, lang, null, tongue);
  if (general) out.push(general);
  const times = cityTimes(s);
  for (const city of termCities(s)) {
    // A city with its own fee but no own time keeps the old line: the general time is already in the general line.
    const text = city in times ? cityTerms(s, lang, city, tongue) : cityTerms({ ...s, deliveryTime: null }, lang, city, tongue);
    if (text) out.push(`${cityLabel(city, cityLangOf(lang))}: ${text}`);
  }
  return out;
}

export interface SmartStore extends CardStore {
  id: string;
  tenantId: string;
  name: string;
  plan: string;
  planPaidUntil: Date | null;
  aiReplies: boolean;
  aiBrief: string | null;
  defaultDm?: string | null;
  aiNotice?: boolean;
  tenant?: { region?: string | null };
}

export interface SmartContext {
  store: SmartStore;
  kind: SmartKind;
  lang: Lang;
  /** The buyer's own language when there are no fixed phrases for it: the reply is written in it, and `lang` is "en". */
  tongue?: string;
  /** The buyer's comment or message. */
  message: string;
  product: (CardProduct & { id: string }) | null;
  /** The order link a reply may carry. */
  waLink: string | null;
  /** The buyer's id in this chat, to fetch the earlier turns. */
  senderId?: string | null;
  /** This message itself (already stored), left out of the earlier turns. */
  messageId?: string;
  /** The message is a voice note, read by speech recognition. */
  viaVoice?: boolean;
  /** A post or picture the buyer sent (buyer-media.ts). */
  shared?: SmartInput["shared"];
}

async function catalog(storeId: string, exceptId: string | null, lang: Lang, tongue?: string): Promise<SmartProduct[]> {
  const rows = await db.product.findMany({
    where: { storeId, active: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
    orderBy: { updatedAt: "desc" },
    take: CATALOG_READ,
    include: { variants: { orderBy: { position: "asc" } } },
  });
  const facts = rows.map((p) =>
    productFacts({ name: p.name, photos: [], variants: p.variants.map((v) => ({ label: v.label, amountMinor: v.amountMinor, currency: v.currency, inStock: v.inStock })) }, lang, tongue),
  );
  // Products with something in stock first (newest first inside each group; the sort is stable), fully sold-out ones last and tagged.
  return [...facts.filter((f) => !f.allSoldOut), ...facts.filter((f) => f.allSoldOut)].slice(0, CATALOG_MAX);
}

/** The earlier turns of this buyer's chat, oldest first: what they wrote and what the shop sent back. */
async function history(storeId: string, senderId: string, exceptId: string | undefined): Promise<{ from: "buyer" | "shop"; text: string }[]> {
  const since = new Date(Date.now() - 3 * DAY);
  const [inbound, outbound, phone] = await Promise.all([
    db.conversationMessage.findMany({
      // reasoning is only ever set on rows the business app shared (G-30); those come from the third query below, so none is counted twice.
      where: { storeId, authorId: senderId, direction: "INBOUND", channelType: "DM", reasoning: null, createdAt: { gt: since }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { content: true, createdAt: true },
    }),
    db.outboxJob.findMany({
      where: { storeId, recipientId: senderId, status: "SENT", kind: { in: ["PRIVATE_REPLY", "DM_ANSWER"] }, updatedAt: { gt: since } },
      orderBy: { updatedAt: "desc" },
      take: 8,
      select: { payload: true, updatedAt: true },
    }),
    // Chat history the business app shared, and replies typed on the phone (G-30): what the buyer and the owner said before Gituas was there.
    db.conversationMessage.findMany({
      where: { storeId, authorId: senderId, platform: "WHATSAPP", reasoning: { in: ["wa-history", "wa-echo"] }, createdAt: { gt: new Date(Date.now() - 90 * DAY) }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { content: true, createdAt: true, direction: true },
    }),
  ]);
  const turns: { at: number; from: "buyer" | "shop"; text: string }[] = [];
  for (const m of inbound) if (m.content?.trim()) turns.push({ at: m.createdAt.getTime(), from: "buyer", text: m.content.trim() });
  for (const m of phone) if (m.content?.trim()) turns.push({ at: m.createdAt.getTime(), from: m.direction === "INBOUND" ? "buyer" : "shop", text: m.content.trim() });
  for (const j of outbound) {
    const p = (j.payload ?? {}) as { message?: { text?: unknown }; fallbackText?: unknown };
    const text = typeof p.message?.text === "string" ? p.message.text : typeof p.fallbackText === "string" ? p.fallbackText : "";
    if (text.trim()) turns.push({ at: j.updatedAt.getTime(), from: "shop", text: text.trim() });
  }
  return turns.sort((a, b) => a.at - b.at).map(({ from, text }) => ({ from, text }));
}

/**
 * One smart reply for this situation, or null: smart replies are off, the month's allowance is used,
 * the Free trial is over (ML-4: see ./smart-gate.ts), or the model failed the guard. The caller then falls back to the fixed templates.
 */
export async function smartTry(ctx: SmartContext): Promise<SmartOutput | null> {
  const { store } = ctx;
  if (!store.aiReplies) return null;
  // If the gate cannot be read the old rules stand: a fault in the trial must never silence a shop.
  const gate = await smartGate(store).catch(() => ({ kind: "old" as const }));
  if (gate.kind === "blocked") return null;
  // The monthly count belongs to the old rules and stops nobody who has a top-up balance: the allowance or the balance pays for
  // each reply. The trial has its own count.
  if (gate.kind === "old" && (await countUsedUp(store))) return null;
  // The trial's reply is taken before the call, so two at once can never go past the last one; it is given back when nothing is sent.
  const trial = gate.kind === "trial";
  if (trial && !(await reserveTrialReply(store.tenantId))) return null;
  let sent = false;
  try {
    const kit = await db.brandKit.findUnique({ where: { tenantId: store.tenantId }, select: { tagline: true, deliveryNote: true } });
    // What the owner told Gituas about the work, once they have finished the interview (the lines are empty before). A public
    // reply is 140 characters with no numbers and cannot use it, so it neither reads nor pays for it.
    const biz = ctx.kind === "public" ? null : await loadProfile(store.id);
    const facts: SmartFacts = {
      shop: store.name.trim() || "the shop",
      tagline: kit?.tagline?.trim() || null,
      delivery: [...(kit?.deliveryNote?.trim() ? [kit.deliveryNote.trim()] : []), ...deliveryFacts(store, ctx.lang, ctx.tongue)],
      asked: ctx.product ? productFacts(ctx.product, ctx.lang, ctx.tongue) : null,
      catalog: await catalog(store.id, ctx.product?.id ?? null, ctx.lang, ctx.tongue),
      orderLink: ctx.waLink,
      ownerDm: store.defaultDm?.trim() || null,
      profile: profileLines(biz, { lang: ctx.lang, audience: "buyer" }),
    };
    const turns = ctx.kind === "dm_followup" && ctx.senderId ? await history(store.id, ctx.senderId, ctx.messageId) : [];
    // What the shop's past chats showed; a public line has no use for it.
    const playbook = ctx.kind !== "public" && playbookEnabled() ? await playbookPromptLines(store.id) : [];
    // Inside the trial: Haiku, paid from the trial's own fence. Otherwise Opus when the store's plan includes it.
    const ai = trial ? trialAiFor(store) : aiFor(store, { opus: true });
    const out = await smartReply({ kind: ctx.kind, lang: ctx.lang, ...(ctx.tongue ? { tongue: ctx.tongue } : {}), brief: store.aiBrief ?? "", facts, message: ctx.message, history: turns, ...(playbook.length ? { playbook } : {}), viaVoice: ctx.viaVoice, ai, outside: noticeRequired(store.tenant?.region), aiNotice: noticeOn(store), ...(ctx.shared ? { shared: ctx.shared } : {}) });
    if (out) {
      sent = true;
      await countSmart(store.id);
    }
    return out;
  } catch {
    return null;
  } finally {
    if (trial && !sent) await releaseTrialReply(store.tenantId);
  }
}
