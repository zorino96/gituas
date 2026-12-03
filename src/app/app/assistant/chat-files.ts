// Which files the chat takes, and how the tray of waiting files changes. Pure, so it is tested in node (tests/chat/ui-files.test.ts).

import type { ChatAttachment } from "@/lib/chat/types";

export const MB = 1024 * 1024;
export const MAX_FILES = 6;
export const MAX_BYTES = 40 * MB;
export const IMAGES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export const VIDEOS: Record<string, string> = { "video/mp4": "mp4", "video/quicktime": "mov" };
export const DOCS: Record<string, string> = { "application/pdf": "pdf", "text/plain": "txt" };
export const DOC_MAX_BYTES = 12 * MB;
export const ACCEPT = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime,application/pdf,text/plain";

/** A PDF or text file by its type, or by its name when the browser leaves the type empty (some do for .txt). */
export function docType(file: Pick<File, "type" | "name">): string | null {
  if (DOCS[file.type]) return file.type;
  if (!file.type && /\.pdf$/i.test(file.name)) return "application/pdf";
  if (!file.type && /\.txt$/i.test(file.name)) return "text/plain";
  return null;
}

/** Magic bytes: a PDF starts with "%PDF-"; a text file has no NUL byte and no "MZ"/"<" start of a program or page. */
export function looksLikeDoc(type: string, head: Uint8Array): boolean {
  if (type === "application/pdf") return head.length >= 5 && String.fromCharCode(...head.slice(0, 5)) === "%PDF-";
  if (type !== "text/plain") return false;
  if (head.includes(0)) return false;
  const start = String.fromCharCode(...head.slice(0, 16)).replace(/^\uFEFF/, "").trimStart().toLowerCase();
  return !(start.startsWith("mz") || start.startsWith("<") || start.startsWith("%pdf") || start.startsWith("\x7felf"));
}

/** What each entry of the phone's attach sheet asks the system for. Desktop keeps the one plain picker (ACCEPT). */
export const SOURCES = {
  photo: { accept: "image/*", capture: "environment" },
  video: { accept: "video/*", capture: "environment" },
  gallery: { accept: "image/*,video/*", capture: undefined },
  files: { accept: `${ACCEPT},image/heic,image/heif,.pdf,.txt`, capture: undefined },
} as const;
export type Source = keyof typeof SOURCES;

/** An iPhone picture (HEIC/HEIF). Some browsers leave the type empty, so the name is checked too. */
export const isHeic = (file: Pick<File, "type" | "name">): boolean =>
  /^image\/hei[cf]$/i.test(file.type) || (!file.type && /\.hei[cf]$/i.test(file.name));

export const isUploadable = (file: Pick<File, "type">): boolean => !!IMAGES[file.type] || !!VIDEOS[file.type];

/**
 * The files a paste turns into attachments. A paste that carries text as well (cells copied from a sheet, text copied from a
 * document, both of which often bring a picture of themselves along) is a paste of that text: the box takes it and no file is
 * made. A picture alone (a screenshot) has no text and becomes an attachment.
 */
export function pastedFiles<T extends Pick<File, "type">>(files: T[], text: string): T[] {
  return text.trim() ? [] : files.filter(isUploadable);
}

/** A file put in the tray: never past the limit, never twice (the same stored file is not listed again). */
export function addToTray(list: ChatAttachment[], file: ChatAttachment, max = MAX_FILES): ChatAttachment[] {
  if (list.length >= max || list.some((f) => f.id === file.id || f.pathname === file.pathname)) return list;
  return [...list, file];
}

/** Whether one more file may start uploading: the ones in the tray and the ones still on their way both hold a place. */
export const hasRoom = (inTray: number, onTheWay: number, max = MAX_FILES): boolean => inTray + onTheWay < max;
