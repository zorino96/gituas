// WhatsApp Cloud API for the shop. It runs on its own Meta app, "Gituas Chat",
// so that app's review never touches the main Gituas app's Facebook/Instagram access.
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api

import { classifyMetaError, type MetaFailure } from "@/lib/shop/meta-errors";
import type { MetaMessage, SendResult } from "@/lib/shop/meta-client";
import { replyButtonsBody, type WaButtonInput } from "@/lib/whatsapp/buttons";
import { iceBreakersBody, readIceBreakers, type IceBreakers } from "@/lib/whatsapp/ice-breakers";
import { paymentMissing } from "@/lib/whatsapp/billing";
import { recipientField } from "@/lib/whatsapp/ids";
import { shopLocationBody, type ShopPin } from "@/lib/whatsapp/shop-location";
import { shapeOfTemplate, type WaTemplateComponent } from "@/lib/whatsapp/template-rules";

/** The Gituas Chat app (public, like any Facebook app id). */
export const WA_APP_ID = "1602806601306973";
/**
 * Facebook Login for Business configuration "WhatsApp Signup + Marketing" (public): WhatsApp
 * Embedded Signup for the Cloud API and the Marketing Messages API, never-expiring business token.
 */
export const WA_CONFIG_ID = "1447396260650355";
export const WA_GRAPH = "v25.0";
const BASE = `https://graph.facebook.com/${WA_GRAPH}`;
/**
 * Webhook handshake string. Not a secret: it only lets Meta confirm the URL;
 * every event is still checked against the app secret's signature.
 */
// Set WHATSAPP_VERIFY_TOKEN here and in the Meta app's webhook settings; the old constant stays as the fallback until then.
export const WA_VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || "gituas-whatsapp-webhook";

type Body = Record<string, unknown> & { error?: { code?: number; message?: string } };
export type GraphResult = { ok: true; body: Body } | { ok: false; failure: MetaFailure; error: string };

