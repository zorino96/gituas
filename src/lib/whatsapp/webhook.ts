// WhatsApp Cloud API webhook payloads → the events the shop acts on.
// Payload: { object: "whatsapp_business_account", entry: [{ changes: [{ field, value }] }] }
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components

import { isFullStopMessage } from "@/lib/shop/rules/optout";

export type WaEvent =
  | {
      kind: "message";
      phoneNumberId: string;
      messageId: string;
      /** The buyer's phone digits. Null when WhatsApp hides it (the buyer uses a username): then `userId` is all there is. */
      from: string | null;
      /** The buyer's business-scoped user id (BSUID, like "US.1349..."): stable per business, always sent once Meta rolls it out. */
      userId: string | null;
      /** The buyer's WhatsApp username, when they have one. */
      username: string | null;
      name: string | null;
      /** The text, or a media token like "[image]" plus its caption. */
      text: string;
      /** A voice note's media id, when the message is one (its words are filled in later). */
      audioId: string | null;
      /** The id of the reply button or list row the buyer tapped (or a template button's payload); absent for a typed message. `text` holds its title. */
      payload?: string;
      /** An image, video, document or sticker the buyer sent: its media id is fetched and stored when the message arrives (the id expires). Absent for every other message. */
      media?: WaMediaRef;
      /** The Click-to-WhatsApp ad the buyer tapped to start chatting. Absent unless the message came from an ad. */
      referral?: WaReferral;
    }
  /** The merchant answered from the WhatsApp Business app on their phone (coexistence). `to` is null when WhatsApp shows only the buyer's BSUID (`toUserId`). */
  | { kind: "echo"; phoneNumberId: string; to: string | null; toUserId?: string }
  /**
   * What that phone message said (G-30), so the inbox shows it: a new message, one the merchant deleted (revoke) or one they edited.
   * Sent in addition to the `echo` event of the same message.
   */
  | {
      kind: "echoed";
      phoneNumberId: string;
      to: string | null;
      toUserId: string | null;
      username: string | null;
      messageId: string;
      /** When the merchant sent it (ms), or null when the webhook has no usable time. */
      at: number | null;
      change:
        | { op: "add"; text: string; media?: WaMediaRef }
        | { op: "revoke"; originalId: string }
        | { op: "edit"; originalId: string; text: string };
    }
  /** One chunk of the 180-day chat history the business app shares once, right after onboarding (G-30). */
  | WaHistoryEvent
  /** The business's phone contacts: a batch after the contact sync request, then one per change (G-30). */
  | {
      kind: "contacts";
      phoneNumberId: string;
      items: { action: "add" | "remove"; name: string | null; phone: string | null; userId: string | null; username: string | null }[];
    }
  /** The buyer changed their phone number or their BSUID: their old thread must follow them. */
  | { kind: "identity"; phoneNumberId: string; userId: string; previousUserId: string | null; waId: string | null }
  /**
   * What WhatsApp reports about a message WE sent (G-66): sent, delivered, read or failed, with the error of a failure and, once billed, the pricing
   * category. Never an answer to anything: it only updates the record of that message.
   */
  | {
      kind: "status";
      phoneNumberId: string;
      messageId: string;
      status: "sent" | "delivered" | "read" | "failed";
      /** When WhatsApp says it happened (ms), or null. */
      at: number | null;
      errorCode: number | null;
      errorText: string | null;
      billable: boolean | null;
      pricingCategory: string | null;
    }
  /**
   * A buyer reacted to one of our messages with an emoji (G-67), or took the reaction away (`emoji` null). It is NOT a message from the buyer: it opens no
   * 24-hour window, counts as no opt-in and is never answered.
   */
  | { kind: "reaction"; phoneNumberId: string; messageId: string; emoji: string | null; at: number | null }
  /**
   * A message template changed (G-26): its review status (APPROVED, REJECTED, PAUSED, DISABLED...), its quality rating or its category.
   * These come for the whole WhatsApp Business Account (`wabaId`), not for one phone number.
   */
  | {
      kind: "template";
      wabaId: string;
      field: "status" | "quality" | "category";
      templateId: string | null;
      name: string;
      language: string;
      /** status: the new status (event). quality: the new rating. category: the new category. */
      value: string | null;
      /** quality / category: what it was before. */
      previous: string | null;
      /** status: Meta's reason (null for "NONE"). */
      reason: string | null;
    };

