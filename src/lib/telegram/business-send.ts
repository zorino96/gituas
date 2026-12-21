// Telegram Business sending: the bot answers inside the OWNER's own Telegram chat with a buyer.
// A business thread is told apart by its id "<connectionId>|<chatId>" (see business.ts); every other Telegram thread keeps
// using sendTgMessage. Plain text only, no web_app buttons (business messages cannot carry them). Never throws; the token
// only goes to tgCall, which scrubs it.
import { db } from "@/lib/db";
import type { MetaMessage, SendResult } from "@/lib/shop/meta-client";
import { tgCall, tgErrorText, tgFailure, type TgResult } from "./api";

export const BUSINESS_SEP = "|";
/** A business chat answers only within 24 hours of the buyer's last message. */
export const BUSINESS_REPLY_MS = 24 * 60 * 60 * 1000;

const MAX_TEXT = 4096;
const MAX_CAPTION = 1024;
const MAX_CALLBACK_BYTES = 64;

type Button = { text: string; callback_data?: string; url?: string };
type Sent = { message_id: number | string };

export const businessEnabled = (): boolean => process.env.TELEGRAM_BUSINESS === "1";

export function businessThreadId(connectionId: string, chatId: string): string {
  return `${connectionId}${BUSINESS_SEP}${chatId}`;
}

export function isBusinessThread(id: string): boolean {
  return id.includes(BUSINESS_SEP);
}

export function parseBusinessThread(id: string): { connectionId: string; chatId: string } | null {
  const i = id.lastIndexOf(BUSINESS_SEP);
  if (i <= 0 || i === id.length - 1) return null;
  const chatId = id.slice(i + 1);
  return /^-?\d+$/.test(chatId) ? { connectionId: id.slice(0, i), chatId } : null;
}

function fail(res: Extract<TgResult<unknown>, { ok: false }>, token: string): SendResult {
  const error = tgErrorText(res, token);
  return { ok: false, failure: tgFailure(res), error: res.retryAfter !== undefined ? `${error} retry_after=${res.retryAfter}`.slice(0, 300) : error };
}

const keyboard = (rows: Button[]) => (rows.length ? { inline_keyboard: rows.map((b) => [b]) } : undefined);

async function text(token: string, conn: string, chatId: string, body: string, markup?: ReturnType<typeof keyboard>): Promise<SendResult> {
  if (Array.from(body).length > MAX_TEXT) return { ok: false, failure: "too_long", error: "text > 4096" };
  const r = await tgCall<Sent>(token, "sendMessage", { business_connection_id: conn, chat_id: chatId, text: body, ...(markup ? { reply_markup: markup } : {}) });
  return r.ok ? { ok: true, id: String(r.result.message_id), recipientId: chatId } : fail(r, token);
}

async function photo(token: string, conn: string, chatId: string, url: string, caption: string, markup?: ReturnType<typeof keyboard>): Promise<SendResult> {
  const long = Array.from(caption).length > MAX_CAPTION;
  if (Array.from(caption).length > MAX_TEXT) return { ok: false, failure: "too_long", error: "text > 4096" };
  const r = await tgCall<Sent>(token, "sendPhoto", {
    business_connection_id: conn,
    chat_id: chatId,
    photo: url,
    ...(caption && !long ? { caption } : {}),
    ...(markup && !long ? { reply_markup: markup } : {}),
  });
  if (!r.ok) return fail(r, token);
  if (!long) return { ok: true, id: String(r.result.message_id), recipientId: chatId };
  return text(token, conn, chatId, caption, markup);
}

/** Send one message into the owner's chat with a buyer, through connection `conn`. Text, photo and callback or link buttons. */
export async function sendBusiness(token: string, conn: string, chatId: string, message: MetaMessage): Promise<SendResult> {
  if ("text" in message) {
    const rows: Button[] = [];
    for (const q of message.quick_replies ?? []) {
      if (!q.payload || Buffer.byteLength(q.payload, "utf8") > MAX_CALLBACK_BYTES) continue;
      rows.push({ text: q.title, callback_data: q.payload });
    }
    return text(token, conn, chatId, message.text, keyboard(rows));
  }
  const att = message.attachment;
  if (att.type === "image") return photo(token, conn, chatId, att.payload.url, "");
  let last: SendResult = { ok: false, failure: "other", error: "empty template" };
  for (const el of att.payload.elements) {
    const caption = [el.title, el.subtitle].filter(Boolean).join("\n");
    const rows: Button[] = (el.buttons ?? []).map((b) => ({ text: b.title, url: b.url }));
    last = el.image_url ? await photo(token, conn, chatId, el.image_url, caption, keyboard(rows)) : await text(token, conn, chatId, caption, keyboard(rows));
    if (!last.ok) return last;
  }
  return last;
}

/**
 * The outbox path for a business thread id: the connection must still be on and allowed to reply, and the buyer must have written
 * within 24 hours. A refused send is "window" (final) or "gone" (final); nothing is sent without `business_connection_id`.
 */
export async function sendBusinessThread(token: string, threadId: string, message: MetaMessage, now = new Date()): Promise<SendResult> {
  if (!businessEnabled()) return { ok: false, failure: "gone", error: "business mode is off" };
  const t = parseBusinessThread(threadId);
  if (!t) return { ok: false, failure: "gone", error: "bad business thread" };
  try {
    const conn = await db.telegramBusinessConnection.findUnique({ where: { connectionId: t.connectionId }, select: { storeId: true, isEnabled: true, canReply: true } });
    if (!conn || !conn.isEnabled) return { ok: false, failure: "gone", error: "business connection is off" };
    if (!conn.canReply) return { ok: false, failure: "gone", error: "business connection cannot reply" };
    const last = await db.conversationMessage.findFirst({
      where: { storeId: conn.storeId, platform: "TELEGRAM", externalThreadId: threadId, direction: "INBOUND" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (!last || now.getTime() - last.createdAt.getTime() > BUSINESS_REPLY_MS) return { ok: false, failure: "window", error: "buyer wrote more than 24 hours ago" };
  } catch {
    return { ok: false, failure: "other", error: "business lookup failed" };
  }
  const r = await sendBusiness(token, t.connectionId, t.chatId, message);
  // The job keeps the whole thread id so a later send finds the same connection.
  return r.ok ? { ...r, recipientId: threadId } : r;
}
