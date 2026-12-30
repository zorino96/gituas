"use server";

import { auditUserId } from "@/lib/workspace/audit-user";
import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { currentActor } from "@/lib/mcp/actor";
import { claimLaunchPromo } from "@/lib/billing/promo";
import { claimTrial } from "@/lib/billing/free-trial";
import { noteAccountMoved } from "@/lib/oauth/gaps";
import { dict, getLang } from "@/lib/i18n";
import { waMediaCopy, waMediaError } from "@/lib/i18n/wa-media";
import { waTemplateCopy, waTemplateError } from "@/lib/i18n/wa-template";
import { waRichCopy, waRichError } from "@/lib/i18n/wa-template-rich";
import { normalizePhone } from "@/lib/merchant/phone";
import { can } from "@/lib/workspace/roles";
import { accountFor, type StoreAccount } from "@/lib/shop/meta-client";
import { forgetStoredMessages } from "@/lib/shop/forget";
import { pauseThread } from "@/lib/shop/pause";
import { vaultEncrypt } from "@/lib/vault";
import {
  createTemplate,
  exchangeCode,
  phoneInfo,
  registerNumber,
  requestContactInfo,
  sendWa,
  subscribeApp,
  syncBusinessApp,
  wabaPhoneId,
  templateName,
  TEMPLATE_CATEGORIES,
  TEMPLATE_LANGUAGES,
  type TemplateCategory,
} from "@/lib/whatsapp/cloud";
import { cleanWaButtons, MAX_WA_BUTTON_BODY, replyButtonsBody, type WaButtonInput } from "@/lib/whatsapp/buttons";
import { isBsuid } from "@/lib/whatsapp/ids";
import { sendWaMedia } from "@/lib/whatsapp/media-send";
import { sendWaTemplateMessage } from "@/lib/whatsapp/template-send";
import { cleanRichInput } from "@/lib/whatsapp/template-create-rules";
import { createRichTemplate, deleteWaTemplate, editRichTemplate } from "@/lib/whatsapp/template-manage";
import { saveNoticeSettings, sendOrderNotice } from "@/lib/orders/notice";
import { waOrderNoticeCopy, waOrderNoticeError } from "@/lib/i18n/wa-order-notice";
import { sendShopLocation, setShopPin } from "@/lib/whatsapp/shop-location-send";
import { askedToStopShop } from "@/lib/whatsapp/stop";
import { iceBreakersOf, saveIceBreakers } from "@/lib/whatsapp/ice-breaker-core";
import { waIceBreakerCopy, waIceBreakerError } from "@/lib/whatsapp/ice-breaker-copy";
import type { IceBreakers } from "@/lib/whatsapp/ice-breakers";
import { paymentStatusOf } from "@/lib/whatsapp/billing-core";
import { currentWorkspace } from "../data";

export type Result = { ok: true } | { ok: false; error: string };

const PATH = "/app/whatsapp";
const TEXT_MAX = 4096;
const DAY = 86_400_000;

async function audit(tenantId: string, action: string, reasoning: string, metadata: Prisma.InputJsonObject = {}) {
  const userId = await auditUserId();
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata: userId ? { ...metadata, userId } : metadata, ...(userId ? { userId } : {}) } });
}

async function session(need: "configure" | "engage") {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  const e = t.wa.errors;
  if (!ws) return { ok: false as const, error: e.signIn };
  if (ws.kind !== "MERCHANT") return { ok: false as const, error: t.wa.shopOnly };
  if (!can(ws.role, need)) return { ok: false as const, error: e.notAllowed };
  return { ok: true as const, ws, t };
}

/** The shop store that holds (or will hold) the WhatsApp number. */
async function waStore(tenantId: string) {
  return (
    (await db.store.findFirst({ where: { tenantId, waPhoneNumberId: { not: null } }, select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true } })) ??
    (await db.store.findFirst({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true } }))
  );
}

