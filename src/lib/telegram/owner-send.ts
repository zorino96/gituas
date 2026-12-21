// The owner answers a Telegram buyer from the Gituas inbox with a picture, video, file, voice note, buttons or a location.
// Only a file already on our storage under this workspace goes out (same rule as dm-media-send.ts); type and size come from what is
// really stored. Authorisation (signed-in workspace, flag, role) stays with the caller. Every answer is a reason code: the caller turns
// it into words. The bot token is only passed to the API helpers, never logged or returned.
import { db } from "@/lib/db";
import { ownedPathname } from "@/lib/shop/dm-media-send";
import { pauseThread } from "@/lib/shop/pause";
import { cleanQuickReplies, MAX_QUICK_REPLIES, type QuickReplyInput } from "@/lib/shop/quick-replies";
import { head, publicUrl } from "@/lib/storage";
import { auditUserId } from "@/lib/workspace/audit-user";
import { tgErrorText, tgFailure, type TgResult } from "./api";
import { sendLocation, sendPhotoUrl, sendText, sendVenue, sendVideoUrl, sendDocumentUrl, type SendOpts } from "./api-more";
import { sendDocumentFile, sendPhotoFile, sendVideoFile, sendVoiceFile } from "./api-upload";
import { tgTokenFor } from "./account";
import { TG_CALLBACK_MAX_BYTES, TG_CAPTION_MAX, TG_FILE_UPLOAD_MAX, TG_FILE_URL_MAX, TG_PHOTO_UPLOAD_MAX, TG_PHOTO_URL_MAX, TG_TEXT_MAX } from "./rules";

export type OwnerMediaKind = "image" | "video" | "document" | "voice";

export type OwnerSendReason =
  | "no_store"
  | "unknown_chat"
  | "not_connected"
  | "no_media"
  | "both"
  | "bad_url"
  | "missing"
  | "type"
  | "too_big"
  | "caption_too_long"
  | "empty_text"
  | "text_too_long"
  | "bad_buttons"
  | "no_pin"
  | "bad_pin"
  | "blocked"
  | "failed";

export type OwnerSendResult = { ok: true; messageId: string } | { ok: false; reason: OwnerSendReason; maxMb?: number };

export const MAX_TG_LINK_BUTTONS = 5;
export const MAX_TG_LINK_TITLE = 64;
export type OwnerLink = { title: string; url: string };
export type OwnerButtons = { quickReplies?: QuickReplyInput[]; links?: OwnerLink[] };

const MB = 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime"];
// sendVoice takes OGG with OPUS, MP3 or M4A.
const VOICE_TYPE = /^audio\/(ogg|opus|mpeg|mp3|mp4|x-m4a|m4a|aac)$/;

type Markup = { inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> };

/**
 * The inline keyboard of the owner's buttons: one button per row, quick replies first, then links.
 * A payload over 64 bytes would lose its button at Telegram, so it is refused here (quick-replies.ts allows 1000).
 */
export function ownerMarkup(b: OwnerButtons | undefined): { ok: true; markup?: Markup } | { ok: false } {
  const rows: Array<Array<{ text: string; callback_data?: string; url?: string }>> = [];
  const replies = b?.quickReplies?.length ? cleanQuickReplies(b.quickReplies.slice(0, MAX_QUICK_REPLIES)) : undefined;
  if (b?.quickReplies?.length && !replies) return { ok: false };
  for (const q of replies ?? []) {
    if (!q.payload || Buffer.byteLength(q.payload, "utf8") > TG_CALLBACK_MAX_BYTES) return { ok: false };
    rows.push([{ text: q.title, callback_data: q.payload }]);
  }
  const links = Array.isArray(b?.links) ? b.links : [];
  if (links.length > MAX_TG_LINK_BUTTONS) return { ok: false };
  for (const l of links) {
    const title = Array.from(String(l?.title ?? "").replace(/\s+/g, " ").trim());
    let u: URL;
    try {
      u = new URL(String(l?.url ?? "").trim());
    } catch {
      return { ok: false };
    }
    if (!title.length || title.length > MAX_TG_LINK_TITLE || u.protocol !== "https:" || u.username || u.password) return { ok: false };
    rows.push([{ text: title.join(""), url: u.toString() }]);
  }
  return { ok: true, ...(rows.length ? { markup: { inline_keyboard: rows } } : {}) };
}

async function audit(tenantId: string, action: string, reasoning: string, metadata: Record<string, string | number | boolean>) {
  try {
    const userId = await auditUserId();
    await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata: userId ? { ...metadata, userId } : metadata, ...(userId ? { userId } : {}) } });
  } catch {
    // An audit line that cannot be written must not undo a message that already went out.
  }
}

type Target = { storeId: string; tenantId: string; chatId: string; token: string };

