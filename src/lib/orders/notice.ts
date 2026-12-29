// Automatic WhatsApp order notices (G-27): when an order reaches CONFIRMED, SENT or DELIVERED, send the shop's own UTILITY template for that
// status to the buyer, once. Everything that sends goes through sendWaTemplateMessage (src/lib/whatsapp/template-send.ts), so the rules are
// the ones every template follows: the number must be connected, the buyer must have written to the shop first (opt-in), a buyer whose
// newest message is STOP is never written to, the template must be APPROVED and its values must match. Nothing here widens them.
//
//  - Off by default: a shop that never saved settings (Store.orderNotices null) sends nothing, as before.
//  - Once: the OrderNotice row (orderId, status) is claimed BEFORE sending; a second change to the same status finds the row and does nothing.
//  - Utility only: a template whose category is not UTILITY is never used here (a marketing template is never sent automatically).
//  - A failure is recorded on the row (FAILED / SKIPPED + a short reason) and in the audit log; it never blocks or undoes the status change.

import { db } from "@/lib/db";
import { noteFault } from "@/lib/ops/fault-words";
import { listWaTemplatesFor, connected, sendWaTemplateMessage, type WaTemplateReason } from "@/lib/whatsapp/template-send";
import { buyerCandidates, cleanSettings, isNoticeStatus, noticeValues, NOTICE_STATUSES, type NoticeSettings, type NoticeStatus } from "./notice-rules";

export type NoticeReason =
  | WaTemplateReason
  | "order_not_found"
  | "no_event"
  | "switched_off"
  | "no_template"
  | "not_utility"
  | "no_buyer"
  | "already_sent"
  | "in_progress"
  | "status_mismatch"
  | "bad_settings";

export type NoticeSend = { ok: true; status: NoticeStatus; id: string | null } | { ok: false; reason: NoticeReason; status?: NoticeStatus; error?: string; expected?: number };

/** What was not sent on purpose (the buyer did not opt in, asked to stop, has no number): quiet, not an error to fix. */
const SKIPPED: ReadonlySet<string> = new Set(["not_opted_in", "opted_out", "no_buyer", "not_utility"]);
/** A claimed notice that never finished (a crash) can be claimed again by hand after this long. */
const STALE_MS = 10 * 60_000;

const isUnique = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

/** The shop's saved notice settings (the WhatsApp store of the workspace) and whether WhatsApp is connected. */
export async function getNoticeSettings(tenantId: string): Promise<{ connected: boolean; storeId: string | null; settings: NoticeSettings }> {
  const store = await db.store.findFirst({ where: { tenantId, waPhoneNumberId: { not: null } }, select: { id: true, orderNotices: true } });
  if (!store) return { connected: false, storeId: null, settings: cleanSettings(null) };
  return { connected: true, storeId: store.id, settings: cleanSettings(store.orderNotices) };
}

export type SaveReason = "not_connected" | "list_failed" | "not_found" | "not_approved" | "not_utility" | "unsupported" | "count";
export type NoticeSave = { ok: true; settings: NoticeSettings } | { ok: false; reason: SaveReason; status?: NoticeStatus; expected?: number; error?: string };

/**
 * Save the settings. Every chosen template is looked up on the shop's own WhatsApp account and must be APPROVED, UTILITY and sendable
 * from here, and must have exactly as many details chosen as it has variables. Turning the switch on with no template is allowed (it just sends nothing).
 */
