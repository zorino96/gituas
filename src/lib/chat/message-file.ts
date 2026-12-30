// What a file a customer sent contains: a voice note's words, a picture or sticker itself, a video's speech, a document's text.
//
// The AI apps (/mcp read_message_file) see a customer's file only as a mark ("[audio]", "[image]", an empty Instagram message), and they
// cannot open a link. This module reads the file for them, by the message id the conversation reader returned, and nothing else:
//   - A message Gituas stored (every WhatsApp message, every Instagram / Messenger voice note): found by its row id or its platform id,
//     only among the stores of the caller's own workspace. Its file is the one on the row: our stored copy (an address on our own storage,
//     checked by inboxMedia), a Meta CDN voice-note url (checked by metaMediaUrl) or a kept WhatsApp media id fetched with the store's own token.
//   - An Instagram / Messenger message Gituas did not store (a picture, video, sticker or file): read live from Meta with the workspace's own
//     token, which only sees the workspace's own inbox; every address Meta gives back must be Meta's CDN before it is fetched.
// No address ever comes from the caller. A voice note's words are stored on the row ("[audio] words") once heard, like voice-note.ts does, and
// are charged like it ("note", given back when nothing could be heard). Text inside a file is the customer's: the caller marks it untrusted.
import sharp from "sharp";
import { bookUnheard, settleNote } from "@/lib/ai/note-cost";
import { severalAccounts } from "@/lib/chat/tools/each-account";
import { chatMiss, type ChatMiss } from "@/lib/merchant/types";
import { withAccounts } from "@/lib/oauth/account-scope";
import { chargeRender, refundRender } from "@/lib/ai/render-spend";
import { takeMonthly } from "@/lib/ai/slots";
import { storedWords, UNPAID_SPEECH_PER_MONTH } from "@/lib/chat/voice-read";
import { db } from "@/lib/db";
import { metaMediaUrl } from "@/lib/meta-cdn";
import { FB_V, loadFbCred } from "@/lib/publishers/facebook";
import { getIgCred, V as IG_V } from "@/lib/publishers/instagram";
import { downloadVoiceOf, voiceContent, voiceSourceOf } from "@/lib/shop/voice-note";
import { STT_MAX_BYTES, readAudio } from "@/lib/voice/stt";
import { inboxMedia, WA_MEDIA_CAPS } from "@/lib/whatsapp/media";
import { mediaToken } from "@/lib/whatsapp/webhook";
import { isOutsideShop } from "@/lib/workspace/outside";

const MB = 1024 * 1024;
/** A picture is sent to the AI app as it is up to this size (when its type is one the apps show); bigger ones are shrunk first. */
export const IMAGE_SEND_MAX = 1 * MB;
/** The most bytes of a picture that are fetched at all. */
export const IMAGE_FETCH_MAX = 8 * MB;
/** The longest side of a shrunk picture. */
const IMAGE_SIDE = 1568;
/** The most characters of a document's text that are returned. */
export const DOC_TEXT_MAX = 8_000;
const SHOWN_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
/** Ids are the platform's own message ids or our row ids: letters, digits and a few signs; never a path or an address. */
const ID_RE = /^[\w\-=+/.:]{1,200}$/;

export type FilePlatform = "FB" | "IG" | "WA";
const PROVIDER: Record<FilePlatform, "META_FACEBOOK" | "META_INSTAGRAM" | "WHATSAPP"> = { FB: "META_FACEBOOK", IG: "META_INSTAGRAM", WA: "WHATSAPP" };
const SHORT: Record<string, FilePlatform> = { META_FACEBOOK: "FB", META_INSTAGRAM: "IG", WHATSAPP: "WA" };

export type FileKind = "voice_note" | "picture" | "sticker" | "video" | "document" | "none";