// The store of the workspace's bot, a buyer who wrote to it first (a bot cannot start a chat), and the decrypted token.
async function target(storeId: string, chatId: string): Promise<{ ok: true; t: Target } | { ok: false; reason: OwnerSendReason }> {
  const store = await db.store.findFirst({ where: { id: storeId, tgBotId: { not: null } }, select: { id: true, tenantId: true, tgBotId: true } });
  if (!store) return { ok: false, reason: "no_store" };
  const known = await db.conversationMessage.findFirst({ where: { storeId: store.id, platform: "TELEGRAM", authorId: chatId, direction: "INBOUND" }, select: { id: true } });
  if (!known) return { ok: false, reason: "unknown_chat" };
  const token = await tgTokenFor(store);
  if (!token) return { ok: false, reason: "not_connected" };
  return { ok: true, t: { storeId: store.id, tenantId: store.tenantId, chatId, token } };
}

// A refused send: a buyer who blocked the bot is remembered, every other failure is "failed" (Telegram's words stay in the log).
async function failed(t: Target, res: Extract<TgResult<unknown>, { ok: false }>): Promise<OwnerSendResult> {
  console.warn(`telegram owner send failed: ${tgErrorText(res, t.token)}`);
  if (tgFailure(res) !== "gone") return { ok: false, reason: "failed" };
  try {
    await db.telegramContact.updateMany({ where: { storeId: t.storeId, chatId: t.chatId }, data: { blockedBot: true } });
  } catch {
    // The table may not be applied yet; the answer to the owner is the same.
  }
  return { ok: false, reason: "blocked" };
}

// The row the inbox shows, and the 30 minute bot rest: a Telegram bot cannot see the owner typing in the app.
async function record(t: Target, content: string, messageId: string, audioUrl?: string) {
  await db.conversationMessage.create({
    data: {
      storeId: t.storeId,
      platform: "TELEGRAM",
      channelType: "DM",
      direction: "OUTBOUND",
      status: "SENT",
      content,
      ...(audioUrl ? { audioUrl } : {}),
      externalMessageId: `${t.chatId}:${messageId}`,
      externalThreadId: t.chatId,
      authorId: t.chatId,
    },
  });
  await pauseThread(t.tenantId, "TELEGRAM", t.chatId);
}

export type OwnerMediaInput = {
  kind: OwnerMediaKind;
  /** An address on our storage under this workspace (what the app's upload gives), or ... */
  url?: string;
  /** ... a file of the workspace's media library (McpMedia id). Not both. */
  mediaId?: string;
  caption?: string;
  buttons?: OwnerButtons;
};

async function fetchBytes(pathname: string, max: number): Promise<Uint8Array | null> {
  try {
    const r = await fetch(publicUrl(pathname));
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    return bytes.length > 0 && bytes.length <= max ? bytes : null;
  } catch {
    return null;
  }
}

export async function sendOwnerMedia(storeId: string, chatId: string, input: OwnerMediaInput): Promise<OwnerSendResult> {
  const id = input.mediaId?.trim() ?? "";
  const raw = input.url?.trim() ?? "";
  if (id && raw) return { ok: false, reason: "both" };
  if (!id && !raw) return { ok: false, reason: "no_media" };
  const kind = input.kind;
  if (kind !== "image" && kind !== "video" && kind !== "document" && kind !== "voice") return { ok: false, reason: "type" };
  const caption = (input.caption ?? "").trim();
  // A caption is never cut: too long is refused. A voice note has none.
  if (caption.length > TG_CAPTION_MAX || (kind === "voice" && caption)) return { ok: false, reason: "caption_too_long" };
  const m = ownerMarkup(input.buttons);
  if (!m.ok) return { ok: false, reason: "bad_buttons" };

  const g = await target(storeId, chatId);
  if (!g.ok) return g;
  const { t } = g;

  let pathname: string | null;
  if (id) {
    const row = await db.mcpMedia.findFirst({ where: { id, tenantId: t.tenantId }, select: { pathname: true } });
    if (!row) return { ok: false, reason: "missing" };
    pathname = row.pathname;
  } else {
    pathname = ownedPathname(t.tenantId, raw);
    if (!pathname) return { ok: false, reason: "bad_url" };
  }
  // Type and size come from what is really stored, never from what the caller says.
  let stored: { contentType: string; size: number };
  try {
    stored = await head(pathname);
  } catch {
    return { ok: false, reason: "missing" };
  }
  const type = stored.contentType.split(";")[0].trim().toLowerCase();
  const okType = kind === "image" ? IMAGE_TYPES.includes(type) : kind === "video" ? VIDEO_TYPES.includes(type) : kind === "voice" ? VOICE_TYPE.test(type) : true;
  if (!okType) return { ok: false, reason: "type" };
  const uploadMax = kind === "image" ? TG_PHOTO_UPLOAD_MAX : TG_FILE_UPLOAD_MAX;
  if (!Number.isFinite(stored.size) || stored.size <= 0 || stored.size > uploadMax) return { ok: false, reason: "too_big", maxMb: uploadMax / MB };

  // By address when Telegram can fetch it itself, else the bytes go up (a voice note always does: no by-address call for it).
  const urlMax = kind === "image" ? TG_PHOTO_URL_MAX : TG_FILE_URL_MAX;
  const url = publicUrl(pathname);
  const opts: SendOpts & { replyMarkup?: Record<string, unknown> } = m.markup ? { replyMarkup: m.markup } : {};
  let res: TgResult<{ messageId: string }>;
  if (kind !== "voice" && stored.size <= urlMax) {
    const cap = caption || undefined;
    res = kind === "image" ? await sendPhotoUrl(t.token, chatId, url, cap, opts) : kind === "video" ? await sendVideoUrl(t.token, chatId, url, cap, opts) : await sendDocumentUrl(t.token, chatId, url, cap, opts);
  } else {
    const bytes = await fetchBytes(pathname, uploadMax);
    if (!bytes) return { ok: false, reason: "missing" };
    const file = { bytes, filename: pathname.split("/").pop() || kind, mime: type, size: bytes.length };
    const o = { ...(caption ? { caption } : {}), ...(m.markup ? { replyMarkup: m.markup } : {}) };
    res = kind === "image" ? await sendPhotoFile(t.token, chatId, file, o) : kind === "video" ? await sendVideoFile(t.token, chatId, file, o) : kind === "voice" ? await sendVoiceFile(t.token, chatId, file, o) : await sendDocumentFile(t.token, chatId, file, o);
  }
  if (!res.ok) return failed(t, res);

  // The row looks like a buyer's media message ("[image] caption" + the file address in audioUrl), so the thread shows the picture.
  await record(t, caption ? `[${kind}] ${caption}` : `[${kind}]`, res.result.messageId, url);
  await audit(t.tenantId, "app.telegram_reply_media", `Sent a ${kind} to a Telegram buyer from the inbox.`, { chatId, kind, caption: !!caption, buttons: !!m.markup });
  return { ok: true, messageId: res.result.messageId };
}

