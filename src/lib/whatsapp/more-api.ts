// The WhatsApp Cloud API calls behind the Batch 2 tools (OC-3-WA): media upload, number health, business profile, message QR codes, blocking and
// analytics. Each is one Graph call that returns a plain result (never throws); Meta's refusals come back as a short error string. Which calls a
// number allows is Meta's decision (a number that stays on the WhatsApp Business app, "coexistence", cannot use the profile calls): the tools say so.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp (messages, business-phone-numbers, qr-codes, block-users, analytics).

import { graph, WA_GRAPH } from "@/lib/whatsapp/cloud";

export type Plain<T> = ({ ok: true } & T) | { ok: false; error: string };

// ---- media upload (G-63) -----------------------------------------------------------------------------------------------------

/** Upload bytes to WhatsApp and get a media id (valid 30 days) to send by id. POST /{phone-number-id}/media, multipart. */
export async function uploadWaMedia(phoneNumberId: string, token: string, file: { bytes: Uint8Array; mime: string; name: string }): Promise<Plain<{ id: string }>> {
  try {
    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("type", file.mime);
    form.set("file", new Blob([file.bytes as BlobPart], { type: file.mime }), file.name);
    const res = await fetch(`https://graph.facebook.com/${WA_GRAPH}/${phoneNumberId}/media`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(45_000) });
    const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { code?: number; message?: string } };
    if (!res.ok || !body.id) return { ok: false, error: `${res.status} ${body.error?.code ?? ""} ${body.error?.message ?? "no media id"}`.replace(/\s+/g, " ").trim().slice(0, 300) };
    return { ok: true, id: body.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "upload failed" };
  }
}

// ---- number health (G-69) -----------------------------------------------------------------------------------------------------

export interface PhoneHealth {
  display: string;
  verifiedName: string;
  /** GREEN, YELLOW, RED or UNKNOWN: how buyers rate the number's messages. A drop to RED can end the number's sending. */
  quality: string;
  /** How many buyers the business may start a conversation with in 24 hours (TIER_250 ... TIER_UNLIMITED). */
  tier: string;
  nameStatus: string;
  status: string;
  throughput: string;
  accountMode: string;
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" && v ? v : fallback);

export async function phoneHealth(phoneNumberId: string, token: string): Promise<Plain<{ health: PhoneHealth }>> {
  const r = await graph(`${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,whatsapp_business_manager_messaging_limit,name_status,status,throughput,account_mode`, token);
  if (!r.ok) return { ok: false, error: r.error };
  const b = r.body as Record<string, unknown>;
  const throughput = typeof b.throughput === "object" && b.throughput ? str((b.throughput as Record<string, unknown>).level) : "";
  return {
    ok: true,
    health: {
      display: str(b.display_phone_number),
      verifiedName: str(b.verified_name),
      quality: str(b.quality_rating, "UNKNOWN"),
      tier: str(b.whatsapp_business_manager_messaging_limit, "UNKNOWN"),
      nameStatus: str(b.name_status, "UNKNOWN"),
      status: str(b.status, "UNKNOWN"),
      throughput,
      accountMode: str(b.account_mode),
    },
  };
}

// ---- business profile (G-68) --------------------------------------------------------------------------------------------------

export interface BusinessProfile {
  about: string;
  address: string;
  description: string;
  email: string;
  websites: string[];
  vertical: string;
}

export const PROFILE_VERTICALS = ["ALCOHOL", "APPAREL", "AUTO", "BEAUTY", "EDU", "ENTERTAIN", "EVENT_PLAN", "FINANCE", "GOVT", "GROCERY", "HEALTH", "HOTEL", "NONPROFIT", "ONLINE_GAMBLING", "OTC_DRUGS", "OTHER", "PHYSICAL_GAMBLING", "PROF_SERVICES", "RESTAURANT", "RETAIL", "TRAVEL"] as const;

export async function getBusinessProfile(phoneNumberId: string, token: string): Promise<Plain<{ profile: BusinessProfile }>> {
  const r = await graph(`${phoneNumberId}/whatsapp_business_profile?fields=about,address,description,email,websites,vertical`, token);
  if (!r.ok) return { ok: false, error: r.error };
  const row = ((r.body.data as Record<string, unknown>[] | undefined) ?? [])[0] ?? {};
  return {
    ok: true,
    profile: {
      about: str(row.about),
      address: str(row.address),
      description: str(row.description),
      email: str(row.email),
      websites: Array.isArray(row.websites) ? row.websites.filter((w): w is string => typeof w === "string") : [],
      vertical: str(row.vertical),
    },
  };
}

/** The fields of a profile change that WhatsApp's limits allow (about 1-139, address 256, description 512, email 128, up to 2 websites of 256, a vertical from the list). */
export function profileChange(input: Partial<BusinessProfile>): { ok: true; body: Record<string, unknown> } | { ok: false; reason: string } {
  const body: Record<string, unknown> = {};
  const len = (s: string) => [...s].length;
  if (input.about !== undefined) {
    const v = input.about.trim();
    if (len(v) < 1 || len(v) > 139) return { ok: false, reason: "about" };
    body.about = v;
  }
  if (input.address !== undefined) {
    const v = input.address.trim();
    if (len(v) > 256) return { ok: false, reason: "address" };
    body.address = v;
  }
  if (input.description !== undefined) {
    const v = input.description.trim();
    if (len(v) > 512) return { ok: false, reason: "description" };
    body.description = v;
  }
  if (input.email !== undefined) {
    const v = input.email.trim();
    if (v && (len(v) > 128 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))) return { ok: false, reason: "email" };
    body.email = v;
  }
  if (input.websites !== undefined) {
    const list = input.websites.map((w) => w.trim()).filter(Boolean);
    if (list.length > 2 || list.some((w) => len(w) > 256 || !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(w))) return { ok: false, reason: "websites" };
    body.websites = list;
  }
  if (input.vertical !== undefined) {
    const v = input.vertical.trim().toUpperCase();
    if (v && !(PROFILE_VERTICALS as readonly string[]).includes(v)) return { ok: false, reason: "vertical" };
    body.vertical = v;
  }
  return Object.keys(body).length ? { ok: true, body } : { ok: false, reason: "nothing" };
}