export interface MessageFile {
  platform: FilePlatform;
  type: FileKind;
  /** full = everything in the file was read; partial = some of it; none = nothing could be read (the reason is in `note`). */
  read: "full" | "partial" | "none";
  /** A voice note's (or a video's) speech, as heard. */
  transcript?: string;
  /** A document's own text, cut to DOC_TEXT_MAX characters. */
  text?: string;
  /** Facts about the file when they are known. */
  file?: { name?: string; mime?: string; size_bytes?: number };
  /** A caption the customer wrote with the file. */
  caption?: string;
  /** One plain sentence about what was and was not read. */
  note: string;
  /** The picture itself (or a video's preview frame), for the AI app to see. */
  image?: { data: string; mimeType: string };
}

export type FileResult = { ok: true; file: MessageFile } | { ok: false; reason: string };

const refusal = (reason: string): FileResult => ({ ok: false, reason });
const NOT_FOUND = "This workspace has no message with that id. Use a message id exactly as the opened conversation returned it, with its platform.";

// ---------------------------------------------------------------------------------------------------------------------
// Bytes

/** A response body; "big" as soon as it passes `cap` bytes (a huge file is never held in memory); null when it is empty. */
async function readCapped(res: Response, cap: number): Promise<Buffer | "big" | null> {
  if (!res.body) {
    const b = Buffer.from(await res.arrayBuffer());
    return b.length > cap ? "big" : b.length ? b : null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      return "big";
    }
    chunks.push(value);
  }
  return total ? Buffer.concat(chunks) : null;
}

type Fetched = { bytes: Buffer; mime: string } | { tooBig: true } | null;

/** One file from an address already checked by the caller (our storage or Meta's CDN). */
async function fetchFile(url: string, cap: number): Promise<Fetched> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  if (!res.ok) return null;
  const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (Number(res.headers.get("content-length") ?? 0) > cap) return { tooBig: true };
  const bytes = await readCapped(res, cap);
  return bytes === "big" ? { tooBig: true } : bytes ? { bytes, mime } : null;
}

/** A picture as the AI apps take it: as it is when small and of a shown type, otherwise shrunk to a JPEG (a sticker to a PNG). Null when it cannot be read. */
export async function pictureFor(bytes: Buffer, mime: string, sticker = false): Promise<{ data: string; mimeType: string } | null> {
  if (bytes.length <= IMAGE_SEND_MAX && SHOWN_TYPES.has(mime)) return { data: bytes.toString("base64"), mimeType: mime };
  try {
    const img = sharp(bytes, { limitInputPixels: 50_000_000 }).rotate().resize({ width: IMAGE_SIDE, height: IMAGE_SIDE, fit: "inside", withoutEnlargement: true });
    const out = sticker ? await img.png().toBuffer() : await img.jpeg({ quality: 80 }).toBuffer();
    if (out.length > IMAGE_SEND_MAX * 2) return null;
    return { data: out.toString("base64"), mimeType: sticker ? "image/png" : "image/jpeg" };
  } catch {
    return null;
  }
}

/** Speech to text, charged like a voice note and given back when nothing was heard. "nocredit" = the AI allowance cannot cover it. */
async function hear(tenantId: string, audio: Buffer, mime: string): Promise<string | "nocredit" | null> {
  const charge = await chargeRender(tenantId, "note");
  if (!charge.ok) return "nocredit";
  if (!charge.charged && !(await takeMonthly(tenantId, "file_speech_month", UNPAID_SPEECH_PER_MONTH))) return "nocredit";
  const outside = await isOutsideShop(tenantId);
  const { heard: t, unheardUsd } = await readAudio(audio, mime, process.env, { outside }).catch(() => ({ heard: null, unheardUsd: 0 }));
  const words = t?.text?.trim();
  if (!words) {
    // The note's price goes back, but what the tries without words were paid stays in the books.
    if (charge.charged) {
      await refundRender(tenantId, "note");
      void bookUnheard(tenantId, unheardUsd);
    }
    return null;
  }
  if (charge.charged) void settleNote(tenantId, t!.costUsd);
  return words;
}

