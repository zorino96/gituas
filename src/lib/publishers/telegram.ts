// ---------------------------------------------------------------------------
//  Telegram publisher: text, photo, video, album, document and poll to a channel / group the bot administers.
// ---------------------------------------------------------------------------
//
//  Same result shape as publishToFacebookPage. Errors are written "Telegram <code>: <description>" (code 0 = our own check or the
//  network), which is what src/lib/publishers/failure.ts classifies: a doubt about delivery stays "maybe_published", so a post is
//  never sent twice. The bot token is only passed to the Bot API wrappers, never put in a result.

import { db } from "@/lib/db";
import { telegramProblem, type TgMediaItem } from "@/lib/merchant/telegram-rules";
import { tgTokenFor } from "@/lib/telegram/account";
import type { TgErr } from "@/lib/telegram/api";
import {
  sendDocumentUrl,
  sendMediaGroupUrl,
  sendPhotoUrl,
  sendPoll,
  sendText,
  sendVideoUrl,
  pinMessage,
  type PollInput,
} from "@/lib/telegram/api-more";
import { tgCall } from "@/lib/telegram/api";
import {
  sendDocumentFile,
  sendMediaGroupFiles,
  sendPhotoFile,
  sendVideoFile,
  type UploadFile,
} from "@/lib/telegram/api-upload";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { hashtagsForTelegram, permalinkOf, TG_FILE_URL_MAX, TG_PHOTO_URL_MAX } from "@/lib/telegram/rules";
import type { PublishResult } from "./index";

export type TelegramPublishInput = {
  /** The TelegramChat row id, or the Telegram chat id as text (one of the two). */
  chatRowId?: string;
  chatId?: string;
  caption?: string;
  /** Only when the owner asked for tags: they are cleaned and put after the text. */
  hashtags?: string[];
  items?: TgMediaItem[];
  silent?: boolean;
  protect?: boolean;
  pin?: boolean;
  /** false turns the link preview off (text posts). */
  linkPreview?: boolean;
  /** Media without caption, then the full text as a reply (only when the owner asked). */
  splitCaption?: boolean;
  poll?: PollInput;
};

export type TelegramPublishResult = PublishResult & { chatId?: string; warning?: string };

type Kind = "text" | "photo" | "video" | "album" | "document" | "poll";

// Shorthand property on purpose: the "every error text has a class" test reads literal texts only.
function failOf(error: string): TelegramPublishResult {
  return { ok: false, error };
}

function fromTg(r: TgErr): TelegramPublishResult {
  const error = `Telegram ${r.code}: ${r.description}`.slice(0, 300);
  return failOf(error);
}

function nameOf(it: TgMediaItem): string {
  const last = it.url.split("?")[0].split("/").pop() ?? "";
  return last && /^[\w.-]{1,100}$/.test(last) ? last : it.kind;
}

// Our own storage, read as a stream; null when it cannot be read (nothing has been sent to Telegram then).
async function openOwn(it: TgMediaItem): Promise<Omit<UploadFile, "field"> | null> {
  try {
    const res = await fetch(it.url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok || !res.body) return null;
    const size = it.size > 0 ? it.size : Number(res.headers.get("content-length")) || 0;
    return { bytes: res.body, filename: nameOf(it), mime: it.mime, size };
  } catch {
    return null;
  }
}

const urlLimit = (it: TgMediaItem) => (it.kind === "photo" ? TG_PHOTO_URL_MAX : TG_FILE_URL_MAX);

type Sent = { ids: string[]; kind: Kind; preview: string };
type SendOutcome = { ok: true; sent: Sent; warning?: string } | { ok: false; fail: TelegramPublishResult };

const unreadable = (): SendOutcome => ({
  ok: false,
  fail: failOf("Telegram 0: local check: could not read the file from storage"),
});