/** One message of the shared history. `fromBusiness` is decided from who sent it; a message whose sender cannot be told is left out. */
export interface WaHistoryMessage {
  id: string;
  at: number | null;
  fromBusiness: boolean;
  text: string;
}
export interface WaHistoryThread {
  /** The buyer's phone digits, or null when WhatsApp hides it. */
  phone: string | null;
  userId: string | null;
  username: string | null;
  messages: WaHistoryMessage[];
}
export interface WaHistoryEvent {
  kind: "history";
  phoneNumberId: string;
  /** 0, 1 or 2 (Meta sends the most recent days first). */
  phase: number | null;
  chunk: number | null;
  /** 100 = the whole sync is done. */
  progress: number | null;
  /** The business said no to sharing its history (error 2593109). */
  declined: boolean;
  threads: WaHistoryThread[];
  /** Messages left out: media placeholders (the file arrives separately and only for two weeks) and ones whose sender is unclear. */
  skipped: number;
}

const TEMPLATE_FIELDS: Record<string, "status" | "quality" | "category"> = {
  message_template_status_update: "status",
  message_template_quality_update: "quality",
  template_category_update: "category",
};

/** One template change from a webhook `value`, or null when it names no template. */
export function templateEventOf(wabaId: string, field: "status" | "quality" | "category", v: Obj): WaEvent | null {
  const name = str(v.message_template_name);
  const language = str(v.message_template_language);
  if (!name || !language) return null;
  const idRaw = v.message_template_id;
  const templateId = typeof idRaw === "number" ? String(idRaw) : str(idRaw);
  const rejection = obj(v.rejection_info);
  const reasonRaw = str(v.reason) ?? str(rejection.reason);
  const reason = reasonRaw && reasonRaw !== "NONE" ? reasonRaw : null;
  if (field === "status") return { kind: "template", wabaId, field, templateId, name, language, value: str(v.event), previous: null, reason };
  if (field === "quality") return { kind: "template", wabaId, field, templateId, name, language, value: str(v.new_quality_score), previous: str(v.previous_quality_score), reason: null };
  return { kind: "template", wabaId, field, templateId, name, language, value: str(v.new_category), previous: str(v.previous_category), reason: null };
}

/** The buyer media Gituas keeps: a copy is stored because WhatsApp's media ids expire (30 days, and the download link in minutes). */
export const WA_KEPT_MEDIA = ["image", "video", "document", "sticker"] as const;
export type WaKeptMedia = (typeof WA_KEPT_MEDIA)[number];
export interface WaMediaRef {
  type: WaKeptMedia;
  id: string;
  /** The type the webhook announced (the download lookup says it again). */
  mime: string | null;
  /** A document's file name. */
  filename: string | null;
}

/**
 * The ad a buyer tapped (Click-to-WhatsApp). Meta sends it on the message itself. The ad's image and video links are left out:
 * they expire and only show the ad again. `ctwaClid` is the click id Meta uses to match a later sale back to the ad.
 */