async function connectedAccount(tenantId: string): Promise<{ acc: StoreAccount; storeId: string; wabaId: string } | null> {
  const store = await waStore(tenantId);
  if (!store?.waPhoneNumberId || !store.waBusinessId) return null;
  const acc = await accountFor(store, "WHATSAPP");
  return acc ? { acc, storeId: store.id, wabaId: store.waBusinessId } : null;
}

/** The signed-in Gituas user (or the MCP token's person): who connects, for the one-trial-per-person rule. Null when unknown. */
async function signedInUserId(): Promise<string | null> {
  const actor = currentActor();
  if (actor) return actor.userId;
  return (await auth().catch(() => null))?.user?.id ?? null;
}

/**
 * The person ticked the box that says they own the account or may manage it: kept in the audit log, as the OAuth start route does
 * for the other platforms (src/app/api/oauth/[provider]/start/route.ts).
 */
async function authorityConfirmed(tenantId: string): Promise<void> {
  const userId = await signedInUserId();
  await db.auditLog
    .create({
      data: {
        tenantId,
        actor: "USER",
        action: "integrations.authority_confirmed",
        reasoning: "Confirmed ownership of, or authorization to manage, the META_WHATSAPP account being connected.",
        metadata: { provider: "META_WHATSAPP", ...(userId ? { userId } : {}) },
      },
    })
    .catch(() => undefined);
}

/** Attach a WhatsApp number to the workspace's shop store and keep its token. The newest connection wins. */
async function attachNumber(
  ws: { id: string; name: string },
  n: { phoneNumberId: string; wabaId: string; token: string; info: { display: string; name: string }; pin: string | null },
): Promise<void> {
  // Whoever can manage this number in Meta now owns it for automation; a workspace that loses it is told.
  const held = await db.store.findMany({ where: { waPhoneNumberId: n.phoneNumberId, tenantId: { not: ws.id } }, select: { tenantId: true } });
  await db.store.updateMany({
    where: { waPhoneNumberId: n.phoneNumberId, tenantId: { not: ws.id } },
    data: { waPhoneNumberId: null, waBusinessId: null, waDisplayPhone: null, waPinEncrypted: null },
  });
  for (const from of new Set(held.map((h) => h.tenantId))) await noteAccountMoved(from, ws.id, "META_WHATSAPP", n.phoneNumberId, n.info.display);
  const existing = await waStore(ws.id);
  // A workspace that redeemed a test code keeps having no limits: its new shops are born UNLIMITED, with no launch offer.
  const unlimited = existing ? false : !!(await db.tenant.findUnique({ where: { id: ws.id }, select: { unlimited: true } }).catch(() => null))?.unlimited;
  const store = existing ?? (await db.store.create({ data: { tenantId: ws.id, name: n.info.name || ws.name, ...(unlimited ? { plan: "UNLIMITED" as const } : {}) }, select: { id: true } }));
  // A brand-new shop may get the launch offer (the first three new shops: Pro free for a week).
  if (!existing && !unlimited) await claimLaunchPromo(ws.id, store.id);
  // ML-4: the number goes into the ledger for good, and a new workspace whose accounts nobody claimed before starts its Free trial.
  // Who connects: the Gituas user, and the WhatsApp Business Account (the business behind the number; the embedded signup
  // token is a business token, so no Facebook person id is available here). One person or business, one trial.
  await claimTrial(ws.id, [{ platform: "WA_NUMBER", externalId: n.phoneNumberId }], { userId: await signedInUserId(), personId: n.wabaId ? `waba:${n.wabaId}` : null });
  await db.store.update({
    where: { id: store.id },
    data: { waPhoneNumberId: n.phoneNumberId, waBusinessId: n.wabaId, waDisplayPhone: n.info.display, waPinEncrypted: n.pin ? vaultEncrypt(n.pin) : null },
  });
  await db.oAuthCredential.upsert({
    where: { tenantId_provider_providerAccountId: { tenantId: ws.id, provider: "META_WHATSAPP", providerAccountId: n.phoneNumberId } },
    create: {
      tenantId: ws.id,
      provider: "META_WHATSAPP",
      providerAccountId: n.phoneNumberId,
      providerAccountName: n.info.name || n.info.display,
      scopes: ["whatsapp_business_management", "whatsapp_business_messaging"],
      tokenEncrypted: vaultEncrypt(n.token),
    },
    update: { providerAccountName: n.info.name || n.info.display, tokenEncrypted: vaultEncrypt(n.token), expiresAt: null },
  });
}