export async function saveNoticeSettings(tenantId: string, raw: unknown): Promise<NoticeSave> {
  const settings = cleanSettings(raw);
  const c = await connected(tenantId);
  if (!c) return { ok: false, reason: "not_connected" };
  const used = NOTICE_STATUSES.filter((s) => settings.events[s]);
  if (used.length > 0) {
    const listed = await listWaTemplatesFor(tenantId);
    if (!listed.ok) return { ok: false, reason: listed.reason === "not_connected" ? "not_connected" : "list_failed", error: listed.error };
    for (const status of used) {
      const e = settings.events[status]!;
      const tpl = listed.templates.find((x) => x.name === e.name && x.language === e.language);
      if (!tpl) return { ok: false, reason: "not_found", status };
      if (tpl.status !== "APPROVED") return { ok: false, reason: "not_approved", status };
      if (tpl.category !== "UTILITY") return { ok: false, reason: "not_utility", status };
      if (!tpl.sendable) return { ok: false, reason: "unsupported", status };
      if (e.fields.length !== tpl.vars.length) return { ok: false, reason: "count", status, expected: tpl.vars.length };
    }
  }
  await db.store.update({ where: { id: c.storeId }, data: { orderNotices: settings as unknown as object } });
  await db.auditLog.create({
    data: {
      tenantId,
      actor: "USER",
      action: "app.order_notice_settings",
      reasoning: settings.enabled ? "Switched automatic WhatsApp order notices on." : "Saved the WhatsApp order notice settings (switched off).",
      metadata: { enabled: settings.enabled, statuses: used },
    },
  });
  return { ok: true, settings };
}

/**
 * Send the notice for an order's current status. `auto` is the status-change hook (needs the master switch on); `manual` is a person or an AI
 * app asking (works with the switch off, and may retry a skipped or failed one, but never re-sends one that went out unless `force`).
 */
export async function sendOrderNotice(args: { tenantId: string; orderId: string; status?: string; mode: "auto" | "manual"; force?: boolean }): Promise<NoticeSend> {
  const order = await db.order.findFirst({
    where: { id: args.orderId, tenantId: args.tenantId },
    select: { id: true, status: true, phone: true, buyerKey: true, customerName: true, productName: true, variantLabel: true, amountMinor: true, deliveryFeeMinor: true, currency: true, address: true, city: true, tenant: { select: { region: true } } },
  });
  if (!order) return { ok: false, reason: "order_not_found" };
  const status = args.status ?? order.status;
  if (!isNoticeStatus(status)) return { ok: false, reason: "no_event" };
  if (order.status !== status) return { ok: false, reason: "status_mismatch", status };

  const cfg = await getNoticeSettings(args.tenantId);
  if (!cfg.connected) return { ok: false, reason: "not_connected", status };
  if (args.mode === "auto" && !cfg.settings.enabled) return { ok: false, reason: "switched_off", status };
  const event = cfg.settings.events[status];
  if (!event) return { ok: false, reason: "no_template", status };

  // Claim the (order, status) pair before anything is sent: this is what makes it once.
  let rowId: string;
  try {
    rowId = (await db.orderNotice.create({ data: { orderId: order.id, tenantId: args.tenantId, status, result: "SENDING", template: event.name }, select: { id: true } })).id;
  } catch (e) {
    if (!isUnique(e)) throw e;
    if (args.mode === "auto") return { ok: false, reason: "already_sent", status };
    const prev = await db.orderNotice.findUnique({ where: { orderId_status: { orderId: order.id, status } }, select: { id: true, result: true, updatedAt: true } });
    if (!prev) return { ok: false, reason: "in_progress", status };
    if (prev.result === "SENT" && !args.force) return { ok: false, reason: "already_sent", status };
    if (prev.result === "SENDING" && Date.now() - prev.updatedAt.getTime() < STALE_MS) return { ok: false, reason: "in_progress", status };
    // Take the row back only if nobody else did in the meantime.
    const took = await db.orderNotice.updateMany({ where: { id: prev.id, result: prev.result, updatedAt: prev.updatedAt }, data: { result: "SENDING", reason: null, template: event.name } });
    if (took.count !== 1) return { ok: false, reason: "in_progress", status };
    rowId = prev.id;
  }

  const outcome = await attempt(args.tenantId, order, event);
  const result = outcome.ok ? "SENT" : SKIPPED.has(outcome.reason) ? "SKIPPED" : "FAILED";
  const reason = outcome.ok ? null : outcome.reason;
  await db.orderNotice.update({ where: { id: rowId }, data: { result, reason } });
  if (result === "FAILED") noteFault("notice", `whatsapp ${reason}`, args.tenantId);
  await db.auditLog.create({
    data: {
      tenantId: args.tenantId,
      actor: args.mode === "auto" ? "SYSTEM" : "USER",
      action: "app.order_notice",
      reasoning: outcome.ok ? `Sent the ${status} WhatsApp notice for an order.` : `The ${status} WhatsApp notice for an order was not sent (${reason}).`,
      metadata: { orderId: order.id, status, template: event.name, result, ...(reason ? { reason } : {}), mode: args.mode },
    },
  });
  return outcome.ok ? { ok: true, status, id: outcome.id } : { ...outcome, status };
}

