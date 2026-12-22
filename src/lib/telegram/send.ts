// Telegram twin of sendWaMessage: turns what the outbox builds (MetaMessage) into Bot API calls.
// Plain text only (no parse_mode): owner words contain characters that would break formatting.
// Never throws, never logs; the token only goes to tgCall, which scrubs it.
import type { MetaMessage, SendResult } from "@/lib/shop/meta-client";
import { tgCall, tgErrorText, tgFailure, type TgResult } from "./api";

const MAX_TEXT = 4096;
const MAX_CAPTION = 1024;
const MAX_CALLBACK_BYTES = 64;

type Button = { text: string; callback_data?: string; url?: string };
type Sent = { message_id: number | string };

function fail(res: Extract<TgResult<unknown>, { ok: false }>, token: string): SendResult {
  const error = tgErrorText(res, token);
  // A 429 carries its wait so the outbox can honour it.
  return {
    ok: false,
    failure: tgFailure(res),
    error: res.retryAfter !== undefined ? `${error} retry_after=${res.retryAfter}`.slice(0, 300) : error,
  };
}

function keyboard(rows: Button[]): { inline_keyboard: Button[][] } | undefined {
  return rows.length ? { inline_keyboard: rows.map((b) => [b]) } : undefined;
}

async function sendText(token: string, chatId: string, text: string, markup?: { inline_keyboard: Button[][] }): Promise<SendResult> {
  // Owner words are never cut: too long is a failure the outbox knows, without a call.
  if (Array.from(text).length > MAX_TEXT) return { ok: false, failure: "too_long", error: "text > 4096" };
  const r = await tgCall<Sent>(token, "sendMessage", { chat_id: chatId, text, ...(markup ? { reply_markup: markup } : {}) });
  return r.ok ? { ok: true, id: String(r.result.message_id), recipientId: chatId } : fail(r, token);
}

async function sendPhoto(token: string, chatId: string, url: string, caption: string, markup?: { inline_keyboard: Button[][] }): Promise<SendResult> {
  const long = Array.from(caption).length > MAX_CAPTION;
  if (Array.from(caption).length > MAX_TEXT) return { ok: false, failure: "too_long", error: "text > 4096" };
  const r = await tgCall<Sent>(token, "sendPhoto", {
    chat_id: chatId,
    photo: url,
    ...(caption && !long ? { caption } : {}),
    ...(markup && !long ? { reply_markup: markup } : {}),
  });
  if (!r.ok) return fail(r, token);
  if (!long) return { ok: true, id: String(r.result.message_id), recipientId: chatId };
  // Caption too long for a photo: the picture first, then the full text as its own message.
  return sendText(token, chatId, caption, markup);
}

export async function sendTgMessage(token: string, chatId: string, message: MetaMessage): Promise<SendResult> {
  if ("text" in message) {
    const rows: Button[] = [];
    for (const q of message.quick_replies ?? []) {
      // callback_data is 1-64 BYTES: a longer payload loses its button, the text still goes.
      if (!q.payload || Buffer.byteLength(q.payload, "utf8") > MAX_CALLBACK_BYTES) continue;
      rows.push({ text: q.title, callback_data: q.payload });
    }
    return sendText(token, chatId, message.text, keyboard(rows));
  }
  const att = message.attachment;
  if (att.type === "image") return sendPhoto(token, chatId, att.payload.url, "");
  let last: SendResult = { ok: false, failure: "other", error: "empty template" };
  for (const el of att.payload.elements) {
    const caption = [el.title, el.subtitle].filter(Boolean).join("\n");
    const rows: Button[] = (el.buttons ?? []).map((b) => ({ text: b.title, url: b.url }));
    last = el.image_url
      ? await sendPhoto(token, chatId, el.image_url, caption, keyboard(rows))
      : await sendText(token, chatId, caption, keyboard(rows));
    if (!last.ok) return last;
  }
  return last;
}

/** Plain text with an inline keyboard; each inner array is one row. Buttons whose callback data is over 64 bytes are left out, as in sendTgMessage. */
export function sendTgKeyboard(
  token: string,
  chatId: string,
  text: string,
  rows: { text: string; callback_data: string }[][],
): Promise<SendResult> {
  const kept = rows
    .map((row) => row.filter((b) => b.callback_data && Buffer.byteLength(b.callback_data, "utf8") <= MAX_CALLBACK_BYTES))
    .filter((row) => row.length > 0);
  return sendText(token, chatId, text, kept.length ? { inline_keyboard: kept } : undefined);
}

/** The owner's typed reply from the Gituas inbox: same path as the bot's own text. */
export function sendTgOwnerText(token: string, chatId: string, text: string): Promise<SendResult> {
  return sendTgMessage(token, chatId, { text });
}
