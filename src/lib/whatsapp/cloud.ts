// WhatsApp Cloud API for the shop. It runs on its own Meta app, "Gituas Chat",
// so that app's review never touches the main Gituas app's Facebook/Instagram access.
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api

import { classifyMetaError, type MetaFailure } from "@/lib/shop/meta-errors";
import type { MetaMessage, SendResult } from "@/lib/shop/meta-client";
import { replyButtonsBody, type WaButtonInput } from "@/lib/whatsapp/buttons";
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
export const WA_VERIFY_TOKEN = "gituas-whatsapp-webhook";

type Body = Record<string, unknown> & { error?: { code?: number; message?: string } };
type GraphResult = { ok: true; body: Body } | { ok: false; failure: MetaFailure; error: string };

async function graph(path: string, token: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<GraphResult> {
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
}

export async function listTemplates(wabaId: string, token: string): Promise<{ ok: true; templates: WaTemplate[] } | { ok: false; error: string }> {
  const r = await graph(`${wabaId}/message_templates?fields=id,name,language,category,status,parameter_format,components&limit=100`, token);
  if (!r.ok) return { ok: false, error: r.error };
  const data = (r.body.data ?? []) as { id: string; name: string; language: string; category: string; status: string; parameter_format?: string; components?: WaTemplateComponent[] }[];
  return {
    ok: true,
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

export async function createTemplate(
  wabaId: string,
  token: string,
  t: { name: string; language: string; category: TemplateCategory; body: string },
): Promise<{ ok: true; id: string; status: string } | { ok: false; error: string }> {
  const r = await graph(`${wabaId}/message_templates`, token, {
    method: "POST",
    body: { name: t.name, language: t.language, category: t.category, components: [{ type: "BODY", text: t.body }] },
  });
  if (!r.ok) return { ok: false, error: r.error };
  const b = r.body as { id?: string; status?: string };
  return { ok: true, id: b.id ?? "", status: b.status ?? "PENDING" };
}
