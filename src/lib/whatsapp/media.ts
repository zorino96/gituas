// A buyer's photo, video, document or sticker on WhatsApp → a copy in our own storage.
//
// WhatsApp hands out a media id that expires (30 days) and a download link that lives minutes, so the
// file is fetched when the message arrives and kept under wa-in/<store>/…; the stored address goes in the
// message row's `audioUrl` column (an old, otherwise unused column: it holds the address of whatever file
// the message carries, voice notes excepted, which are only transcribed) and the inbox shows it.
//
// Nothing here sends anything to the buyer, spends credits or reads the file with AI: it only keeps it.
import { db } from "@/lib/db";
import { metaMediaUrl } from "@/lib/meta-cdn";
import { accountFor } from "@/lib/shop/meta-client";
import { isStorageHost, put } from "@/lib/storage";
import { WA_GRAPH } from "./cloud";
import { WA_KEPT_MEDIA, type WaKeptMedia, type WaMediaRef } from "./webhook";

const MB = 1024 * 1024;
/** The most bytes kept per type: WhatsApp's own limits are higher (documents 100 MB), but a buyer's photo of a receipt never needs that. */
export const WA_MEDIA_CAPS: Record<WaKeptMedia, number> = { image: 5 * MB, sticker: 1 * MB, video: 16 * MB, document: 15 * MB };

/** Lookup + download together may take this long (the webhook's background work has 60 s). */
export const WA_MEDIA_BUDGET_MS = 40_000;

/** Only these types are stored, each under its own extension: a file of any other type is never put on our public host. */
const KINDS: Record<string, { ext: string; types: WaKeptMedia[] }> = {
  "image/jpeg": { ext: "jpg", types: ["image"] },
  "image/png": { ext: "png", types: ["image"] },
  "image/webp": { ext: "webp", types: ["image", "sticker"] },
  "video/mp4": { ext: "mp4", types: ["video"] },
  "video/3gpp": { ext: "3gp", types: ["video"] },
  "application/pdf": { ext: "pdf", types: ["document"] },
  "application/msword": { ext: "doc", types: ["document"] },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: "docx", types: ["document"] },
  "application/vnd.ms-excel": { ext: "xls", types: ["document"] },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", types: ["document"] },
  "text/plain": { ext: "txt", types: ["document"] },
};

const bare = (mime: string | null | undefined): string => (mime ?? "").split(";")[0].trim().toLowerCase();

/** The extension a type + mime pair is stored under, or null when that file is not kept. */
export function keptExtension(type: WaKeptMedia, mime: string | null | undefined): string | null {
  const k = KINDS[bare(mime)];
  return k && k.types.includes(type) ? k.ext : null;
}

/** Does the start of the file look like what its mime claims? (A text file has no signature; every other kept type has.) */
export function looksLike(mime: string | null | undefined, b: Uint8Array): boolean {
  const m = bare(mime);
  const at = (i: number, s: string) => s.split("").every((c, j) => b[i + j] === c.charCodeAt(0));
  switch (m) {
    case "image/jpeg": return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/png": return b[0] === 0x89 && at(1, "PNG");
    case "image/webp": return at(0, "RIFF") && at(8, "WEBP");
    case "video/mp4":
    case "video/3gpp": return at(4, "ftyp");
    case "application/pdf": return at(0, "%PDF");
    case "application/msword":
    case "application/vnd.ms-excel": return b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": return b[0] === 0x50 && b[1] === 0x4b;
    case "text/plain": return !b.subarray(0, 512).includes(0);
    default: return false;
  }
}

/** Read a response body, giving up (null) as soon as it passes `cap` bytes, so a huge file is never held in memory. */
async function readCapped(res: Response, cap: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get("content-length") ?? 0) > cap) return null;
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  if (!total) return null;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The media's file from WhatsApp: two calls (the id → its download link, then the link), both with the store's token. */
export async function downloadWaMedia(token: string, ref: Pick<WaMediaRef, "type" | "id" | "mime">): Promise<{ bytes: Uint8Array; mime: string; ext: string } | null> {
  const cap = WA_MEDIA_CAPS[ref.type];
  const auth = { Authorization: `Bearer ${token}` };
  const meta = await fetch(`https://graph.facebook.com/${WA_GRAPH}/${encodeURIComponent(ref.id)}`, { headers: auth, signal: AbortSignal.timeout(10_000) });
  const info = (await meta.json().catch(() => ({}))) as { url?: string; mime_type?: string; file_size?: number };
  if (!meta.ok || !info.url || !metaMediaUrl(info.url) || (info.file_size ?? 0) > cap) return null;
  const mime = bare(info.mime_type) || bare(ref.mime);
  const ext = keptExtension(ref.type, mime);
  if (!ext) return null;
  const res = await fetch(info.url, { headers: auth, signal: AbortSignal.timeout(25_000) });
  if (!res.ok) return null;
  const bytes = await readCapped(res, cap);
  return bytes && looksLike(mime, bytes) ? { bytes, mime, ext } : null;
}

function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * Keep the file of a stored WhatsApp message and put its address on the row. Returns the address, or
 * null when the file was not kept (too big, a type we do not store, expired, storage down). Never throws
 * and never takes longer than WA_MEDIA_BUDGET_MS: a failure here must not stop the shop answering, and
 * the message simply stays "[image]" for the owner.
 */
export async function storeWaMedia(messageId: string, storeId: string, ref: WaMediaRef): Promise<string | null> {
  const run = async (): Promise<string | null> => {
    const store = await db.store.findUnique({ where: { id: storeId }, select: { tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true } });
    if (!store) return null;
    const acc = await accountFor(store, "WHATSAPP");
    if (!acc) return null;
    const got = await downloadWaMedia(acc.token, ref);
    if (!got) return null;
    const saved = await put(`wa-in/${storeId}/${messageId}.${got.ext}`, got.bytes, { access: "public", contentType: got.mime, addRandomSuffix: true });
    await db.conversationMessage.updateMany({ where: { id: messageId, storeId }, data: { audioUrl: saved.url } });
    return saved.url;
  };
  return within(
    run().catch((e) => {
      console.error("[whatsapp-media]", e instanceof Error ? e.message : "failed");
      return null;
    }),
    WA_MEDIA_BUDGET_MS,
    null,
  );
}

/** What the inbox shows for a stored message: the kept file, when the message is one of the kept types and the address is ours. */
export function inboxMedia(content: string | null, url: string | null): { type: WaKeptMedia; url: string } | null {
  if (!url) return null;
  const type = (WA_KEPT_MEDIA as readonly string[]).find((t) => (content ?? "").startsWith(`[${t}]`)) as WaKeptMedia | undefined;
  if (!type) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && isStorageHost(u.hostname) ? { type, url } : null;
  } catch {
    return null;
  }
}