export type OwnerLocationInput = { lat: number; lng: number; title?: string; address?: string };

/** The shop's own pin when `loc` is left out (the store's shopLat, shopLng and shopPlace). */
export async function sendOwnerLocation(storeId: string, chatId: string, loc?: OwnerLocationInput): Promise<OwnerSendResult> {
  const g = await target(storeId, chatId);
  if (!g.ok) return g;
  const { t } = g;
  let pin = loc;
  if (!pin) {
    const s = await db.store.findFirst({ where: { id: t.storeId }, select: { shopLat: true, shopLng: true, shopPlace: true } });
    if (!s || s.shopLat == null || s.shopLng == null) return { ok: false, reason: "no_pin" };
    pin = { lat: s.shopLat, lng: s.shopLng, ...(s.shopPlace ? { title: s.shopPlace } : {}) };
  }
  if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng) || Math.abs(pin.lat) > 90 || Math.abs(pin.lng) > 180) return { ok: false, reason: "bad_pin" };
  const title = pin.title?.trim() ?? "";
  const address = pin.address?.trim() ?? "";
  // A venue needs both a title and an address: with a title only the address repeats it.
  const res = title ? await sendVenue(t.token, chatId, { latitude: pin.lat, longitude: pin.lng, title, address: address || title }) : await sendLocation(t.token, chatId, pin.lat, pin.lng);
  if (!res.ok) return failed(t, res);
  await record(t, `[location] ${title ? `${title} ` : ""}(${pin.lat.toFixed(6)}, ${pin.lng.toFixed(6)})`, res.result.messageId);
  await audit(t.tenantId, "app.telegram_reply_location", "Sent a location to a Telegram buyer from the inbox.", { chatId });
  return { ok: true, messageId: res.result.messageId };
}

/** A text with buttons under it: up to 13 quick replies and up to 5 https link buttons. At least one button is needed. */
export async function sendOwnerButtons(storeId: string, chatId: string, text: string, buttons: OwnerButtons): Promise<OwnerSendResult> {
  const body = String(text ?? "").trim();
  if (!body) return { ok: false, reason: "empty_text" };
  if (body.length > TG_TEXT_MAX) return { ok: false, reason: "text_too_long" };
  const m = ownerMarkup(buttons);
  if (!m.ok || !m.markup) return { ok: false, reason: "bad_buttons" };
  const g = await target(storeId, chatId);
  if (!g.ok) return g;
  const { t } = g;
  const res = await sendText(t.token, chatId, body, { replyMarkup: m.markup });
  if (!res.ok) return failed(t, res);
  await record(t, body, res.result.messageId);
  await audit(t.tenantId, "app.telegram_reply_buttons", "Sent a message with buttons to a Telegram buyer from the inbox.", { chatId, buttons: m.markup.inline_keyboard.length });
  return { ok: true, messageId: res.result.messageId };
}