export async function graph(path: string, token: string, init: { method?: "GET" | "POST" | "DELETE"; body?: unknown } = {}): Promise<GraphResult> {
  try {
    const res = await fetch(`${BASE}/${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as Body;
    if (!res.ok || body.error) {
      return { ok: false, failure: classifyMetaError(res.status, body), error: `${res.status} ${body.error?.code ?? ""} ${body.error?.message ?? ""}`.replace(/\s+/g, " ").trim().slice(0, 300) };
    }
    return { ok: true, body };
  } catch (e) {
    return { ok: false, failure: "other", error: e instanceof Error ? e.message : "request failed" };
  }
}

/** The Messenger-shaped shop message as a WhatsApp message body, or null when WhatsApp has no equivalent. */
export function toWaBody(m: MetaMessage): Record<string, unknown> | null {
  // Up to 3 reply buttons under the text (WhatsApp only; free-form, so inside the 24-hour window like any text). No usable button: plain text.
  if ("text" in m) return (m.wa_buttons?.length ? replyButtonsBody(m.text, m.wa_buttons) : null) ?? { type: "text", text: { body: m.text, preview_url: true } };
  if (m.attachment.type === "image") return { type: "image", image: { link: m.attachment.payload.url } };
  return null;
}

/**
 * Send one message from the shop's number to a buyer. `to` is their phone digits (wa_id), or their business-scoped
 * user id (BSUID) when WhatsApp gave us no number: that one goes out in the `recipient` field.
 */
export async function sendWa(phoneNumberId: string, token: string, to: string, body: Record<string, unknown>): Promise<SendResult> {
  const r = await graph(`${phoneNumberId}/messages`, token, { method: "POST", body: { messaging_product: "whatsapp", recipient_type: "individual", ...recipientField(to), ...body } });
  if (!r.ok) return r;
  const b = r.body as { messages?: { id?: string }[]; contacts?: { wa_id?: string; user_id?: string }[] };
  return { ok: true, id: b.messages?.[0]?.id ?? null, recipientId: b.contacts?.[0]?.wa_id ?? b.contacts?.[0]?.user_id ?? to };
}

/**
 * Ask the buyer to share their phone number (WhatsApp's own "share contact info" prompt). Free-form, so only inside the
 * 24-hour window. The answer arrives as a `contacts` message with origin `contact_request` (a COD order needs the number).
 */
export function requestContactInfo(phoneNumberId: string, token: string, to: string, text: string): Promise<SendResult> {
  return sendWa(phoneNumberId, token, to, {
    type: "interactive",
    interactive: { type: "request_contact_info", body: { text: text.slice(0, 1024) }, action: { name: "request_contact_info" } },
  });
}

/** A message with up to 3 tap-to-answer reply buttons. Inside the 24-hour window only; with no usable button it goes out as plain text. */
export function sendReplyButtons(phoneNumberId: string, token: string, to: string, text: string, buttons: readonly WaButtonInput[]): Promise<SendResult> {
  return sendWa(phoneNumberId, token, to, replyButtonsBody(text, buttons) ?? { type: "text", text: { body: text, preview_url: true } });
}

export function sendWaMessage(phoneNumberId: string, token: string, to: string, m: MetaMessage): Promise<SendResult> {
  const body = toWaBody(m);
  if (!body) return Promise.resolve({ ok: false, failure: "other", error: "message type not supported on WhatsApp" });
  return sendWa(phoneNumberId, token, to, body);
}

/** The shop pin as a map location (free-form, inside the 24-hour window only). See shop-location.ts. */
export function sendWaLocation(phoneNumberId: string, token: string, to: string, pin: ShopPin): Promise<SendResult> {
  return sendWa(phoneNumberId, token, to, shopLocationBody(pin));
}

export function sendWaTemplate(phoneNumberId: string, token: string, to: string, name: string, language: string): Promise<SendResult> {
  return sendWa(phoneNumberId, token, to, { type: "template", template: { name, language: { code: language } } });
}

/** A template message built by buildTemplate (template-rules.ts): the body values are already checked and in place. */
export function sendWaTemplateObject(phoneNumberId: string, token: string, to: string, template: Record<string, unknown>): Promise<SendResult> {
  return sendWa(phoneNumberId, token, to, { type: "template", template });
}

// ---- Embedded Signup -------------------------------------------------------

/** Trade the Embedded Signup code for the business's token (server side; needs the app secret). */
export async function exchangeCode(code: string): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const secret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!secret) return { ok: false, error: "WHATSAPP_APP_SECRET is not set" };
  try {
    const res = await fetch(`${BASE}/oauth/access_token?${new URLSearchParams({ client_id: WA_APP_ID, client_secret: secret, code })}`, { signal: AbortSignal.timeout(15_000) });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: { message?: string } };
    if (!res.ok || !body.access_token) return { ok: false, error: body.error?.message ?? `status ${res.status}` };
    return { ok: true, token: body.access_token };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "request failed" };
  }
}

export async function phoneInfo(phoneNumberId: string, token: string): Promise<{ display: string; name: string } | null> {
  const r = await graph(`${phoneNumberId}?fields=display_phone_number,verified_name`, token);
  if (!r.ok) return null;
  const b = r.body as { display_phone_number?: string; verified_name?: string };
  return { display: b.display_phone_number ?? "", name: b.verified_name ?? "" };
}

/**
 * Whether the business account has a payment method attached (G-32): GET /{waba-id}?fields=primary_funding_id. `missing` is null when
 * the answer does not say. Verify live: the field name is from Meta's WhatsApp Business Account node; the public pages did not show it.
 */
export async function paymentFunding(wabaId: string, token: string): Promise<{ ok: true; missing: boolean | null } | { ok: false; error: string }> {
  const r = await graph(`${wabaId}?fields=primary_funding_id`, token);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, missing: paymentMissing(r.body) };
}

/** The one phone number on a WhatsApp Business Account. Business-app (coexistence) sign-ups can report only the account id. */
export async function wabaPhoneId(wabaId: string, token: string): Promise<string | null> {
  const r = await graph(`${wabaId}/phone_numbers?fields=id&limit=5`, token);
  if (!r.ok) return null;
  const ids = ((r.body as { data?: { id?: string }[] }).data ?? []).map((x) => String(x.id ?? "")).filter((x) => /^\d+$/.test(x));
  return ids.length === 1 ? ids[0] : null;
}

/**
 * A number that stays on the WhatsApp Business app (coexistence) must ask Meta to sync its contacts and its chat history within
 * 24 hours of onboarding, or the business has to be offboarded and sign up again. Contacts first, then history (Meta's order).
 */
export async function syncBusinessApp(phoneNumberId: string, token: string): Promise<{ contacts: GraphResult; history: GraphResult }> {
  const contacts = await graph(`${phoneNumberId}/smb_app_data`, token, { method: "POST", body: { messaging_product: "whatsapp", sync_type: "smb_app_state_sync" } });
  const history = await graph(`${phoneNumberId}/smb_app_data`, token, { method: "POST", body: { messaging_product: "whatsapp", sync_type: "history" } });
  return { contacts, history };
}

/** Put the number on the Cloud API with a two-step PIN. Not for numbers that stay on the WhatsApp Business app. */
export function registerNumber(phoneNumberId: string, token: string, pin: string): Promise<GraphResult> {
  return graph(`${phoneNumberId}/register`, token, { method: "POST", body: { messaging_product: "whatsapp", pin } });
}

/** Deliver this WhatsApp account's webhooks to the Gituas Chat app. */
export function subscribeApp(wabaId: string, token: string): Promise<GraphResult> {
  return graph(`${wabaId}/subscribed_apps`, token, { method: "POST" });
}

// ---- Ice breakers and slash commands (G-28) --------------------------------

/** The ice breakers and commands on the number (GET ?fields=conversational_automation). Meta refusals come back as an error string. */
export async function getConversationalAutomation(phoneNumberId: string, token: string): Promise<{ ok: true; value: IceBreakers } | { ok: false; error: string }> {
  const r = await graph(`${phoneNumberId}?fields=conversational_automation`, token);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, value: readIceBreakers(r.body.conversational_automation) };
}

/** Replace the ice breakers and commands on the number. An empty list clears that part. */
export async function setConversationalAutomation(phoneNumberId: string, token: string, value: IceBreakers): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await graph(`${phoneNumberId}/conversational_automation`, token, { method: "POST", body: iceBreakersBody(value) });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

// ---- Message templates -----------------------------------------------------

export interface WaTemplate {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  body: string;
  /** What the template needs to be sent (G-25): its variables in order, and whether this app can fill and send it. */
  vars: string[];
  named: boolean;
  sendable: boolean;
  /** Set when not sendable: header_media | header_variable | button_value | component | variables. */
  why?: string;
  /** The components as Meta keeps them (header, body, footer, buttons with their examples): the edit form (G-26) is filled from these. */
  components?: WaTemplateComponent[];
}

export async function listTemplates(wabaId: string, token: string): Promise<{ ok: true; templates: WaTemplate[]; more?: boolean } | { ok: false; error: string }> {
  const r = await graph(`${wabaId}/message_templates?fields=id,name,language,category,status,parameter_format,components&limit=100`, token);
  if (!r.ok) return { ok: false, error: r.error };
  const data = (r.body.data ?? []) as { id: string; name: string; language: string; category: string; status: string; parameter_format?: string; components?: WaTemplateComponent[] }[];
  return {
    ok: true,
    // Only the first page is read: say when the account has more.
    ...((r.body.paging as { next?: string } | undefined)?.next ? { more: true } : {}),
    templates: data.map((t) => {
      const shape = shapeOfTemplate(t.components, t.parameter_format);
      return {
        id: t.id,
        name: t.name,
        language: t.language,
        category: t.category,
        status: t.status,
        body: shape.bodyText,
        vars: shape.vars,
        named: shape.named,
        sendable: shape.sendable,
        ...(shape.why ? { why: shape.why } : {}),
        components: t.components ?? [],
      };
    }),
  };
}

export const TEMPLATE_CATEGORIES = ["MARKETING", "UTILITY"] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
/** Template languages offered in the form. WhatsApp has no Kurdish code; Sorani templates go under Arabic. */
export const TEMPLATE_LANGUAGES = ["ar", "en_US", "en", "tr", "fa"] as const;

/** Lowercase letters, digits and underscores, as WhatsApp requires. */
export function templateName(raw: string): string | null {
  const n = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return /^[a-z0-9_]{1,512}$/.test(n) ? n : null;
}

export type TemplateWrite = { ok: true; id: string; status: string } | { ok: false; error: string; rate?: boolean };

export async function createTemplate(
  wabaId: string,
  token: string,
  t: { name: string; language: string; category: TemplateCategory; body?: string; components?: Record<string, unknown>[]; parameterFormat?: "POSITIONAL" | "NAMED" },
): Promise<TemplateWrite> {
  // A body-only template goes as it always did; a rich one (G-26) brings its own components and says how its variables are written.
  const components = t.components ?? [{ type: "BODY", text: t.body ?? "" }];
  const r = await graph(`${wabaId}/message_templates`, token, {
    method: "POST",
    body: { name: t.name, language: t.language, category: t.category, ...(t.parameterFormat === "NAMED" ? { parameter_format: "NAMED" } : {}), components },
  });
  if (!r.ok) return { ok: false, error: r.error, rate: r.failure === "rate" };
  const b = r.body as { id?: string; status?: string };
  return { ok: true, id: b.id ?? "", status: b.status ?? "PENDING" };
}

/** Replace all the components of an existing template (Meta: only APPROVED, REJECTED or PAUSED ones; the category of an approved one cannot change). */
export async function editTemplate(templateId: string, token: string, components: Record<string, unknown>[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await graph(templateId, token, { method: "POST", body: { components } });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** Delete one template (by id, in one language) or, with no id, every language of that name. An approved name cannot be re-used for 30 days. */
export async function deleteTemplate(wabaId: string, token: string, name: string, hsmId?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const q = new URLSearchParams({ name, ...(hsmId ? { hsm_id: hsmId } : {}) });
  const r = await graph(`${wabaId}/message_templates?${q}`, token, { method: "DELETE" });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/**
 * The sample file for a picture, video or file header: Meta's Resumable Upload API gives a handle that goes into the template's
 * `example.header_handle`. Step 1 opens an upload session on the app, step 2 sends the bytes. Verify live with a real token.
 * Docs: https://developers.facebook.com/docs/graph-api/guides/upload
 */
export async function uploadTemplateSample(token: string, file: { bytes: ArrayBuffer | Uint8Array; mime: string; name: string }): Promise<{ ok: true; handle: string } | { ok: false; error: string }> {
  try {
    const size = file.bytes.byteLength;
    const open = await graph(`${WA_APP_ID}/uploads?${new URLSearchParams({ file_length: String(size), file_type: file.mime, file_name: file.name })}`, token, { method: "POST" });
    if (!open.ok) return { ok: false, error: open.error };
    const sessionId = String((open.body as { id?: string }).id ?? "");
    if (!sessionId) return { ok: false, error: "no upload session" };
    const res = await fetch(`${BASE}/${sessionId}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, file_offset: "0", "Content-Type": file.mime },
      body: file.bytes as BodyInit,
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await res.json().catch(() => ({}))) as { h?: string; error?: { message?: string } };
    if (!res.ok || !body.h) return { ok: false, error: `${res.status} ${body.error?.message ?? "no handle"}`.slice(0, 300) };
    return { ok: true, handle: body.h };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "upload failed" };
  }
}