/**
 * Connect a number the business already manages in Meta, with its own access token: Meta's
 * test number (App Review) or a number set up by hand in WhatsApp Manager. The number is
 * already registered there, so only the webhooks are routed to us.
 */
export async function connectWhatsAppTokenAction(input: { phoneNumberId: string; wabaId: string; token: string; ack?: boolean }): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  const phoneNumberId = String(input?.phoneNumberId ?? "").trim();
  const wabaId = String(input?.wabaId ?? "").trim();
  const token = String(input?.token ?? "").trim();
  if (!/^\d{5,25}$/.test(phoneNumberId) || !/^\d{5,25}$/.test(wabaId) || token.length < 20 || /\s/.test(token)) return { ok: false, error: e.manualBad };
  if (input.ack === true) await authorityConfirmed(ws.id);
  const info = await phoneInfo(phoneNumberId, token);
  if (!info) return { ok: false, error: e.manualBad };
  if (!(await subscribeApp(wabaId, token)).ok) return { ok: false, error: e.subscribe };
  await attachNumber(ws, { phoneNumberId, wabaId, token, info, pin: null });
  await audit(ws.id, "app.whatsapp_connect", `Connected WhatsApp ${info.display} with an access token.`, { phoneNumberId, wabaId, manual: true });
  revalidatePath(PATH);
  return { ok: true };
}

/**
 * Finish Embedded Signup: trade the code for the business token, put the number
 * on the Cloud API (unless it stays on the WhatsApp Business app), route its
 * webhooks to us, and attach it to the shop.
 */
export async function connectWhatsAppAction(input: { code: string; wabaId: string; phoneNumberId: string; coexist: boolean; ack?: boolean }): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  if (!/^\d+$/.test(input.wabaId) || (input.phoneNumberId !== "" && !/^\d+$/.test(input.phoneNumberId)) || !input.code) return { ok: false, error: e.exchange };
  if (!process.env.WHATSAPP_APP_SECRET) return { ok: false, error: e.secretMissing };
  if (input.ack === true) await authorityConfirmed(ws.id);

  const x = await exchangeCode(input.code);
  if (!x.ok) return { ok: false, error: e.exchange };
  const token = x.token;
  // A WhatsApp Business app sign-up can finish with only the account id; its single number is then read from the account.
  if (!input.phoneNumberId) {
    const found = await wabaPhoneId(input.wabaId, token);
    if (!found) return { ok: false, error: e.exchange };
    input = { ...input, phoneNumberId: found };
  }

  const info = await phoneInfo(input.phoneNumberId, token);
  if (!info) return { ok: false, error: e.exchange };

  const pin = String(randomInt(100_000, 1_000_000));
  if (!input.coexist) {
    const r = await registerNumber(input.phoneNumberId, token, pin);
    if (!r.ok) return { ok: false, error: e.register(r.error) };
  }
  if (!(await subscribeApp(input.wabaId, token)).ok) return { ok: false, error: e.subscribe };

  await attachNumber(ws, { phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, token, info, pin: input.coexist ? null : pin });
  // Coexistence: Meta needs the contacts + history sync request within 24 hours. A failure does not undo the connect; it is audited.
  const sync = input.coexist ? await syncBusinessApp(input.phoneNumberId, token) : null;
  await audit(ws.id, "app.whatsapp_connect", `Connected WhatsApp ${info.display}.`, {
    phoneNumberId: input.phoneNumberId,
    wabaId: input.wabaId,
    coexist: input.coexist,
    ...(sync ? { syncContacts: sync.contacts.ok ? "ok" : sync.contacts.error, syncHistory: sync.history.ok ? "ok" : sync.history.error } : {}),
  });
  revalidatePath(PATH);
  return { ok: true };
}

