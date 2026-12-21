// What Telegram accepts for a post, checked BEFORE anything is sent. Pure: no db, no network.
// A text is never cut: a problem is a sentence the owner can act on (shorten it, or ask for splitCaption).
import {
  TG_ALBUM_MAX,
  TG_ALBUM_MIN,
  TG_CAPTION_MAX,
  TG_FILE_UPLOAD_MAX,
  TG_PHOTO_UPLOAD_MAX,
  TG_TEXT_MAX,
} from "@/lib/telegram/rules";
import { isOwnBlobUrl } from "./caption";

export type TgMediaKind = "photo" | "video" | "document";

export type TgMediaItem = {
  url: string;
  kind: TgMediaKind;
  size: number;
  mime: string;
  width?: number;
  height?: number;
  duration?: number;
};

export type TelegramProblemInput = {
  caption?: string;
  items?: TgMediaItem[];
  /** "post" (default), "album" (the owner asked for an album), "story" (never possible) or "poll". */
  surface?: "post" | "album" | "story" | "poll";
  /** The owner asked to send the media without caption and the full text as its own message. */
  splitCaption?: boolean;
  /** When set, every file must be this workspace's own storage. */
  workspaceId?: string;
};

// One album held in memory for a multipart upload: keep it bounded.
const ALBUM_UPLOAD_TOTAL = 100 * 1024 * 1024;

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

export function telegramProblem(input: TelegramProblemInput): string | null {
  const caption = input.caption ?? "";
  const items = input.items ?? [];
  const surface = input.surface ?? "post";

  if (surface === "story") return "Telegram has no stories for bots.";
  if (surface === "poll") {
    if (items.length > 0) return "A poll cannot carry pictures or files: send them as a separate post.";
    return null;
  }

  for (const it of items) {
    if (it.kind !== "photo" && it.kind !== "video" && it.kind !== "document") {
      return "Telegram takes pictures, videos and documents only: this file type is not supported.";
    }
    if (input.workspaceId && !isOwnBlobUrl(it.url, input.workspaceId)) {
      return "Only files uploaded to your own Gituas workspace can be posted.";
    }
    if (it.kind === "photo" && it.size > TG_PHOTO_UPLOAD_MAX) {
      return `A picture is at most ${mb(TG_PHOTO_UPLOAD_MAX)} on Telegram: this one is ${mb(it.size)}. Use a smaller picture.`;
    }
    if (it.kind === "video" && it.size > TG_FILE_UPLOAD_MAX) {
      return `A video is at most ${mb(TG_FILE_UPLOAD_MAX)} on Telegram: this one is ${mb(it.size)}. Use a shorter or smaller video.`;
    }
    if (it.kind === "document" && it.size > TG_FILE_UPLOAD_MAX) {
      return `A document is at most ${mb(TG_FILE_UPLOAD_MAX)} on Telegram: this one is ${mb(it.size)}.`;
    }
  }

  if (surface === "album" && items.length < TG_ALBUM_MIN) {
    return `An album needs at least ${TG_ALBUM_MIN} files.`;
  }
  if (items.length > TG_ALBUM_MAX) return `An album holds at most ${TG_ALBUM_MAX} files: you gave ${items.length}.`;
  if (items.length > 1) {
    const docs = items.filter((i) => i.kind === "document").length;
    if (docs !== 0 && docs !== items.length) return "Documents can only be grouped with documents, not with pictures or videos.";
    const total = items.reduce((n, i) => n + (i.size || 0), 0);
    if (total > ALBUM_UPLOAD_TOTAL) return `The files of an album are at most ${mb(ALBUM_UPLOAD_TOTAL)} together: these are ${mb(total)}.`;
  }

  if (items.length === 0) {
    if (caption.length > TG_TEXT_MAX) {
      return `A Telegram text is at most ${TG_TEXT_MAX} characters: this one is ${caption.length}. Shorten it.`;
    }
    return null;
  }
  if (input.splitCaption) {
    if (caption.length > TG_TEXT_MAX) {
      return `Even as its own message a Telegram text is at most ${TG_TEXT_MAX} characters: this one is ${caption.length}. Shorten it.`;
    }
    return null;
  }
  if (caption.length > TG_CAPTION_MAX) {
    return `A caption under a picture or video is at most ${TG_CAPTION_MAX} characters: this one is ${caption.length}. Shorten it, or send the text as its own message (splitCaption).`;
  }
  return null;
}
