// Multipart uploads for the Telegram Bot API (files a URL cannot carry).
// Same contract as tgCall: never throws, never logs, never leaks the token.
// Caps: https://core.telegram.org/bots/api#sending-files (photo 10 MB, the rest 50 MB).
import type { TgResult } from "./api";

const API = "https://api.telegram.org";

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const FILE_MAX_BYTES = 50 * 1024 * 1024;
const CAPTION_MAX = 1024;

export type UploadFile = {
  field: string;
  bytes: Uint8Array | ReadableStream;
  filename: string;
  mime: string;
  size: number;
};

export type UploadFields = Record<string, string | number | boolean>;

export type SendOpts = {
  caption?: string;
  silent?: boolean;
  protect?: boolean;
  replyMarkup?: unknown;
  businessConnectionId?: string;
};

export type SentFile = { messageId: string; chatId: string };
export type SentAlbum = { messageIds: string[]; chatId: string };

const local = (description: string): TgResult<never> => ({
  ok: false,
  status: 0,
  code: 0,
  description,
});

function scrub(text: string, token: string): string {
  return token ? text.split(token).join("***") : text;
}

function mb(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}

// Photos (also profile photos) have the small cap; everything else 50 MB.
function capFor(kind: string): number {
  return /photo/i.test(kind) ? PHOTO_MAX_BYTES : FILE_MAX_BYTES;
}

async function toBlob(file: UploadFile): Promise<Blob> {
  if (file.bytes instanceof Uint8Array) {
    return new Blob([file.bytes as BlobPart], { type: file.mime });
  }
  const blob = await new Response(file.bytes).blob();
  return new Blob([blob], { type: file.mime });
}

// Core: one or several files in one multipart body. `kind` picks the size cap
// per file ("photo" or anything else), before any request is made.
async function upload<T>(
  token: string,
  method: string,
  fields: UploadFields,
  files: { file: UploadFile; kind: string }[],
  timeoutMs: number,
): Promise<TgResult<T>> {
  for (const { file, kind } of files) {
    const cap = capFor(kind);
    if (!(file.size > 0)) return local(`empty file: ${file.filename}`);
    if (file.size > cap) {
      return local(`too big: ${file.filename} is ${mb(file.size)}, the limit is ${mb(cap)}`);
    }
  }
  let res: Response;
  try {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
    for (const { file, kind } of files) {
      const blob = await toBlob(file);
      // The stream length is only known now: check the real size too.
      if (blob.size > capFor(kind)) {
        return local(`too big: ${file.filename} is ${mb(blob.size)}, the limit is ${mb(capFor(kind))}`);
      }
      form.append(file.field, blob, file.filename);
    }
    res = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "error";
    return local(scrub(name === "TimeoutError" ? "timeout" : "network error", token));
  }
  let json: {
    ok?: boolean;
    result?: T;
    error_code?: number;
    description?: string;
    parameters?: { retry_after?: number };
  } | null = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (res.ok && json?.ok === true) return { ok: true, result: json.result as T };
  const retryAfter = json?.parameters?.retry_after;
  return {
    ok: false,
    status: res.status,
    code: json?.error_code ?? res.status,
    description: scrub(String(json?.description ?? "request failed"), token),
    ...(typeof retryAfter === "number" ? { retryAfter } : {}),
  };
}

export function tgUpload<T>(
  token: string,
  method: string,
  fields: UploadFields,
  file: UploadFile,
  opts?: { timeoutMs?: number },
): Promise<TgResult<T>> {
  return upload<T>(token, method, fields, [{ file, kind: method }], opts?.timeoutMs ?? 60_000);
}

type RawMessage = { message_id: number | string; chat?: { id?: number | string } };

function commonFields(chatId: string, o: SendOpts | undefined): UploadFields {
  const f: UploadFields = { chat_id: chatId };
  if (o?.silent) f.disable_notification = true;
  if (o?.protect) f.protect_content = true;
  if (o?.replyMarkup !== undefined) f.reply_markup = JSON.stringify(o.replyMarkup);
  if (o?.businessConnectionId) f.business_connection_id = o.businessConnectionId;
  return f;
}

function badCaption(o: SendOpts | undefined): TgResult<never> | null {
  if (o?.caption && o.caption.length > CAPTION_MAX) return local(`too long: caption ${CAPTION_MAX}`);
  return null;
}

