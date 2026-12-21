// A buyer's photo, video or document on Telegram -> a copy in our own storage (the Telegram twin of storeWaMedia).
// Telegram file ids stay valid, but the download link lives about an hour, so the file is fetched when the
// message arrives and kept under tg-in/<store>/…; its address goes in the row's `audioUrl` column and the
// inbox shows it. Nothing here sends anything, spends credits or reads the file with AI.
import { db } from "@/lib/db";
import { isStorageHost, put } from "@/lib/storage";
import { keptExtension, looksLike } from "@/lib/whatsapp/media";
import { fileUrl, getFileInfo } from "./api";
import { tgTokenFor } from "./account";

const MB = 1024 * 1024;
/** The most bytes kept per type; Telegram's own download limit is 20 MB. */
export const TG_MEDIA_CAPS = { image: 5 * MB, document: 15 * MB, video: 20 * MB } as const;
const TG_HARD_CAP = 20 * MB;
/** Lookup + download together may take this long (the webhook's background work has 60 s). */
export const TG_MEDIA_BUDGET_MS = 40_000;

export type TgMediaRef = { type: "image" | "document" | "video"; fileId: string; mime: string | null; name?: string | null; size?: number | null };

/** Photos arrive without a mime: Telegram re-encodes them as JPEG. */
const mimeOf = (ref: TgMediaRef): string =>
  !ref.mime && ref.type !== "document" ? (ref.type === "image" ? "image/jpeg" : "video/mp4") : (ref.mime ?? "").split(";")[0].trim().toLowerCase();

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

/** The file from Telegram: getFile, then the download link. Null when too big, not a kept type, or not what its mime claims. */
export async function downloadTgMedia(token: string, ref: TgMediaRef): Promise<{ bytes: Uint8Array; mime: string; ext: string } | null> {
  const cap = Math.min(TG_MEDIA_CAPS[ref.type], TG_HARD_CAP);
  const mime = mimeOf(ref);
  const ext = keptExtension(ref.type, mime);
  if (!ext) return null;
  const info = await getFileInfo(token, ref.fileId);
  if (!info.ok || (info.result.size ?? 0) > cap) return null;
  const res = await fetch(fileUrl(token, info.result.path), { signal: AbortSignal.timeout(25_000) });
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

/** Keep the file of a stored Telegram message and put its address on the row. Never throws; the message simply stays "[photo]" when the file is not kept. */
export async function storeTgMedia(messageId: string, storeId: string, media: TgMediaRef): Promise<void> {
  const run = async (): Promise<void> => {
    const store = await db.store.findUnique({ where: { id: storeId }, select: { tenantId: true, tgBotId: true } });
    if (!store) return;
    const token = await tgTokenFor(store);
    if (!token) return;
    const got = await downloadTgMedia(token, media);
    if (!got) return;
    const saved = await put(`tg-in/${storeId}/${messageId}.${got.ext}`, got.bytes, { access: "public", contentType: got.mime, addRandomSuffix: true });
    if (!isStorageHost(new URL(saved.url).hostname)) return;
    await db.conversationMessage.updateMany({ where: { id: messageId, storeId }, data: { audioUrl: saved.url } });
  };
  await within(
    run().catch((e) => {
      console.error("[telegram-media]", e instanceof Error ? e.message : "failed");
    }),
    TG_MEDIA_BUDGET_MS,
    undefined,
  );
}