export async function publishToTelegram(
  tenantId: string,
  storeId: string,
  input: TelegramPublishInput,
): Promise<TelegramPublishResult> {
  if (!telegramEnabledFor(tenantId)) return { ok: false, error: "Telegram 0: not available" };

  let store: { id: string; tenantId: string; tgBotId: string | null } | null;
  let chat: { id: string; chatId: string; kind: string; username: string | null; canPost: boolean } | null;
  try {
    store = await db.store.findFirst({ where: { id: storeId, tenantId }, select: { id: true, tenantId: true, tgBotId: true } });
    const which = input.chatRowId ? { id: input.chatRowId } : input.chatId ? { chatId: input.chatId } : null;
    chat = which
      ? await db.telegramChat.findFirst({
          where: { storeId, tenantId, ...which },
          select: { id: true, chatId: true, kind: true, username: true, canPost: true },
        })
      : null;
  } catch {
    return { ok: false, error: "Telegram 0: could not read the shop" };
  }
  if (!store?.tgBotId) return { ok: false, error: "Telegram 401: no bot connected" };
  const token = await tgTokenFor(store);
  if (!token) return { ok: false, error: "Telegram 401: bot token not readable" };
  if (!chat) return { ok: false, error: "Telegram 400: chat not found" };
  if (!chat.canPost) return { ok: false, error: "Telegram 403: not admin" };

  const items = input.items ?? [];
  const tags = input.hashtags?.length ? hashtagsForTelegram(input.hashtags) : [];
  const base = (input.caption ?? "").trim();
  const caption = tags.length ? (base ? `${base}\n\n${tags.join(" ")}` : tags.join(" ")) : base;

  const problem = telegramProblem({
    caption,
    items,
    surface: input.poll ? "poll" : "post",
    splitCaption: input.splitCaption,
    workspaceId: tenantId,
  });
  if (problem) return failOf("Telegram 0: local check: " + problem);

  const chatId = chat.chatId;
  const opts = { silent: input.silent, protect: input.protect };
  let out: SendOutcome;

  if (input.poll) {
    const r = await sendPoll(token, chatId, { ...input.poll, chatType: chat.kind }, opts);
    out = r.ok
      ? { ok: true, sent: { ids: [r.result.messageId], kind: "poll", preview: input.poll.question } }
      : { ok: false, fail: fromTg(r) };
  } else if (items.length === 0) {
    const r = await sendText(token, chatId, caption, { ...opts, linkPreview: input.linkPreview });
    out = r.ok
      ? { ok: true, sent: { ids: [r.result.messageId], kind: "text", preview: caption } }
      : { ok: false, fail: fromTg(r) };
  } else if (items.length === 1) {
    out = await sendOneItem(token, chatId, items[0], input.splitCaption ? "" : caption, opts);
  } else {
    out = await sendAlbum(token, chatId, items, input.splitCaption ? "" : caption, opts);
  }
  if (!out.ok) return out.fail;

  let warning = out.warning;
  // The media is out; a failing second message is a warning, never a failed post (a retry would send the media twice).
  if (input.splitCaption && items.length > 0 && caption) {
    const first = Number(out.sent.ids[0]);
    const r = await tgCall(token, "sendMessage", {
      chat_id: chatId,
      text: caption,
      reply_parameters: { message_id: first, allow_sending_without_reply: true },
      ...(input.silent ? { disable_notification: true } : {}),
      ...(input.protect ? { protect_content: true } : {}),
    });
    if (!r.ok) warning = `The text could not be sent after the media: Telegram ${r.code}: ${r.description}`.slice(0, 300);
    out.sent.preview = caption;
  }

  const messageId = out.sent.ids[0];
  let pinned = false;
  if (input.pin) {
    const p = await pinMessage(token, chatId, messageId, !!input.silent);
    if (p.ok) pinned = true;
    else warning = `The post is live but could not be pinned: Telegram ${p.code}: ${p.description}`.slice(0, 300);
  }

  try {
    await db.telegramPost.create({
      data: {
        storeId,
        tenantId,
        chatId,
        messageId,
        kind: out.sent.kind,
        preview: out.sent.preview ? out.sent.preview.slice(0, 200) : null,
        albumIds: out.sent.ids.length > 1 ? out.sent.ids.join(",") : null,
        pinned,
      },
    });
  } catch {
    // The post is live; a missing history row must not turn it into a failure.
  }

  return {
    ok: true,
    externalId: messageId,
    permalinkUrl: permalinkOf({ username: chat.username, chatId, messageId }) ?? undefined,
    chatId,
    ...(warning ? { warning } : {}),
  };
}

async function sendOneItem(
  token: string,
  chatId: string,
  it: TgMediaItem,
  caption: string,
  opts: { silent?: boolean; protect?: boolean },
): Promise<SendOutcome> {
  const preview = caption;
  const sent = (id: string, kind: Kind): SendOutcome => ({ ok: true, sent: { ids: [id], kind, preview } });
  const byUrl = it.size <= urlLimit(it);
  if (byUrl) {
    const r =
      it.kind === "photo"
        ? await sendPhotoUrl(token, chatId, it.url, caption, opts)
        : it.kind === "video"
          ? await sendVideoUrl(token, chatId, it.url, caption, { ...opts, width: it.width, height: it.height, duration: it.duration })
          : await sendDocumentUrl(token, chatId, it.url, caption, opts);
    return r.ok ? sent(r.result.messageId, it.kind) : { ok: false, fail: fromTg(r) };
  }
  const file = await openOwn(it);
  if (!file) return unreadable();
  const up = { ...opts, caption: caption || undefined };
  const r =
    it.kind === "photo"
      ? await sendPhotoFile(token, chatId, file, up)
      : it.kind === "video"
        ? await sendVideoFile(token, chatId, file, { ...up, width: it.width, height: it.height, duration: it.duration })
        : await sendDocumentFile(token, chatId, file, up);
  return r.ok ? sent(r.result.messageId, it.kind) : { ok: false, fail: fromTg(r) };
}

async function sendAlbum(
  token: string,
  chatId: string,
  items: TgMediaItem[],
  caption: string,
  opts: { silent?: boolean; protect?: boolean },
): Promise<SendOutcome> {
  const preview = caption;
  const kind: Kind = items.every((i) => i.kind === "document") ? "document" : "album";
  if (items.every((i) => i.size <= urlLimit(i))) {
    const r = await sendMediaGroupUrl(
      token,
      chatId,
      items.map((i) => ({ type: i.kind, url: i.url })),
      caption || undefined,
      opts,
    );
    return r.ok ? { ok: true, sent: { ids: r.result.messageIds, kind, preview } } : { ok: false, fail: fromTg(r) };
  }
  // One file too big for a link: the whole album goes as an upload.
  const files: { kind: TgMediaItem["kind"]; file: Omit<UploadFile, "field">; caption?: string }[] = [];
  for (const [n, it] of items.entries()) {
    const file = await openOwn(it);
    if (!file) return unreadable();
    files.push({ kind: it.kind, file, ...(n === 0 && caption ? { caption } : {}) });
  }
  const r = await sendMediaGroupFiles(token, chatId, files, opts);
  return r.ok ? { ok: true, sent: { ids: r.result.messageIds, kind, preview } } : { ok: false, fail: fromTg(r) };
}