async function sendOne(
  token: string,
  method: string,
  fieldName: string,
  chatId: string,
  file: Omit<UploadFile, "field">,
  opts: SendOpts | undefined,
  extra?: UploadFields,
): Promise<TgResult<SentFile>> {
  const bad = badCaption(opts);
  if (bad) return bad;
  const fields = { ...commonFields(chatId, opts), ...extra };
  if (opts?.caption) fields.caption = opts.caption;
  const r = await tgUpload<RawMessage>(token, method, fields, { ...file, field: fieldName });
  if (!r.ok) return r;
  return {
    ok: true,
    result: {
      messageId: String(r.result.message_id),
      chatId: String(r.result.chat?.id ?? chatId),
    },
  };
}

export function sendPhotoFile(
  token: string,
  chatId: string,
  file: Omit<UploadFile, "field">,
  opts?: SendOpts,
): Promise<TgResult<SentFile>> {
  return sendOne(token, "sendPhoto", "photo", chatId, file, opts);
}

export function sendVideoFile(
  token: string,
  chatId: string,
  file: Omit<UploadFile, "field">,
  opts?: SendOpts & { width?: number; height?: number; duration?: number },
): Promise<TgResult<SentFile>> {
  const extra: UploadFields = { supports_streaming: true };
  if (opts?.width) extra.width = opts.width;
  if (opts?.height) extra.height = opts.height;
  if (opts?.duration) extra.duration = opts.duration;
  return sendOne(token, "sendVideo", "video", chatId, file, opts, extra);
}

export function sendDocumentFile(
  token: string,
  chatId: string,
  file: Omit<UploadFile, "field">,
  opts?: SendOpts,
): Promise<TgResult<SentFile>> {
  return sendOne(token, "sendDocument", "document", chatId, file, opts);
}

// sendVoice accepts OGG with OPUS, MP3 or M4A.
const VOICE_MIME = /^audio\/(ogg|opus|mpeg|mp3|mp4|x-m4a|m4a|aac)(;|$)/i;

export function sendVoiceFile(
  token: string,
  chatId: string,
  file: Omit<UploadFile, "field">,
  opts?: SendOpts & { duration?: number },
): Promise<TgResult<SentFile>> {
  if (!VOICE_MIME.test(file.mime)) {
    return Promise.resolve(local("unsupported voice format: use OGG (OPUS), MP3 or M4A"));
  }
  const extra: UploadFields = {};
  if (opts?.duration) extra.duration = opts.duration;
  return sendOne(token, "sendVoice", "voice", chatId, file, opts, extra);
}

export type AlbumItem = {
  kind: "photo" | "video" | "document";
  file: Omit<UploadFile, "field">;
  caption?: string;
};

// 2..10 items; caption on the first item only. Documents only group with
// documents (Telegram rule), photos and videos mix.
export async function sendMediaGroupFiles(
  token: string,
  chatId: string,
  items: AlbumItem[],
  opts?: Pick<SendOpts, "silent" | "protect" | "businessConnectionId">,
): Promise<TgResult<SentAlbum>> {
  if (items.length < 2 || items.length > 10) return local("album needs 2 to 10 files");
  const docs = items.filter((i) => i.kind === "document").length;
  if (docs !== 0 && docs !== items.length) {
    return local("an album of documents cannot be mixed with pictures or videos");
  }
  if (items.slice(1).some((i) => i.caption)) {
    return local("only the first file of an album can carry a caption");
  }
  if (items[0].caption && items[0].caption.length > CAPTION_MAX) {
    return local(`too long: caption ${CAPTION_MAX}`);
  }
  const media = items.map((it, i) => ({
    type: it.kind,
    media: `attach://f${i}`,
    ...(i === 0 && it.caption ? { caption: it.caption } : {}),
  }));
  const fields: UploadFields = { ...commonFields(chatId, opts), media: JSON.stringify(media) };
  const r = await upload<RawMessage[]>(
    token,
    "sendMediaGroup",
    fields,
    items.map((it, i) => ({ file: { ...it.file, field: `f${i}` }, kind: it.kind })),
    60_000,
  );
  if (!r.ok) return r;
  const list = Array.isArray(r.result) ? r.result : [];
  return {
    ok: true,
    result: {
      messageIds: list.map((m) => String(m.message_id)),
      chatId: String(list[0]?.chat?.id ?? chatId),
    },
  };
}
