// Send an approved message template, with values for its variables, from the shop's number to one WhatsApp buyer (G-25).
// The WhatsApp screen, the chat assistant and (later) MCP all call this one core, so the rules are the same everywhere:
//  - the number must be connected;
//  - the buyer must have written to the shop first (opt-in) and a buyer whose newest message is STOP is never written to;
//  - the template must exist on the shop's WhatsApp account, be APPROVED and be one this app can fill (body variables only);
//  - the number of values must match the template, and every value is cleaned the way WhatsApp requires.
// A template may be sent inside or outside the 24-hour window (that is what templates are for); nothing here widens the opt-in or STOP rules.

import { db } from "@/lib/db";
import { accountFor } from "@/lib/shop/meta-client";
import { pauseThread } from "@/lib/shop/pause";
import { listTemplates, sendWaTemplate, sendWaTemplateObject, type WaTemplate } from "@/lib/whatsapp/cloud";
import { buildTemplate, type WaTemplateShape } from "@/lib/whatsapp/template-rules";
import { askedToStopShop } from "@/lib/whatsapp/stop";

export type WaTemplateReason =
  | "not_connected"
  | "not_opted_in"
  | "opted_out"
  | "list_failed"
  | "not_found"
  | "not_approved"
  | "unsupported"
  | "count"
  | "param"
  | "too_long"
  | "failed";

export interface WaTemplateRequest {
  tenantId: string;
  /** The buyer's wa_id (phone digits) or BSUID, as the WhatsApp conversation stores it (authorId). */
  to: string;
  name: string;
  language: string;
  /** Values for the body variables, in order (see `vars` of the listed template). Empty or missing for a template without variables. */
  params?: readonly unknown[];
  /** An automatic notice (G-27) sent by the system, not a person: the bot is NOT paused in the chat and no "USER" audit line is written. Every other check stays. */
  automatic?: boolean;
}

export type WaTemplateSend =
  | { ok: true; id: string | null; rendered: string }
  | { ok: false; reason: WaTemplateReason; expected?: number; why?: string; error?: string };

export async function connected(tenantId: string) {
  const store = await db.store.findFirst({
    where: { tenantId, waPhoneNumberId: { not: null } },
    select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true },
  });
  if (!store?.waPhoneNumberId || !store.waBusinessId) return null;
  const acc = await accountFor(store, "WHATSAPP");
  return acc ? { storeId: store.id, wabaId: store.waBusinessId, acc } : null;
}

/** The shop's templates with their status, variables and whether they can be sent from here. Used by the chat and MCP list. */
export async function listWaTemplatesFor(tenantId: string): Promise<{ ok: true; templates: WaTemplate[]; more?: boolean } | { ok: false; reason: "not_connected" | "list_failed"; error?: string }> {
  const c = await connected(tenantId);
  if (!c) return { ok: false, reason: "not_connected" };
  const r = await listTemplates(c.wabaId, c.acc.token);
  return r.ok ? { ok: true, templates: r.templates, ...(r.more ? { more: true } : {}) } : { ok: false, reason: "list_failed", error: r.error };
}

function shapeOf(t: WaTemplate): WaTemplateShape {
  return { bodyText: t.body, vars: t.vars, named: t.named, sendable: t.sendable, ...(t.why ? { why: t.why as WaTemplateShape["why"] } : {}) };
}

export async function sendWaTemplateMessage(req: WaTemplateRequest): Promise<WaTemplateSend> {
  const c = await connected(req.tenantId);
  if (!c) return { ok: false, reason: "not_connected" };

  // WhatsApp Business Messaging Policy: only people who chose to hear from the shop (they wrote to it first), and not while their latest message asks to stop.
  const latest = await db.conversationMessage.findFirst({
    where: { storeId: c.storeId, platform: "WHATSAPP", direction: "INBOUND", authorId: req.to },
    orderBy: { createdAt: "desc" },
    select: { content: true, intent: true },
  });
  if (!latest) return { ok: false, reason: "not_opted_in" };
  if (await askedToStopShop(req.tenantId, latest.content ?? "", latest.intent)) return { ok: false, reason: "opted_out" };

  const values = req.params ?? [];
  const listed = await listTemplates(c.wabaId, c.acc.token);
  let sent;
  let rendered = "";
  if (!listed.ok) {
    // A plain template (no values) is still sent as it always was; one with values cannot be checked, so it is not guessed.
    if (values.length > 0) return { ok: false, reason: "list_failed", error: listed.error };
    sent = await sendWaTemplate(c.acc.accountId, c.acc.token, req.to, req.name, req.language);
  } else {
    const tpl = listed.templates.find((x) => x.name === req.name && x.language === req.language);
    if (!tpl) return { ok: false, reason: "not_found" };
    if (tpl.status !== "APPROVED") return { ok: false, reason: "not_approved" };
    const built = buildTemplate(req.name, req.language, shapeOf(tpl), values);
    if (!built.ok) return { ok: false, reason: built.reason, expected: built.expected, why: built.why };
    rendered = built.rendered;
    sent = await sendWaTemplateObject(c.acc.accountId, c.acc.token, req.to, built.template);
  }
  if (!sent.ok) return { ok: false, reason: "failed", error: sent.error };

  await db.conversationMessage.create({
    data: { storeId: c.storeId, platform: "WHATSAPP", channelType: "DM", direction: "OUTBOUND", status: "SENT", content: `[template] ${req.name}`, externalMessageId: sent.id, externalThreadId: req.to, authorId: req.to },
  });
  if (req.automatic) return { ok: true, id: sent.id, rendered };
  // The merchant has started this conversation: the bot stays out of it, as after a manual reply.
  await pauseThread(req.tenantId, "WHATSAPP", req.to);
  await db.auditLog.create({
    data: { tenantId: req.tenantId, actor: "USER", action: "app.whatsapp_template_send", reasoning: `Sent the WhatsApp template ${req.name}.`, metadata: { name: req.name, language: req.language, variables: values.length } },
  });
  return { ok: true, id: sent.id, rendered };
}

/** Check a template and its values WITHOUT sending: what the chat card previews. Same refusals as the send. */
export async function previewWaTemplate(req: Omit<WaTemplateRequest, "to">): Promise<{ ok: true; rendered: string } | Extract<WaTemplateSend, { ok: false }>> {
  const c = await connected(req.tenantId);
  if (!c) return { ok: false, reason: "not_connected" };
  const listed = await listTemplates(c.wabaId, c.acc.token);
  if (!listed.ok) return { ok: false, reason: "list_failed", error: listed.error };
  const tpl = listed.templates.find((x) => x.name === req.name && x.language === req.language);
  if (!tpl) return { ok: false, reason: "not_found" };
  if (tpl.status !== "APPROVED") return { ok: false, reason: "not_approved" };
  const built = buildTemplate(req.name, req.language, shapeOf(tpl), req.params ?? []);
  return built.ok ? { ok: true, rendered: built.rendered } : { ok: false, reason: built.reason, expected: built.expected, why: built.why };
}