async function attempt(
  tenantId: string,
  order: Parameters<typeof noticeValues>[1] & { phone: string | null; buyerKey: string | null; tenant?: { region: string | null } | null },
  event: { name: string; language: string; fields: Parameters<typeof noticeValues>[0] },
): Promise<{ ok: true; id: string | null } | { ok: false; reason: NoticeReason; error?: string; expected?: number }> {
  // A marketing template is never sent automatically, whatever the settings say (Meta may also re-categorise a template later).
  const listed = await listWaTemplatesFor(tenantId);
  if (!listed.ok) return { ok: false, reason: listed.reason, error: listed.error };
  const tpl = listed.templates.find((x) => x.name === event.name && x.language === event.language);
  if (!tpl) return { ok: false, reason: "not_found" };
  if (tpl.category !== "UTILITY") return { ok: false, reason: "not_utility" };

  const candidates = buyerCandidates(order);
  if (candidates.length === 0) return { ok: false, reason: "no_buyer" };
  const params = noticeValues(event.fields, order, event.language, order.tenant?.region === "outside");
  let last: { ok: false; reason: NoticeReason; error?: string; expected?: number } = { ok: false, reason: "not_opted_in" };
  for (const to of candidates) {
    const r = await sendWaTemplateMessage({ tenantId, to, name: event.name, language: event.language, params, automatic: true });
    if (r.ok) return { ok: true, id: r.id };
    last = { ok: false, reason: r.reason, error: r.error, expected: r.expected };
    // Only "this id never wrote to the shop" tries the next id; a STOP or any other refusal ends it.
    if (r.reason !== "not_opted_in") break;
  }
  return last;
}

/**
 * The status-change hook: called after an order's status was saved. It never throws and never waits for the buyer's phone: a failure here
 * must not undo or slow the status change. Only a real change into CONFIRMED, SENT or DELIVERED does anything.
 */
export async function noticeOrderStatusChange(tenantId: string, orderId: string, from: string | null | undefined, to: string): Promise<void> {
  try {
    if (!isNoticeStatus(to) || from === to) return;
    await sendOrderNotice({ tenantId, orderId, status: to, mode: "auto" });
  } catch (e) {
    console.error("[order-notice]", orderId, e instanceof Error ? e.message : e);
  }
  // Telegram has its own switch and fixed words (src/lib/telegram/order-notice.ts); it only acts on an order made in a Telegram chat. Flag off: nothing loads.
  if (process.env.TELEGRAM_ENABLED === "1") {
    try {
      const { noticeTelegramStatusChange } = await import("@/lib/telegram/order-notice");
      await noticeTelegramStatusChange(tenantId, orderId, from, to);
    } catch (e) {
      console.error("[order-notice-tg]", orderId, e instanceof Error ? e.message : "failed");
    }
  }
}

export interface NoticeRow {
  id: string;
  orderId: string;
  /** "#ABC123" */
  ref: string;
  customer: string;
  status: NoticeStatus;
  result: string;
  reason: string | null;
  at: string;
}

/** The newest notices of the workspace for the WhatsApp screen and the AI apps. */
export async function recentNotices(tenantId: string, take = 10): Promise<NoticeRow[]> {
  const rows = await db.orderNotice.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, orderId: true, status: true, result: true, reason: true, createdAt: true, order: { select: { customerName: true } } },
  });
  return rows
    .filter((r) => isNoticeStatus(r.status))
    .map((r) => ({ id: r.id, orderId: r.orderId, ref: `#${r.orderId.slice(-6).toUpperCase()}`, customer: r.order.customerName, status: r.status as NoticeStatus, result: r.result, reason: r.reason, at: r.createdAt.toISOString() }));
}