const NO_CREDIT = "The AI allowance of this workspace cannot cover the speech-to-text now, so it was not read.";

// ---------------------------------------------------------------------------------------------------------------------
// One kind of file → what it contains

async function readPicture(base: Omit<MessageFile, "read" | "note">, got: Fetched, sticker: boolean): Promise<MessageFile> {
  if (!got) return { ...base, read: "none", note: "The picture could not be fetched (it may have expired)." };
  if ("tooBig" in got) return { ...base, read: "none", note: `The picture is larger than ${IMAGE_FETCH_MAX / MB} MB, so it was not read.` };
  const image = await pictureFor(got.bytes, got.mime, sticker);
  if (!image) return { ...base, file: { ...base.file, mime: got.mime, size_bytes: got.bytes.length }, read: "none", note: "The picture could not be opened." };
  return { ...base, file: { ...base.file, mime: base.file?.mime ?? got.mime, size_bytes: got.bytes.length }, read: "full", image, note: `The ${sticker ? "sticker" : "picture"} is attached as an image.` };
}

async function readVideo(tenantId: string, base: Omit<MessageFile, "read" | "note">, got: Fetched, preview: { data: string; mimeType: string } | null): Promise<MessageFile> {
  const extra = preview ? { image: preview } : {};
  const seen = preview ? " Its preview picture is attached as an image." : "";
  if (!got) return { ...base, ...extra, read: preview ? "partial" : "none", note: `The video could not be fetched (it may have expired).${seen}` };
  if ("tooBig" in got) return { ...base, ...extra, read: preview ? "partial" : "none", note: `The video is larger than the ${STT_MAX_BYTES / MB} MB the speech-to-text reads, so its sound was not read; its pictures cannot be read.${seen}` };
  const file = { ...base.file, mime: base.file?.mime ?? got.mime, size_bytes: got.bytes.length };
  const words = await hear(tenantId, got.bytes, got.mime || "video/mp4");
  if (words === "nocredit") return { ...base, ...extra, file, read: preview ? "partial" : "none", note: `${NO_CREDIT}${seen}` };
  if (!words) return { ...base, ...extra, file, read: preview ? "partial" : "none", note: `No speech could be heard in the video; its pictures cannot be read.${seen}` };
  return { ...base, ...extra, file, transcript: words, read: "partial", note: `The speech in the video was read; its pictures cannot be read.${seen}` };
}

async function readDocument(base: Omit<MessageFile, "read" | "note">, got: Fetched | "skip"): Promise<MessageFile> {
  const mime = base.file?.mime ?? (got && got !== "skip" && !("tooBig" in got) ? got.mime : undefined);
  if (got === "skip" || mime !== "text/plain") {
    return { ...base, read: "none", note: "The document's content cannot be read here (only plain-text files are); its name, type and size are given when known." };
  }
  if (!got) return { ...base, read: "none", note: "The document could not be fetched (it may have expired)." };
  if ("tooBig" in got) return { ...base, read: "none", note: "The document is too large to read." };
  const all = got.bytes.toString("utf8");
  const text = all.slice(0, DOC_TEXT_MAX);
  return { ...base, file: { ...base.file, size_bytes: got.bytes.length }, text, read: all.length > text.length ? "partial" : "full", note: all.length > text.length ? `The first ${DOC_TEXT_MAX} characters of the document are given.` : "The document's text is given." };
}

// ---------------------------------------------------------------------------------------------------------------------
// A message Gituas stored

type Row = { id: string; storeId: string; platform: string; content: string | null; audioUrl: string | null; externalMessageId: string | null };