/** Stop answering on WhatsApp. The number itself stays registered and working. */
export async function disconnectWhatsAppAction(): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws } = s;
  const store = await waStore(ws.id);
  if (store?.waPhoneNumberId) {
    await db.oAuthCredential.deleteMany({ where: { tenantId: ws.id, provider: "META_WHATSAPP", providerAccountId: store.waPhoneNumberId } });
    // The conversations go with the number, as the privacy policy promises.
    await forgetStoredMessages(ws.id, "WHATSAPP", store.waPhoneNumberId);
    // The phone contacts the business app shared go too (G-30). A table not created yet must not block disconnecting.
    await db.waContact.deleteMany({ where: { storeId: store.id } }).catch(() => undefined);
    await db.store.update({ where: { id: store.id }, data: { waPhoneNumberId: null, waBusinessId: null, waDisplayPhone: null, waPinEncrypted: null } });
    await audit(ws.id, "app.whatsapp_disconnect", "Disconnected WhatsApp.", {});
  }
  revalidatePath(PATH);
  return { ok: true };
}

/** A reply typed by the merchant, inside the buyer's 24-hour window. The bot then stays out of the chat. */
export async function sendWhatsAppAction(to: string, text: string): Promise<Result> {
  const s = await session("engage");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  const body = text.trim();
  if (!body) return { ok: false, error: e.emptyText };
  if ([...body].length > TEXT_MAX) return { ok: false, error: e.tooLong(TEXT_MAX) };
  const c = await connectedAccount(ws.id);
  if (!c) return { ok: false, error: e.notConnected };
  const last = await db.conversationMessage.findFirst({
    where: { storeId: c.storeId, platform: "WHATSAPP", direction: "INBOUND", authorId: to },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (!last || Date.now() - last.createdAt.getTime() > DAY) return { ok: false, error: e.outsideWindow };

  const r = await sendWa(c.acc.accountId, c.acc.token, to, { type: "text", text: { body, preview_url: true } });
  if (!r.ok) return { ok: false, error: r.failure === "window" ? e.outsideWindow : e.failed(r.error) };
  await db.conversationMessage.create({
    data: { storeId: c.storeId, platform: "WHATSAPP", channelType: "DM", direction: "OUTBOUND", status: "SENT", content: body, externalMessageId: r.id, externalThreadId: to, authorId: to },
  });
  await pauseThread(ws.id, "WHATSAPP", to);
  await audit(ws.id, "app.whatsapp_send", "Sent a WhatsApp message.", {});
  revalidatePath(PATH);
  return { ok: true };
}

/**
 * A reply with up to 3 tap-to-answer buttons ("Confirm / Change address / Cancel"), inside the buyer's 24-hour window only, and never to
 * a buyer whose newest message is STOP. A tap comes back as a message from the buyer carrying the button's id and title. The bot then stays out of the chat.
 */
export async function sendWhatsAppButtonsAction(to: string, text: string, buttons: WaButtonInput[]): Promise<Result> {
  const s = await session("engage");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  const body = text.trim();
  if (!body) return { ok: false, error: e.emptyText };
  if ([...body].length > MAX_WA_BUTTON_BODY) return { ok: false, error: e.tooLong(MAX_WA_BUTTON_BODY) };
  const clean = cleanWaButtons(buttons);
  const wire = replyButtonsBody(body, buttons);
  if (!clean || !wire) return { ok: false, error: e.noButtons };
  const c = await connectedAccount(ws.id);
  if (!c) return { ok: false, error: e.notConnected };
  const last = await db.conversationMessage.findFirst({
    where: { storeId: c.storeId, platform: "WHATSAPP", direction: "INBOUND", authorId: to },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, content: true, intent: true },
  });
  if (!last || Date.now() - last.createdAt.getTime() > DAY) return { ok: false, error: e.outsideWindow };
  if (await askedToStopShop(ws.id, last.content ?? "", last.intent)) return { ok: false, error: e.optedOut };

  const r = await sendWa(c.acc.accountId, c.acc.token, to, wire);
  if (!r.ok) return { ok: false, error: r.failure === "window" ? e.outsideWindow : e.failed(r.error) };
  await db.conversationMessage.create({
    data: { storeId: c.storeId, platform: "WHATSAPP", channelType: "DM", direction: "OUTBOUND", status: "SENT", content: body, externalMessageId: r.id, externalThreadId: to, authorId: to },
  });
  await pauseThread(ws.id, "WHATSAPP", to);
  await audit(ws.id, "app.whatsapp_send_buttons", "Sent a WhatsApp message with reply buttons.", { buttons: clean.length });
  revalidatePath(PATH);
  return { ok: true };
}

/**
 * Ask a buyer to share their phone number (WhatsApp's own prompt), for a cash-on-delivery order. Free-form, so inside the buyer's
 * 24-hour window only, like any manual reply; the bot stays out of the chat afterwards.
 */
export async function requestContactInfoAction(to: string): Promise<Result> {
  const s = await session("engage");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  const c = await connectedAccount(ws.id);
  if (!c) return { ok: false, error: e.notConnected };
  const last = await db.conversationMessage.findFirst({
    where: { storeId: c.storeId, platform: "WHATSAPP", direction: "INBOUND", authorId: to },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, content: true, intent: true },
  });
  if (!last || Date.now() - last.createdAt.getTime() > DAY) return { ok: false, error: e.outsideWindow };
  if (await askedToStopShop(ws.id, last.content ?? "", last.intent)) return { ok: false, error: e.optedOut };
  const text = t.wa.askPhoneBody;
  const r = await requestContactInfo(c.acc.accountId, c.acc.token, to, text);
  if (!r.ok) return { ok: false, error: r.failure === "window" ? e.outsideWindow : e.failed(r.error) };
  await db.conversationMessage.create({
    data: { storeId: c.storeId, platform: "WHATSAPP", channelType: "DM", direction: "OUTBOUND", status: "SENT", content: text, externalMessageId: r.id, externalThreadId: to, authorId: to },
  });
  await pauseThread(ws.id, "WHATSAPP", to);
  await audit(ws.id, "app.whatsapp_request_contact", "Asked a WhatsApp buyer to share their phone number.", {});
  revalidatePath(PATH);
  return { ok: true };
}

