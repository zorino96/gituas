// The pure rules and message bodies for the richer WhatsApp messages (OC-3-WA, G-63, G-64, G-70): an interactive list, a "call to action" link button,
// a request for the buyer's location, a contact card, a sticker, a reaction, a document, an audio message and a quoted reply. No database and no
// network: every limit below is WhatsApp's own (Cloud API docs, checked 2026-12-07), and a value that is too long is REFUSED, never cut silently.
// The sending (the 24-hour window, STOP, the log row, pausing the bot) is in send-core.ts.

const chars = (s: string): number => [...s].length;
const clean = (s: string | null | undefined): string => (s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();

export type Built = { ok: true; body: Record<string, unknown> } | { ok: false; reason: string };
const bad = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

export const LIMITS = {
  listHeader: 60,
  listBody: 1024,
  listFooter: 60,
  listButton: 20,
  listSections: 10,
  listRows: 10,
  listSectionTitle: 24,
  rowTitle: 24,
  rowDescription: 72,
  rowId: 200,
  ctaHeader: 60,
  ctaBody: 1024,
  ctaFooter: 60,
  ctaButton: 20,
  locationBody: 1024,
  contactName: 100,
  documentCaption: 1024,
  documentName: 240,
  reactionEmoji: 8,
} as const;

// ---- interactive list (G-64) -------------------------------------------------------------------------------------------------

export interface ListRowInput {
  id?: string;
  title: string;
  description?: string;
}
export interface ListSectionInput {
  title?: string;
  rows: ListRowInput[];
}

/** A list message: the buyer taps the button, sees up to 10 rows and picks one; the row's id comes back as the tap (the title is the buyer's words). */
export function listBody(input: { body: string; button: string; sections: ListSectionInput[]; header?: string; footer?: string }): Built {
  const body = clean(input.body);
  const button = clean(input.button);
  if (!body) return bad("body_missing");
  if (chars(body) > LIMITS.listBody) return bad("body_long");
  if (!button) return bad("button_missing");
  if (chars(button) > LIMITS.listButton) return bad("button_long");
  const header = clean(input.header);
  const footer = clean(input.footer);
  if (chars(header) > LIMITS.listHeader) return bad("header_long");
  if (chars(footer) > LIMITS.listFooter) return bad("footer_long");
  if (input.sections.length < 1 || input.sections.length > LIMITS.listSections) return bad("sections_count");
  let total = 0;
  const seen = new Set<string>();
  const sections: Record<string, unknown>[] = [];
  for (const [si, s] of input.sections.entries()) {
    const title = clean(s.title);
    // With several sections each needs a title (WhatsApp rule); one section may go without.
    if (input.sections.length > 1 && !title) return bad("section_title");
    if (chars(title) > LIMITS.listSectionTitle) return bad("section_title_long");
    if (s.rows.length < 1) return bad("rows_count");
    const rows: Record<string, unknown>[] = [];
    for (const [ri, r] of s.rows.entries()) {
      total++;
      const rt = clean(r.title);
      const rd = clean(r.description);
      if (!rt) return bad("row_title");
      if (chars(rt) > LIMITS.rowTitle) return bad("row_title_long");
      if (chars(rd) > LIMITS.rowDescription) return bad("row_description_long");
      // A row without an id gets a stable one; ids are unique across the whole list.
      const id = clean(r.id) || `row_${si + 1}_${ri + 1}`;
      if (chars(id) > LIMITS.rowId) return bad("row_id_long");
      if (seen.has(id)) return bad("row_id_duplicate");
      seen.add(id);
      rows.push({ id, title: rt, ...(rd ? { description: rd } : {}) });
    }
    sections.push({ ...(title ? { title } : {}), rows });
  }
  if (total > LIMITS.listRows) return bad("rows_count");
  return {
    ok: true,
    body: {
      type: "interactive",
      interactive: { type: "list", ...(header ? { header: { type: "text", text: header } } : {}), body: { text: body }, ...(footer ? { footer: { text: footer } } : {}), action: { button, sections } },
    },
  };
}

// ---- call to action link button (G-64) ---------------------------------------------------------------------------------------

/** A https address, no credentials, no spaces. WhatsApp opens it in the buyer's browser. */
export function cleanHttpsUrl(raw: string | null | undefined): string | null {
  const text = clean(raw);
  if (!text || /\s/.test(text) || chars(text) > 2000) return null;
  try {
    const u = new URL(text);
    return u.protocol === "https:" && !u.username && !u.password && u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

export function ctaUrlBody(input: { body: string; label: string; url: string; header?: string; footer?: string }): Built {
  const body = clean(input.body);
  const label = clean(input.label);
  const header = clean(input.header);
  const footer = clean(input.footer);
  const url = cleanHttpsUrl(input.url);
  if (!body) return bad("body_missing");
  if (chars(body) > LIMITS.ctaBody) return bad("body_long");
  if (!label) return bad("button_missing");
  if (chars(label) > LIMITS.ctaButton) return bad("button_long");
  if (!url) return bad("bad_url");
  if (chars(header) > LIMITS.ctaHeader) return bad("header_long");
  if (chars(footer) > LIMITS.ctaFooter) return bad("footer_long");
  return {
    ok: true,
    body: {
      type: "interactive",
      interactive: {
        type: "cta_url",
        ...(header ? { header: { type: "text", text: header } } : {}),
        body: { text: body },
        ...(footer ? { footer: { text: footer } } : {}),
        action: { name: "cta_url", parameters: { display_text: label, url } },
      },
    },
  };
}

// ---- ask the buyer for their location (G-64) ---------------------------------------------------------------------------------

/** WhatsApp shows the text and a "Send location" button. The pin comes back as a `location` message (stored with its coordinates). */
export function locationRequestBody(textIn: string): Built {
  const text = clean(textIn);
  if (!text) return bad("body_missing");
  if (chars(text) > LIMITS.locationBody) return bad("body_long");
  return { ok: true, body: { type: "interactive", interactive: { type: "location_request_message", body: { text }, action: { name: "send_location" } } } };
}

// ---- contact card, sticker, reaction, document, audio, quoted reply (G-63, G-70) ----------------------------------------------

/** Phone digits for a contact card: 7 to 15 digits, a leading + or 00 dropped. */
export function contactDigits(raw: string | null | undefined): string | null {
  const d = clean(raw).replace(/^\+/, "").replace(/^00/, "").replace(/[\s().-]/g, "");
  return /^\d{7,15}$/.test(d) ? d : null;
}

export function contactBody(input: { name: string; phone: string }): Built {
  const name = clean(input.name);
  const phone = contactDigits(input.phone);
  if (!name) return bad("contact_name");
  if (chars(name) > LIMITS.contactName) return bad("contact_name_long");
  if (!phone) return bad("contact_phone");
  return { ok: true, body: { type: "contacts", contacts: [{ name: { formatted_name: name, first_name: name }, phones: [{ phone: `+${phone}`, wa_id: phone, type: "WORK" }] }] } };
}

/** A sticker is a WebP picture by address (static up to 100 KB, animated up to 500 KB). */
export function stickerBody(url: string): Built {
  return { ok: true, body: { type: "sticker", sticker: { link: url } } };
}

export const STICKER_MAX_BYTES = 500 * 1024;
export const STICKER_TYPE = "image/webp";

/** One emoji (a few code points at most, no letters or digits). */
export function cleanEmoji(raw: string | null | undefined): string | null {
  const e = clean(raw);
  if (!e || chars(e) > LIMITS.reactionEmoji || /[\p{L}\p{N}\s]/u.test(e)) return null;
  return e;
}

export function reactionBody(messageId: string, emoji: string): Built {
  const e = cleanEmoji(emoji);
  if (!e) return bad("bad_emoji");
  if (!clean(messageId)) return bad("no_message");
  return { ok: true, body: { type: "reaction", reaction: { message_id: messageId, emoji: e } } };
}

export const DOCUMENT_TYPES = ["application/pdf", "text/plain"] as const;

export function documentBody(input: { url: string; caption?: string; filename?: string }): Built {
  const caption = clean(input.caption);
  const filename = clean(input.filename).replace(/[\\/:*?"<>|]/g, "_");
  if (chars(caption) > LIMITS.documentCaption) return bad("caption_long");
  if (chars(filename) > LIMITS.documentName) return bad("filename_long");
  return { ok: true, body: { type: "document", document: { link: input.url, ...(caption ? { caption } : {}), ...(filename ? { filename } : {}) } } };
}

/** The audio types WhatsApp takes, up to 16 MB. Plain audio/ogg is not one of them (it must be Opus). */
export const AUDIO_TYPES = ["audio/aac", "audio/amr", "audio/mpeg", "audio/mp4", "audio/ogg; codecs=opus"] as const;
export const AUDIO_MAX_BYTES = 16 * 1024 * 1024;

export function audioByIdBody(mediaId: string, voice: boolean): Record<string, unknown> {
  return { type: "audio", audio: { id: mediaId, ...(voice ? { voice: true } : {}) } };
}

/** The same message as a reply to one earlier message (WhatsApp quotes it above the new one). */
export function withReplyContext(body: Record<string, unknown>, messageId: string | null | undefined): Record<string, unknown> {
  const id = clean(messageId);
  return id ? { ...body, context: { message_id: id } } : body;
}

/** What the chat stores for one of these messages, in the shape of a buyer's media message ("[location]" and so on) or a short line. */
export function logLine(kind: "list" | "cta_url" | "location_request" | "contact" | "sticker" | "document" | "audio" | "reply", text: string): string {
  const t = clean(text).replace(/\s+/g, " ");
  if (kind === "document" || kind === "audio" || kind === "sticker") return t ? `[${kind}] ${t}` : `[${kind}]`;
  if (kind === "contact") return t ? `[contacts] ${t}` : "[contacts]";
  return t;
}