async function readStoredVoice(tenantId: string, row: Row, platform: FilePlatform): Promise<MessageFile> {
  const base = { platform, type: "voice_note" as const };
  const words = storedWords(row.content);
  if (words) return { ...base, transcript: words, read: "full", note: "The voice note's words (heard when it arrived)." };
  const src = voiceSourceOf(row.audioUrl);
  if (!src) return { ...base, read: "none", note: "The voice note's audio was not kept, so it cannot be heard." };
  const got = await downloadVoiceOf(row.storeId, src).catch(() => null);
  if (!got) return { ...base, read: "none", note: `The voice note could not be fetched: it may have expired, or it is longer than the ${STT_MAX_BYTES / MB} MB the speech-to-text reads.` };
  const heard = await hear(tenantId, got.audio, got.mime);
  if (heard === "nocredit") return { ...base, read: "none", note: NO_CREDIT };
  if (!heard) return { ...base, read: "none", note: "No words could be heard in the voice note." };
  // Stored once, the way voice-note.ts stores it: the next read, the inbox and the shop's AI all have the words.
  await db.conversationMessage.updateMany({ where: { id: row.id, storeId: row.storeId }, data: { content: voiceContent(heard) } }).catch(() => undefined);
  return { ...base, transcript: heard, read: "full", note: "The voice note's words." };
}

async function readStored(tenantId: string, row: Row): Promise<MessageFile | null> {
  const platform = SHORT[row.platform] ?? "WA";
  const token = mediaToken(row.content ?? "");
  if (row.content?.startsWith("[audio]") || token?.type === "audio") return readStoredVoice(tenantId, row, platform);
  if (!token || !["image", "sticker", "video", "document"].includes(token.type)) return null;
  const kind = token.type as "image" | "sticker" | "video" | "document";
  const type: FileKind = kind === "image" ? "picture" : kind;
  const base = { platform, type, ...(token.caption ? { caption: token.caption } : {}) };
  // Only our own stored copy of this very message (an https address on our storage); never anything else.
  const kept = inboxMedia(row.content, row.audioUrl);
  if (!kept) return { ...base, read: "none", note: "The file was not kept by Gituas (too large, a type that is not kept, or it had expired), so it cannot be read." };
  if (kind === "document") {
    const isText = /\.txt(\?|$)/i.test(kept.url);
    return readDocument({ ...base, file: { mime: isText ? "text/plain" : undefined } }, isText ? await fetchFile(kept.url, WA_MEDIA_CAPS.document).catch(() => null) : "skip");
  }
  if (kind === "video") return readVideo(tenantId, base, await fetchFile(kept.url, STT_MAX_BYTES).catch(() => null), null);
  return readPicture(base, await fetchFile(kept.url, Math.min(IMAGE_FETCH_MAX, WA_MEDIA_CAPS[kind])).catch(() => null), kind === "sticker");
}

// ---------------------------------------------------------------------------------------------------------------------
// An Instagram / Messenger message read live from Meta

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const s = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

export interface MetaAttachment {
  kind: "image" | "video" | "audio" | "file" | "sticker";
  url?: string;
  preview?: string;
  mime?: string;
  name?: string;
  size?: number;
}

/** Meta's message → its attachments (Messenger and Instagram name the fields alike: image_data, video_data, file_url, and a top-level sticker). */
export function attachmentsOf(body: unknown): MetaAttachment[] {
  const b = obj(body);
  const out: MetaAttachment[] = [];
  for (const a of Array.isArray(obj(b.attachments).data) ? (obj(b.attachments).data as unknown[]) : []) {
    const x = obj(a);
    const mime = s(x.mime_type)?.toLowerCase();
    const name = s(x.name);
    const size = typeof x.size === "number" ? x.size : undefined;
    const img = obj(x.image_data);
    const vid = obj(x.video_data);
    const aud = obj(x.audio_data);
    const fileUrl = s(x.file_url) ?? s(obj(x.payload).url);
    if (s(img.url)) out.push({ kind: x.render_as_sticker === true ? "sticker" : "image", url: s(img.url), preview: s(img.preview_url), mime, name, size });
    else if (s(vid.url)) out.push({ kind: "video", url: s(vid.url), preview: s(vid.preview_url), mime, name, size });
    else if (s(aud.url)) out.push({ kind: "audio", url: s(aud.url), mime, name, size });
    else if (fileUrl) out.push({ kind: mime?.startsWith("audio/") ? "audio" : mime?.startsWith("video/") ? "video" : mime?.startsWith("image/") ? "image" : "file", url: fileUrl, mime, name, size });
  }
  const sticker = s(b.sticker) ?? s(obj(b.sticker).url);
  if (!out.length && sticker) out.push({ kind: "sticker", url: sticker });
  return out;
}