/**
 * Save the shop pin that buyers get as a map location: coordinates or a Google Maps link. An empty location clears it.
 * Pasted text that has no coordinates is refused (a short maps link carries none).
 */
export async function saveShopLocationAction(input: { location: string; place: string }): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  const r = await setShopPin(ws.id, input.location, input.place);
  if (!r.ok) return { ok: false, error: r.reason === "not_connected" ? e.notConnected : e.badShopLocation };
  await audit(ws.id, "app.whatsapp_shop_location", "Saved the shop location for WhatsApp.", {});
  revalidatePath(PATH);
  return { ok: true };
}

/** Send the shop pin to a buyer as a map location: inside the 24-hour window only, never to a buyer whose newest message is STOP. */
export async function sendShopLocationAction(to: string): Promise<Result> {
  const s = await session("engage");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  const r = await sendShopLocation({ tenantId: ws.id, to, logText: t.wa.shopLocationLine });
  if (r.ok) {
    revalidatePath(PATH);
    return { ok: true };
  }
  const error =
    r.reason === "not_connected" ? e.notConnected : r.reason === "no_pin" ? e.noShopLocation : r.reason === "outside_window" ? e.outsideWindow : r.reason === "opted_out" ? e.optedOut : e.failed(r.error ?? "");
  return { ok: false, error };
}

