// What WhatsApp tells us about the messages we sent (OC-3-WA, G-66 and G-67): sent, delivered, read, failed (with the reason), whether it was billed, and the
// emoji a buyer reacted with. One row per message in WaMessageStatus; the newest state wins, a failure is never overwritten by a later "sent", and only a
// message the shop really sent (an OUTBOUND row of this store) is recorded. A failed message is also marked FAILED on the chat row, so it no longer counts as sent.
//
// Nothing reads these rows to decide whether something may be sent (the 24-hour window and STOP come from the buyer's own stored messages), and a missing
// table never breaks the webhook or a tool: every function here catches and says "not active" instead.

import { db } from "@/lib/db";
import { classifyMetaError } from "@/lib/shop/meta-errors";
import { noteFault } from "@/lib/ops/fault-words";
import type { WaEvent } from "@/lib/whatsapp/webhook";

type StatusEvent = Extract<WaEvent, { kind: "status" }>;
type ReactionEvent = Extract<WaEvent, { kind: "reaction" }>;

const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };

/** The state that wins when a row already has one: higher rank wins, so "read" is never turned back into "sent". */
export function nextStatus(current: string | null | undefined, incoming: string): string {
  if (!current) return incoming;
  return (RANK[incoming] ?? 0) >= (RANK[current] ?? 0) ? incoming : current;
}

async function ours(storeId: string, messageId: string): Promise<{ store?: { tenantId: string } | null } | null> {
  return db.conversationMessage.findFirst({ where: { storeId, externalMessageId: messageId, direction: "OUTBOUND" }, select: { id: true, store: { select: { tenantId: true } } } });
}

/** WhatsApp's own rules, not faults: the 24-hour window, a number that is not there or said no, and Meta's limits on marketing. */
const ORDINARY_CODES = new Set([131047, 131026, 131049, 131050, 130472]);

/** Keep one status report. Returns false when it was not stored (not our message, or the table is not there yet). Meta redelivers: a repeat is harmless. */
export async function recordStatus(storeId: string, ev: StatusEvent): Promise<boolean> {
  try {
    const row = await ours(storeId, ev.messageId);
    if (!row) return false;
    const found = await db.waMessageStatus.findUnique({ where: { storeId_messageId: { storeId, messageId: ev.messageId } }, select: { status: true } });
    const status = nextStatus(found?.status, ev.status);
    const at = ev.at ? new Date(ev.at) : null;
    const data = {
      status,
      ...(at && status === ev.status ? { statusAt: at } : {}),
      ...(ev.status === "failed" ? { errorCode: ev.errorCode, errorText: ev.errorText } : {}),
      ...(ev.billable !== null ? { billable: ev.billable } : {}),
      ...(ev.pricingCategory ? { pricingCategory: ev.pricingCategory } : {}),
    };
    await db.waMessageStatus.upsert({
      where: { storeId_messageId: { storeId, messageId: ev.messageId } },
      create: { storeId, messageId: ev.messageId, ...data },
      update: data,
    });
    if (ev.status === "failed") {
      await db.conversationMessage.updateMany({ where: { storeId, externalMessageId: ev.messageId, direction: "OUTBOUND" }, data: { status: "FAILED" } });
      // Meta redelivers: the message is told once.
      if (found?.status !== "failed" && !ORDINARY_CODES.has(ev.errorCode ?? 0)) noteFault("whatsapp", `delivery ${classifyMetaError(400, { error: { code: ev.errorCode ?? undefined } })}`, row.store?.tenantId);
    }
    return true;
  } catch {
    return false;
  }
}

/** Keep (or remove, with a null emoji) a buyer's reaction to one of our messages. Not a message: nothing else changes. */
export async function recordReaction(storeId: string, ev: ReactionEvent): Promise<boolean> {
  try {
    if (!(await ours(storeId, ev.messageId))) return false;
    const at = ev.at ? new Date(ev.at) : new Date();
    await db.waMessageStatus.upsert({
      where: { storeId_messageId: { storeId, messageId: ev.messageId } },
      create: { storeId, messageId: ev.messageId, status: "sent", reaction: ev.emoji, reactionAt: ev.emoji ? at : null },
      update: { reaction: ev.emoji, reactionAt: ev.emoji ? at : null },
    });
    return true;
  } catch {
    return false;
  }
}

export interface MessageState {
  messageId: string;
  at: string;
  text: string;
  status: string;
  error?: string;
  billable?: boolean;
  pricingCategory?: string;
  reaction?: string;
}

/**
 * The recent messages the shop sent to one buyer (or, with no buyer, the recent FAILED ones of the whole shop) with what WhatsApp reported. A message with no
 * report yet shows "sent" (what we know: WhatsApp took it). `active` is false when the table is not there yet.
 */
export async function messageStates(storeId: string, o: { to?: string; limit?: number; now?: number } = {}): Promise<{ active: boolean; items: MessageState[] }> {
  const limit = Math.min(Math.max(o.limit ?? 10, 1), 30);
  const since = new Date((o.now ?? Date.now()) - 14 * 86_400_000);
  const rows = await db.conversationMessage.findMany({
    where: { storeId, platform: "WHATSAPP", direction: "OUTBOUND", externalMessageId: { not: null }, createdAt: { gt: since }, ...(o.to ? { authorId: o.to } : {}) },
    orderBy: { createdAt: "desc" },
    take: o.to ? limit : 200,
    select: { externalMessageId: true, content: true, createdAt: true, status: true },
  });
  const ids = rows.map((r) => r.externalMessageId as string);
  let reports: { messageId: string; status: string; errorCode: number | null; errorText: string | null; billable: boolean | null; pricingCategory: string | null; reaction: string | null }[] = [];
  let active = true;
  try {
    reports = await db.waMessageStatus.findMany({ where: { storeId, messageId: { in: ids } } });
  } catch {
    active = false;
  }
  const by = new Map(reports.map((r) => [r.messageId, r]));
  const items = rows.map((r): MessageState => {
    const rep = by.get(r.externalMessageId as string);
    const failed = rep?.status === "failed" || r.status === "FAILED";
    return {
      messageId: r.externalMessageId as string,
      at: r.createdAt.toISOString(),
      text: (r.content ?? "").slice(0, 120),
      status: failed ? "failed" : (rep?.status ?? "sent"),
      ...(failed ? { error: [rep?.errorCode ?? "", rep?.errorText ?? ""].join(" ").trim() || "WhatsApp could not deliver it" } : {}),
      ...(rep?.billable != null ? { billable: rep.billable } : {}),
      ...(rep?.pricingCategory ? { pricingCategory: rep.pricingCategory } : {}),
      ...(rep?.reaction ? { reaction: rep.reaction } : {}),
    };
  });
  return { active, items: o.to ? items.slice(0, limit) : items.filter((i) => i.status === "failed").slice(0, limit) };
}