const FIELDS_FULL = "id,attachments{id,mime_type,name,size,file_url,image_data,video_data},sticker";
const FIELDS_PLAIN = "id,attachments,sticker";

/** The message from Meta with the workspace's own token for that platform. "none" = the platform is not connected; else why not ("gone" = this account does not have it). */
export async function metaMessage(tenantId: string, platform: "FB" | "IG", mid: string): Promise<Obj | "none" | ChatMiss> {
  const cred = platform === "IG" ? await getIgCred(tenantId) : await loadFbCred(tenantId);
  if (!cred) return "none";
  const base = platform === "IG" ? IG_V : FB_V;
  const t = encodeURIComponent(cred.token);
  for (const fields of [FIELDS_FULL, FIELDS_PLAIN]) {
    const res = await fetch(`${base}/${encodeURIComponent(mid)}?fields=${encodeURIComponent(fields)}&access_token=${t}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res) return "failed";
    const body = await res.json().catch(() => null);
    if (res.ok && body) return obj(body);
    const miss = chatMiss(res.status, body);
    if (miss !== "gone") return miss;
  }
  return "gone";
}

/** The same, and when the account in use does not have the message the workspace's other accounts on that platform are asked. */
async function metaMessageOfAny(tenantId: string, platform: "FB" | "IG", mid: string): Promise<Obj | "none" | ChatMiss> {
  const first = await metaMessage(tenantId, platform, mid);
  if (first !== "gone" && first !== "none") return first;
  const provider = platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK";
  for (const account of (await severalAccounts(tenantId, provider)) ?? []) {
    const other = await withAccounts({ [provider]: account.id }, () => metaMessage(tenantId, platform, mid));
    if (typeof other !== "string" || other === "slow") return other;
  }
  return first;
}

async function readLive(tenantId: string, platform: "FB" | "IG", mid: string): Promise<FileResult> {
  const msg = await metaMessageOfAny(tenantId, platform, mid);
  if (msg === "none") return refusal(`No ${platform === "IG" ? "Instagram account" : "Facebook Page"} is connected to this workspace.`);
  const name = platform === "IG" ? "Instagram" : "Facebook";
  if (msg === "slow") return refusal(`${name} asked to slow down (rate limit), so the file could not be read. Try again in a few minutes.`);
  if (msg === "expired") return refusal(`${name} says its connection is no longer valid: reconnect ${name}, then try again.`);
  if (msg === "failed") return refusal("Meta did not answer, so the file could not be read. Try again in a moment.");
  if (typeof msg === "string") return refusal(NOT_FOUND);
  const att = attachmentsOf(msg)[0];
  if (!att) return { ok: true, file: { platform, type: "none", read: "none", note: "This message carries no file Gituas can read (it may be text, a shared post, a story reply or a reaction)." } };
  // Every address Meta gives back is fetched only when it is Meta's own CDN.
  const safe = (u?: string) => (u && metaMediaUrl(u) ? u : undefined);
  const url = safe(att.url);
  const file = { ...(att.name ? { name: att.name } : {}), ...(att.mime ? { mime: att.mime } : {}), ...(att.size !== undefined ? { size_bytes: att.size } : {}) };
  const withFile = Object.keys(file).length ? { file } : {};
  if (att.kind === "audio") {
    const base = { platform, type: "voice_note" as const, ...withFile };
    if (!url) return { ok: true, file: { ...base, read: "none", note: "The voice note's audio could not be fetched." } };
    const got = await fetchFile(url, STT_MAX_BYTES).catch(() => null);
    if (!got || "tooBig" in got) return { ok: true, file: { ...base, read: "none", note: got ? `The voice note is longer than the ${STT_MAX_BYTES / MB} MB the speech-to-text reads.` : "The voice note could not be fetched (it may have expired)." } };
    const heard = await hear(tenantId, got.bytes, got.mime || "audio/mp4");
    if (heard === "nocredit") return { ok: true, file: { ...base, read: "none", note: NO_CREDIT } };
    return { ok: true, file: heard ? { ...base, transcript: heard, read: "full", note: "The voice note's words." } : { ...base, read: "none", note: "No words could be heard in the voice note." } };
  }
  if (att.kind === "image" || att.kind === "sticker") {
    const base = { platform, type: (att.kind === "image" ? "picture" : "sticker") as FileKind, ...withFile };
    return { ok: true, file: await readPicture(base, url ? await fetchFile(url, IMAGE_FETCH_MAX).catch(() => null) : null, att.kind === "sticker") };
  }
  if (att.kind === "video") {
    const previewUrl = safe(att.preview);
    const pv = previewUrl ? await fetchFile(previewUrl, IMAGE_FETCH_MAX).catch(() => null) : null;
    const preview = pv && !("tooBig" in pv) ? await pictureFor(pv.bytes, pv.mime) : null;
    return { ok: true, file: await readVideo(tenantId, { platform, type: "video", ...withFile }, url ? await fetchFile(url, STT_MAX_BYTES).catch(() => null) : null, preview) };
  }
  const isText = att.mime === "text/plain";
  return { ok: true, file: await readDocument({ platform, type: "document", ...withFile }, isText && url ? await fetchFile(url, WA_MEDIA_CAPS.document).catch(() => null) : "skip") };
}

// ---------------------------------------------------------------------------------------------------------------------

/**
 * What the file of one message contains. `id` is a message id as the opened conversation gave it (our row id for WhatsApp, Meta's message id
 * for Instagram and Messenger); `platform` narrows it. Only messages of `tenantId`'s own stores and accounts are read. Never throws.
 */
export async function readMessageFile(tenantId: string, id: string, platform?: FilePlatform): Promise<FileResult> {
  // A letter or digit is required: an id of dots alone ("..") would climb out of the Graph object path in readLive.
  if (!ID_RE.test(id) || !/[A-Za-z0-9]/.test(id)) return refusal(NOT_FOUND);
  try {
    const row = await db.conversationMessage.findFirst({
      where: { store: { tenantId }, OR: [{ id }, { externalMessageId: id }], ...(platform ? { platform: PROVIDER[platform] } : {}) },
      select: { id: true, storeId: true, platform: true, content: true, audioUrl: true, externalMessageId: true },
      orderBy: { createdAt: "desc" },
    });
    if (row?.storeId) {
      const stored = await readStored(tenantId, { ...row, storeId: row.storeId });
      if (stored) return { ok: true, file: stored };
      // A stored Instagram / Messenger message with no file of its own on the row (a picture the webhook does not keep): ask Meta.
      const p = SHORT[row.platform];
      if ((p === "FB" || p === "IG") && row.externalMessageId) return readLive(tenantId, p, row.externalMessageId);
      return { ok: true, file: { platform: p ?? "WA", type: "none", read: "none", note: "This message carries no file." } };
    }
    if (platform === "FB" || platform === "IG") return readLive(tenantId, platform, id);
    return refusal(NOT_FOUND);
  } catch (e) {
    console.error("[message-file]", e instanceof Error ? e.message : "failed");
    return refusal("The file could not be read right now. Try again in a moment.");
  }
}