export async function updateBusinessProfile(phoneNumberId: string, token: string, body: Record<string, unknown>): Promise<Plain<object>> {
  const r = await graph(`${phoneNumberId}/whatsapp_business_profile`, token, { method: "POST", body: { messaging_product: "whatsapp", ...body } });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

// ---- message QR codes (G-68) --------------------------------------------------------------------------------------------------

export const QR_MESSAGE_MAX = 140;

/** A QR code (and wa.me short link) that opens a chat with the number and a ready-typed message. Up to 140 characters; 2,000 per number. */
export async function createMessageQr(phoneNumberId: string, token: string, message: string, image: "PNG" | "SVG"): Promise<Plain<{ code: string; link: string; imageUrl: string }>> {
  const r = await graph(`${phoneNumberId}/message_qrdls`, token, { method: "POST", body: { prefilled_message: message, generate_qr_image: image } });
  if (!r.ok) return { ok: false, error: r.error };
  const b = r.body as { code?: string; deep_link_url?: string; qr_image_url?: string };
  if (!b.code) return { ok: false, error: "no code in the answer" };
  return { ok: true, code: b.code, link: b.deep_link_url ?? `https://wa.me/message/${b.code}`, imageUrl: b.qr_image_url ?? "" };
}

// ---- block and unblock (G-70) -------------------------------------------------------------------------------------------------

/**
 * Block (or unblock) one buyer. Meta allows a block only for a person who messaged the business in the last 24 hours (error 131047 otherwise);
 * a blocked person cannot write to the business and the business cannot write to them.
 */
export async function setBlocked(phoneNumberId: string, token: string, who: { phone?: string; userId?: string }, block: boolean): Promise<Plain<object>> {
  const entry = who.phone ? { user: who.phone } : { user_id: who.userId ?? "" };
  const r = await graph(`${phoneNumberId}/block_users`, token, { method: block ? "POST" : "DELETE", body: { messaging_product: "whatsapp", block_users: [entry] } });
  if (!r.ok) return { ok: false, error: r.error };
  const result = r.body.block_users as { failed_users?: { errors?: { message?: string; code?: number }[] }[] } | undefined;
  const failed = result?.failed_users?.[0]?.errors?.[0];
  if (failed) return { ok: false, error: `${failed.code ?? ""} ${failed.message ?? "refused"}`.trim().slice(0, 300) };
  return { ok: true };
}

// ---- analytics (G-69) ---------------------------------------------------------------------------------------------------------

export interface MessagingPoint {
  start: number;
  end: number;
  sent: number;
  delivered: number;
}
export interface PricingPoint {
  start: number;
  end: number;
  country: string;
  pricingType: string;
  pricingCategory: string;
  volume: number;
  cost: number;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Messages sent and delivered per day (all message types) between two unix times. Only the last year is kept by WhatsApp. */
export async function messagingAnalytics(wabaId: string, token: string, startSec: number, endSec: number): Promise<Plain<{ points: MessagingPoint[] }>> {
  const r = await graph(`${wabaId}?fields=${encodeURIComponent(`analytics.start(${startSec}).end(${endSec}).granularity(DAY)`)}`, token);
  if (!r.ok) return { ok: false, error: r.error };
  const raw = ((r.body.analytics as { data_points?: Record<string, unknown>[] } | undefined)?.data_points ?? []) as Record<string, unknown>[];
  return { ok: true, points: raw.map((p) => ({ start: num(p.start), end: num(p.end), sent: num(p.sent), delivered: num(p.delivered) })) };
}

/** What WhatsApp billed: volume and cost per day, category and country. The numbers are approximate and can differ from the invoice. */
export async function pricingAnalytics(wabaId: string, token: string, startSec: number, endSec: number): Promise<Plain<{ points: PricingPoint[] }>> {
  const spec = `pricing_analytics.start(${startSec}).end(${endSec}).granularity(DAILY).dimensions(["PRICING_CATEGORY","PRICING_TYPE","COUNTRY"])`;
  const r = await graph(`${wabaId}?fields=${encodeURIComponent(spec)}`, token);
  if (!r.ok) return { ok: false, error: r.error };
  const data = ((r.body.pricing_analytics as { data?: { data_points?: Record<string, unknown>[] }[] } | undefined)?.data ?? [])[0]?.data_points ?? [];
  return {
    ok: true,
    points: data.map((p) => ({
      start: num(p.start),
      end: num(p.end),
      country: str(p.country),
      pricingType: str(p.pricing_type),
      pricingCategory: str(p.pricing_category),
      volume: num(p.volume),
      cost: num(p.cost),
    })),
  };
}
