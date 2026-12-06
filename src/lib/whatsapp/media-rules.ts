// The pure rules for a picture or video sent to a WhatsApp buyer (G-7): types, sizes, caption, message body. No database or network, so
// the browser can import them too (the attach button checks the size before uploading). The sending itself is in media-send.ts.
//
// WhatsApp's limits (Cloud API, image and video messages): image JPEG/PNG/WebP up to 5 MB, video MP4 or 3GPP up to 16 MB (H.264 + AAC),
// caption up to 1024 characters. The file goes as a link (our public storage address), like the product photos the bot already sends.

const MB = 1024 * 1024;

export type WaSendKind = "image" | "video";

/** WhatsApp's caption limit for an image or video message. */
export const WA_CAPTION_MAX = 1024;

const TYPES: Record<string, WaSendKind> = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "video/mp4": "video",
  "video/3gpp": "video",
};

/** The biggest file, in MB, WhatsApp takes for this kind. */
export function waMaxMb(kind: WaSendKind): number {
  return kind === "image" ? 5 : 16;
}

export type WaMediaCheck = { ok: true; kind: WaSendKind } | { ok: false; reason: "type" | "too_big"; maxMb?: number };

/** Is this stored file a type WhatsApp takes, and small enough? `contentType` as stored (";charset" style parameters are ignored). */
export function checkWaMedia(contentType: string, size: number): WaMediaCheck {
  const kind = TYPES[contentType.split(";")[0].trim().toLowerCase()];
  if (!kind) return { ok: false, reason: "type" };
  const maxMb = waMaxMb(kind);
  if (!Number.isFinite(size) || size <= 0 || size > maxMb * MB) return { ok: false, reason: "too_big", maxMb };
  return { ok: true, kind };
}

/** The caption as it will go out: trimmed, no empty string; null when it is too long (nothing is cut silently). */
export function cleanWaCaption(raw: string | null | undefined): { ok: true; caption: string } | { ok: false } {
  const caption = (raw ?? "").trim();
  return [...caption].length > WA_CAPTION_MAX ? { ok: false } : { ok: true, caption };
}

/** The message body of the Cloud API: `{type:"image", image:{link, caption?}}`. */
export function waMediaBody(kind: WaSendKind, url: string, caption: string): Record<string, unknown> {
  return { type: kind, [kind]: { link: url, ...(caption ? { caption } : {}) } };
}

/** What the chat stores for the message, in the same shape as a buyer's media message: "[image]" or "[image] caption". */
export function waMediaLogText(kind: WaSendKind, caption: string): string {
  return caption ? `[${kind}] ${caption}` : `[${kind}]`;
}
