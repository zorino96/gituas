// Pictures, videos, audio and files in an Instagram DM or a Messenger message (G-6). Pure rules and request bodies;
// the calls themselves are in instagram-engage.ts (sendInstagramDMMedia) and facebook-engage.ts (sendMessengerMedia).
//
// Meta's limits (Instagram API with Instagram Login, messaging API; Messenger Send API):
//   Instagram  image png/jpeg 8 MB | video mp4, ogg, avi, mov, webm 25 MB | audio aac, m4a, wav, mp4 25 MB | file pdf 25 MB
//   Messenger  one attachment of image, video, audio or file, 25 MB
// Neither platform takes a caption on an attachment: a text goes as a second message.

export type DmPlatform = "IG" | "FB";
export type DmMediaKind = "image" | "video" | "audio" | "file";

const MB = 1024 * 1024;

const IG_TYPES: Record<string, DmMediaKind> = {
  "image/jpeg": "image",
  "image/png": "image",
  "video/mp4": "video",
  "video/ogg": "video",
  "video/x-msvideo": "video",
  "video/avi": "video",
  "video/quicktime": "video",
  "video/webm": "video",
  "audio/aac": "audio",
  "audio/x-m4a": "audio",
  "audio/m4a": "audio",
  "audio/mp4": "audio",
  "audio/wav": "audio",
  "audio/x-wav": "audio",
  "audio/wave": "audio",
  "application/pdf": "file",
};

// Messenger: the same, plus GIF pictures (its docs list gif/jpg/png for images).
const FB_TYPES: Record<string, DmMediaKind> = { ...IG_TYPES, "image/gif": "image" };

/** The biggest file, in MB, one attachment of this kind may be on this platform. */
export function dmMaxMb(platform: DmPlatform, kind: DmMediaKind): number {
  return platform === "IG" && kind === "image" ? 8 : 25;
}

export type DmMediaCheck = { ok: true; kind: DmMediaKind } | { ok: false; reason: "type" | "too_big"; maxMb?: number };

/** Before anything is sent: is this file a type the platform takes, and small enough? `contentType` as stored (parameters like ";charset" are ignored). */
export function checkDmMedia(platform: DmPlatform, contentType: string, size: number): DmMediaCheck {
  const type = contentType.split(";")[0].trim().toLowerCase();
  const kind = (platform === "IG" ? IG_TYPES : FB_TYPES)[type];
  if (!kind) return { ok: false, reason: "type" };
  const maxMb = dmMaxMb(platform, kind);
  if (!Number.isFinite(size) || size <= 0 || size > maxMb * MB) return { ok: false, reason: "too_big", maxMb };
  return { ok: true, kind };
}

/** The attachment object of the Send API. Same shape for Instagram and Messenger. */
export function dmAttachment(kind: DmMediaKind, url: string): { type: DmMediaKind; payload: { url: string } } {
  return { type: kind, payload: { url } };
}

/** The JSON body for one attachment to one person (the token is added by the caller). */
export function dmMediaBody(platform: DmPlatform, recipientId: string, kind: DmMediaKind, url: string): Record<string, unknown> {
  const message = { attachment: dmAttachment(kind, url) };
  return platform === "FB" ? { recipient: { id: recipientId }, messaging_type: "RESPONSE", message } : { recipient: { id: recipientId }, message };
}

/** Instagram only: one of the account's own published posts sent into the chat as a card. */
export function igMediaShareBody(recipientId: string, postId: string): Record<string, unknown> {
  return { recipient: { id: recipientId }, message: { attachment: { type: "MEDIA_SHARE", payload: { id: postId } } } };
}

/** Meta's 24-hour-window refusal, as it reads in the error text of a failed send. */
export function isWindowError(text: string): boolean {
  return /outside of allowed window|24-hour|24 hours|not be delivered|2534022/i.test(text);
}