/**
 * A picture or video (our own storage, `url` from the app's upload) with an optional caption, to one buyer. The same rules as a text reply:
 * inside the 24-hour window only, never to a buyer whose newest message is STOP. The file's type and size are read from storage before
 * WhatsApp is asked. The bot then stays out of the chat.
 */
export async function sendWhatsAppMediaAction(to: string, url: string, caption: string): Promise<Result> {
  const s = await session("engage");
  if (!s.ok) return s;
  const { ws, t } = s;
  const copy = waMediaCopy(await getLang());
  const r = await sendWaMedia({ tenantId: ws.id, to, url, caption });
  if (!r.ok) {
    if (r.reason === "failed") return { ok: false, error: r.error ? t.wa.errors.failed(r.error) : copy.failed };
    return { ok: false, error: waMediaError(r.reason, copy, t.wa.errors, { maxMb: r.maxMb }) };
  }
  revalidatePath(PATH);
  return { ok: true };
}

/**
 * Send an approved template: a first message, or one after the 24-hour window. `params` are the values for the template's body variables
 * (G-25), in the order the template lists them. The buyer must have written first and must not have asked to stop: the core checks both.
 */
export async function sendWhatsAppTemplateAction(rawTo: string, name: string, language: string, params: string[] = []): Promise<Result> {
  const s = await session("engage");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  // A buyer WhatsApp shows only by business-scoped user id is addressed by it; anyone else by phone number.
  const bsuid = isBsuid(rawTo.trim()) ? rawTo.trim() : null;
  const n = bsuid ? ({ ok: true, digits: bsuid } as const) : normalizePhone(rawTo, { outside: ws.region === "outside" });
  if (!n.ok) return { ok: false, error: e.badPhone };
  const r = await sendWaTemplateMessage({ tenantId: ws.id, to: n.digits, name, language, params });
  if (!r.ok) return { ok: false, error: waTemplateError(r, waTemplateCopy(await getLang()), e) };
  revalidatePath(PATH);
  return { ok: true };
}

export async function createWhatsAppTemplateAction(input: { name: string; language: string; category: string; body: string }): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const e = t.wa.errors;
  const name = templateName(input.name);
  if (!name) return { ok: false, error: e.badTemplateName };
  const body = input.body.trim();
  if (!body) return { ok: false, error: e.emptyText };
  if ([...body].length > 1024) return { ok: false, error: e.tooLong(1024) };
  if (!(TEMPLATE_LANGUAGES as readonly string[]).includes(input.language) || !(TEMPLATE_CATEGORIES as readonly string[]).includes(input.category)) {
    return { ok: false, error: e.failed("language/category") };
  }
  const c = await connectedAccount(ws.id);
  if (!c) return { ok: false, error: e.notConnected };
  const r = await createTemplate(c.wabaId, c.acc.token, { name, language: input.language, category: input.category as TemplateCategory, body });
  if (!r.ok) return { ok: false, error: e.failed(r.error) };
  await audit(ws.id, "app.whatsapp_template_create", `Submitted the WhatsApp template ${name}.`, { name, language: input.language, category: input.category });
  revalidatePath(PATH);
  return { ok: true };
}

/** A full template (G-26): header, variables with examples, footer, buttons. Sent to Meta for review; nothing goes to any buyer. */
export async function createRichWhatsAppTemplateAction(input: { name: string; language: string; category: string; form: unknown }): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const r = await createRichTemplate({ tenantId: ws.id, name: String(input.name ?? ""), language: String(input.language ?? ""), category: String(input.category ?? ""), input: cleanRichInput(input.form) });
  if (!r.ok) return { ok: false, error: waRichError(r, waRichCopy(await getLang()), t.wa.errors) };
  revalidatePath(PATH);
  return { ok: true };
}