export interface WaReferral {
  sourceId: string | null;
  sourceType: string | null;
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaType: string | null;
  ctwaClid: string | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

const MEDIA = ["image", "video", "audio", "document", "sticker", "location", "contacts"] as const;
/** "[image]", "[audio] caption" … a message that is media, with its caption if any. */
const MEDIA_RE = new RegExp(`^\\[(${MEDIA.join("|")})\\](?: (.*))?$`, "s");

export function mediaToken(text: string): { type: (typeof MEDIA)[number]; caption: string } | null {
  const m = MEDIA_RE.exec(text);
  return m ? { type: m[1] as (typeof MEDIA)[number], caption: m[2] ?? "" } : null;
}

/** The words a buyer actually typed: the text, a button's title, or a media caption. */
export function typedText(text: string): string {
  const m = mediaToken(text);
  return m ? m.caption : text;
}

/** The id behind a tapped button: an interactive reply's id, or the payload of a template quick-reply button. */
export function tapPayload(m: Obj): string | null {
  const type = str(m.type);
  if (type === "button") return str(obj(m.button).payload);
  if (type === "interactive") {
    const i = obj(m.interactive);
    return str(obj(i.button_reply).id) ?? str(obj(i.list_reply).id);
  }
  return null;
}

function messageText(m: Obj): string | null {
  const type = str(m.type);
  if (type === "text") return str(obj(m.text).body) ?? "";
  if (type === "button") return str(obj(m.button).text) ?? "";
  if (type === "interactive") {
    const i = obj(m.interactive);
    return str(obj(i.button_reply).title) ?? str(obj(i.list_reply).title) ?? "";
  }
  if (type === "contacts") {
    // The answer to our "share your number" prompt carries the number: keep it in the text so the order flow can read it.
    const shared = arr(m.contacts).flatMap((c) => arr(obj(c).phones)).map((p) => str(obj(p).wa_id) ?? str(obj(p).phone)?.replace(/\D/g, "") ?? null);
    const origin = str(obj(arr(m.contacts)[0]).origin);
    const phone = origin === "contact_request" ? shared.find(Boolean) : null;
    return phone ? `[contacts] +${phone}` : "[contacts]";
  }
  if (type === "location") {
    // The pin the buyer shared (G-67): its coordinates, then the place's name and address when WhatsApp gave them. The words are the buyer's address.
    const loc = obj(m.location);
    const lat = typeof loc.latitude === "number" ? loc.latitude : Number(loc.latitude);
    const lng = typeof loc.longitude === "number" ? loc.longitude : Number(loc.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return "[location]";
    const words = [str(loc.name), str(loc.address)].filter(Boolean).join(", ");
    return `[location] ${lat.toFixed(6)},${lng.toFixed(6)}${words ? ` ${words}` : ""}`.slice(0, 500);
  }
  if (type && (MEDIA as readonly string[]).includes(type)) {
    const caption = str(obj(m[type]).caption);
    return caption ? `[${type}] ${caption}` : `[${type}]`;
  }
  // reactions, system notices, unsupported types: nothing to answer
  return null;
}

function mediaRefOf(m: Obj): WaMediaRef | null {
  const type = (WA_KEPT_MEDIA as readonly string[]).find((t) => t === m.type) as WaKeptMedia | undefined;
  if (!type) return null;
  const body = obj(m[type]);
  const id = str(body.id);
  return id ? { type, id, mime: str(body.mime_type), filename: str(body.filename) } : null;
}

/** The ad referral of an inbound message, or null when the message did not come from an ad. */
export function referralOf(m: Obj): WaReferral | null {
  const r = obj(m.referral);
  const sourceId = str(r.source_id);
  const headline = str(r.headline);
  const body = str(r.body);
  // A referral with neither an ad id nor any words about the ad tells the shop nothing.
  if (!sourceId && !headline && !body) return null;
  return {
    sourceId,
    sourceType: str(r.source_type),
    sourceUrl: str(r.source_url),
    headline,
    body,
    mediaType: str(r.media_type),
    ctwaClid: str(r.ctwa_clid),
  };
}

const digits = (v: unknown): string => (typeof v === "string" ? v.replace(/\D/g, "") : "");

/** A webhook timestamp (unix seconds, as text or number) in ms, or null. */
export function waTimeMs(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 1_000_000_000 && n < 100_000_000_000 ? Math.round(n * 1000) : null;
}

/** The history one `history` webhook carries. Business messages are those with a `to`, or sent from the business's own number. */
export function historyEventOf(phoneNumberId: string, v: Obj): WaHistoryEvent | null {
  const display = digits(obj(v.metadata).display_phone_number);
  const out: WaHistoryEvent = { kind: "history", phoneNumberId, phase: null, chunk: null, progress: null, declined: false, threads: [], skipped: 0 };
  const parts = arr(v.history);
  if (!parts.length) return null;
  for (const part of parts) {
    const p = obj(part);
    if (arr(p.errors).some((e) => Number(obj(e).code) === 2593109)) out.declined = true;
    const meta = obj(p.metadata);
    if (typeof meta.phase === "number") out.phase = meta.phase;
    if (typeof meta.chunk_order === "number") out.chunk = meta.chunk_order;
    if (typeof meta.progress === "number") out.progress = meta.progress;
    for (const th of arr(p.threads)) {
      const t = obj(th);
      const ctx = obj(t.context);
      const idRaw = str(t.id);
      const phone = digits(ctx.wa_id) || (idRaw && /^\d+$/.test(idRaw) ? idRaw : "") || null;
      const userId = str(ctx.user_id);
      const messages: WaHistoryMessage[] = [];
      for (const raw of arr(t.messages)) {
        const m = obj(raw);
        const id = str(m.id);
        const text = messageText(m);
        if (!id || !text?.trim()) {
          out.skipped++;
          continue;
        }
        const fromDigits = digits(m.from);
        let fromBusiness: boolean | null = null;
        if (str(m.from_user_id)) fromBusiness = false;
        else if (str(m.to) || str(m.to_user_id)) fromBusiness = true;
        else if (display && fromDigits === display) fromBusiness = true;
        else if (phone && fromDigits === phone) fromBusiness = false;
        // Who wrote it is unclear: a message put on the wrong side would look like the buyer wrote first (an opt-in), so it is not kept.
        if (fromBusiness === null) {
          out.skipped++;
          continue;
        }
        messages.push({ id, at: waTimeMs(m.timestamp), fromBusiness, text });
      }
      if (messages.length && (phone || userId)) out.threads.push({ phone, userId, username: str(ctx.username), messages });
    }
  }
  return out;
}

/** What one phone-sent message did: said something new, deleted an earlier one, or edited one. Null when there is nothing to show. */
function echoChange(e: Obj): Extract<WaEvent, { kind: "echoed" }>["change"] | null {
  const type = str(e.type);
  if (type === "revoke") {
    const originalId = str(obj(e.revoke).original_message_id);
    return originalId ? { op: "revoke", originalId } : null;
  }
  if (type === "edit") {
    const ed = obj(e.edit);
    const originalId = str(ed.original_message_id);
    const text = messageText(obj(ed.message));
    return originalId && text?.trim() ? { op: "edit", originalId, text } : null;
  }
  const text = messageText(e);
  if (!text?.trim()) return null;
  const media = mediaRefOf(e);
  return { op: "add", text, ...(media ? { media } : {}) };
}

export function parseWaPayload(body: unknown): WaEvent[] {
  const b = obj(body);
  if (b.object !== "whatsapp_business_account") return [];
  const out: WaEvent[] = [];
  for (const entry of arr(b.entry)) {
    for (const change of arr(obj(entry).changes)) {
      const c = obj(change);
      const v = obj(c.value);
      const tplField = typeof c.field === "string" ? TEMPLATE_FIELDS[c.field] : undefined;
      if (tplField) {
        const wabaId = str(obj(entry).id);
        const ev = wabaId ? templateEventOf(wabaId, tplField, v) : null;
        if (ev) out.push(ev);
        continue;
      }
      const phoneNumberId = str(obj(v.metadata).phone_number_id);
      if (!phoneNumberId) continue;
      if (c.field === "messages") {
        // A contact is known by its phone (wa_id) and/or its BSUID (user_id); a message names the sender the same way.
        const names = new Map<string, string>();
        const usernames = new Map<string, string>();
        for (const ct of arr(v.contacts)) {
          const c2 = obj(ct);
          const name = str(obj(c2.profile).name);
          const username = str(obj(c2.profile).username);
          for (const id of [str(c2.wa_id), str(c2.user_id)]) {
            if (!id) continue;
            if (name) names.set(id, name);
            if (username) usernames.set(id, username);
          }
        }
        for (const raw of arr(v.statuses)) {
          const st = obj(raw);
          const id = str(st.id);
          const status = str(st.status);
          if (!id || (status !== "sent" && status !== "delivered" && status !== "read" && status !== "failed")) continue;
          const err = obj(arr(st.errors)[0]);
          const pricing = obj(st.pricing);
          const code = typeof err.code === "number" ? err.code : null;
          const errorText = str(err.title) ?? str(err.message) ?? str(obj(err.error_data).details);
          out.push({
            kind: "status",
            phoneNumberId,
            messageId: id,
            status,
            at: waTimeMs(st.timestamp),
            errorCode: code,
            errorText: errorText ? errorText.slice(0, 300) : null,
            billable: typeof pricing.billable === "boolean" ? pricing.billable : null,
            pricingCategory: str(pricing.category),
          });
        }
        for (const raw of arr(v.messages)) {
          const m = obj(raw);
          const messageId = str(m.id);
          const system = obj(m.system);
          if (m.type === "reaction") {
            const rx = obj(m.reaction);
            const target = str(rx.message_id);
            if (target) out.push({ kind: "reaction", phoneNumberId, messageId: target, emoji: str(rx.emoji), at: waTimeMs(m.timestamp) });
            continue;
          }
          if (m.type === "system") {
            const sysType = str(system.type);
            const userId = str(system.user_id);
            if ((sysType === "user_changed_number" || sysType === "user_changed_user_id") && userId) {
              out.push({ kind: "identity", phoneNumberId, userId, previousUserId: str(system.previous_user_id), waId: str(system.wa_id) ?? str(m.from) });
            }
            continue;
          }
          const from = str(m.from);
          const userId = str(m.from_user_id);
          const text = messageText(m);
          // A message with neither a phone nor a BSUID cannot be answered; one with just a BSUID can.
          if (!messageId || (!from && !userId) || text === null) continue;
          const audioId = m.type === "audio" ? str(obj(m.audio).id) : null;
          const tapId = tapPayload(m);
          const media = mediaRefOf(m);
          const referral = referralOf(m);
          const known = (from && names.get(from)) || (userId && names.get(userId)) || null;
          const username = (from && usernames.get(from)) || (userId && usernames.get(userId)) || null;
          out.push({ kind: "message", phoneNumberId, messageId, from, userId, username, name: known, text, audioId, ...(tapId ? { payload: tapId } : {}), ...(media ? { media } : {}), ...(referral ? { referral } : {}) });
        }
      } else if (c.field === "smb_message_echoes") {
        const shown = obj(arr(v.contacts)[0]);
        for (const raw of arr(v.message_echoes)) {
          const e = obj(raw);
          const to = str(e.to) ?? str(shown.wa_id);
          const toUserId = str(e.to_user_id) ?? str(shown.user_id);
          if (!to && !toUserId) continue;
          out.push({ kind: "echo", phoneNumberId, to, ...(toUserId ? { toUserId } : {}) });
          const messageId = str(e.id);
          const change = echoChange(e);
          if (messageId && change) out.push({ kind: "echoed", phoneNumberId, to, toUserId, username: str(obj(shown.profile).username), messageId, at: waTimeMs(e.timestamp), change });
        }
      } else if (c.field === "history") {
        const h = historyEventOf(phoneNumberId, v);
        if (h) out.push(h);
      } else if (c.field === "smb_app_state_sync") {
        const items: Extract<WaEvent, { kind: "contacts" }>["items"] = [];
        for (const raw of arr(v.state_sync)) {
          const s = obj(raw);
          const ct = obj(s.contact);
          const phone = digits(ct.phone_number) || null;
          const userId = str(ct.user_id);
          if (s.type !== "contact" || (!phone && !userId) || (s.action !== "add" && s.action !== "remove")) continue;
          items.push({ action: s.action, name: str(ct.full_name) ?? str(ct.first_name), phone, userId, username: str(ct.username) });
        }
        if (items.length) out.push({ kind: "contacts", phoneNumberId, items });
      }
    }
  }
  return out;
}

/**
 * A buyer asking not to be messaged again (English, Sorani, Arabic; for a shop `outside` Iraq also Spanish and Portuguese, when
 * the whole message says it in full). Where the shop is not known yet, ask askedToStopShop (stop.ts).
 */
export function isStopWord(text: string, outside = false): boolean {
  const typed = typedText(text);
  return /^(stop|unsubscribe|cancel|وەستان|بوەستە|ڕاگرتن|توقف|الغاء|إلغاء)$/i.test(typed.trim().replace(/[.!؟?]+$/, "")) || (outside && isFullStopMessage(typed));
}

const normalize = (s: string): string =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "") // harakat, tatweel
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[أإآ]/g, "ا")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The product a WhatsApp message names. The shop's wa.me link pre-fills
 * "<product> — <price>", so the longest product name found in the text wins.
 */
export function productNamedIn(text: string, products: { id: string; name: string }[]): string | null {
  const t = normalize(text);
  let best: { id: string; len: number } | null = null;
  for (const p of products) {
    const n = normalize(p.name);
    if ([...n].length < 3 || !t.includes(n)) continue;
    if (!best || n.length > best.len) best = { id: p.id, len: n.length };
  }
  return best?.id ?? null;
}
