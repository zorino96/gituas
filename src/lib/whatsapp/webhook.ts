// WhatsApp Cloud API webhook payloads → the events the shop acts on.
// Payload: { object: "whatsapp_business_account", entry: [{ changes: [{ field, value }] }] }
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components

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
  /** The merchant answered from the WhatsApp Business app on their phone (coexistence). */
  | { kind: "echo"; phoneNumberId: string; to: string }
  /** The buyer changed their phone number or their BSUID: their old thread must follow them. */
  | { kind: "identity"; phoneNumberId: string; userId: string; previousUserId: string | null; waId: string | null }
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
        for (const raw of arr(v.messages)) {
          const m = obj(raw);
          const messageId = str(m.id);
          const system = obj(m.system);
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
        for (const raw of arr(v.message_echoes)) {
          const to = str(obj(raw).to);
          if (to) out.push({ kind: "echo", phoneNumberId, to });
        }
      }
    }
  }
  return out;
}

/** A buyer asking not to be messaged again (English, Sorani, Arabic). */
export function isStopWord(text: string): boolean {
  return /^(stop|unsubscribe|cancel|وەستان|بوەستە|ڕاگرتن|توقف|الغاء|إلغاء)$/i.test(typedText(text).trim().replace(/[.!؟?]+$/, ""));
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