/** Change a template and send it for review again (APPROVED once a day, REJECTED or PAUSED as often as needed). */
export async function editWhatsAppTemplateAction(templateId: string, form: unknown): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const r = await editRichTemplate({ tenantId: ws.id, templateId: String(templateId ?? ""), input: cleanRichInput(form) });
  if (!r.ok) return { ok: false, error: waRichError(r, waRichCopy(await getLang()), t.wa.errors) };
  revalidatePath(PATH);
  return { ok: true };
}

export async function deleteWhatsAppTemplateAction(templateId: string): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const r = await deleteWaTemplate({ tenantId: ws.id, templateId: String(templateId ?? "") });
  if (!r.ok) return { ok: false, error: waRichError(r, waRichCopy(await getLang()), t.wa.errors) };
  revalidatePath(PATH);
  return { ok: true };
}

/** Words for a refusal of the order-notice core, in the person's language (the opt-in, STOP and not-connected lines are the shared WhatsApp ones). */
async function noticeError(r: { reason: string; expected?: number; why?: string; error?: string }, e: ReturnType<typeof dict>["wa"]["errors"]): Promise<string> {
  const lang = await getLang();
  return waOrderNoticeError(r, waOrderNoticeCopy(lang), e, (x) => waTemplateError(x, waTemplateCopy(lang), e));
}

/** Save the automatic order notice settings (G-27): the switch and, per status, a UTILITY template and what fills its variables. */
export async function saveOrderNoticeAction(settings: unknown): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const { ws, t } = s;
  const r = await saveNoticeSettings(ws.id, settings);
  if (!r.ok) return { ok: false, error: await noticeError(r, t.wa.errors) };
  revalidatePath(PATH);
  return { ok: true };
}

/** Send (or try again) the notice for an order's current status, from the WhatsApp screen. Works with the switch off, never re-sends one that went out. */
export async function sendOrderNoticeAction(orderId: string, status?: string): Promise<Result> {
  const s = await session("engage");
  if (!s.ok) return s;
  const { ws, t } = s;
  const r = await sendOrderNotice({ tenantId: ws.id, orderId: String(orderId ?? ""), ...(status ? { status: String(status) } : {}), mode: "manual" });
  if (!r.ok) return { ok: false, error: await noticeError(r, t.wa.errors) };
  revalidatePath(PATH);
  return { ok: true };
}

/** The ice breakers and slash commands WhatsApp holds for this number (G-28). Read when the settings card opens. */
export async function loadIceBreakersAction(): Promise<{ ok: true; value: IceBreakers } | { ok: false; error: string }> {
  const s = await session("configure");
  if (!s.ok) return s;
  const r = await iceBreakersOf(s.ws.id);
  if (!r.ok) return { ok: false, error: waIceBreakerError(r, waIceBreakerCopy(await getLang())) };
  return { ok: true, value: r.value };
}

/** Save the quick questions (up to 4) and the "/" commands (up to 30) on the WhatsApp number (G-28). An empty list clears that part. */
export async function saveIceBreakersAction(input: unknown): Promise<Result> {
  const s = await session("configure");
  if (!s.ok) return s;
  const v = input && typeof input === "object" ? (input as { prompts?: unknown; commands?: unknown }) : {};
  const r = await saveIceBreakers(s.ws.id, v);
  if (!r.ok) return { ok: false, error: waIceBreakerError(r, waIceBreakerCopy(await getLang())) };
  return { ok: true };
}

/** Whether WhatsApp reports no payment method on the business account (G-32). Read when the WhatsApp screen opens. */
export async function loadPaymentStatusAction(): Promise<{ ok: true; missing: boolean | null } | { ok: false; error: string }> {
  const s = await session("configure");
  if (!s.ok) return s;
  const r = await paymentStatusOf(s.ws.id);
  return r.ok ? { ok: true, missing: r.missing } : { ok: false, error: r.reason };
}
