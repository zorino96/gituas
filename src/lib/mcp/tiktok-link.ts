// What a "tiktok" personal link carries (see tools/writes.ts) and how the page reads it back. The link row is the only source: the page
// never trusts a caption, a file or a time from the address bar.
import type { LinkInfo } from "@/lib/mcp/links";
import { CAROUSEL_MAX, type PublishMedia } from "@/lib/merchant/carousel";

export interface TikTokLinkPost {
  caption: string;
  /** The picture or video (the first one, when there are several). */
  media: { url: string; pathname: string; type: "IMAGE" | "VIDEO" };
  /** Two to ten photos, in order, for a TikTok photo post (`media` is the first of them). TikTok photo posts take pictures only. */
  mediaList?: PublishMedia[];
  /** A photo post: recommended music is added (G-53); only what the AI app set, shown on the page. */
  autoAddMusic?: boolean;
  /** A video: the frame used as the cover, in milliseconds (G-54). */
  coverMs?: number;
  /** ISO time the AI app asked for (schedule_post); only shown, TikTok posts from Gituas always go out live. */
  when?: string;
}

/** One file of the link as the page may use it: this workspace's own https file, never another workspace's. */
function ownFile(raw: unknown, tenantId: string): { url: string; pathname: string; type: "IMAGE" | "VIDEO" } | null {
  if (!raw || typeof raw !== "object") return null;
  const { url, pathname, kind } = raw as Record<string, unknown>;
  if (typeof url !== "string" || typeof pathname !== "string" || (kind !== "image" && kind !== "video")) return null;
  if (!/^https:\/\//.test(url) || !pathname.startsWith(`merchant/${tenantId}/`) || pathname.includes("..")) return null;
  return { url, pathname, type: kind === "video" ? "VIDEO" : "IMAGE" };
}

/**
 * The prepared post of a link, or null when it is not a file of the link's own workspace (never used for another workspace's file).
 * A link made for several photos carries `items` (2 to 10 pictures; a video among them makes the link unusable, as TikTok photo
 * posts take pictures only); every older link has the single url / pathname / kind and reads exactly as before.
 */
export function readTikTokLink(link: LinkInfo): TikTokLinkPost | null {
  const { caption, when, items, autoAddMusic, coverMs } = link.payload;
  const extras = {
    ...(typeof autoAddMusic === "boolean" ? { autoAddMusic } : {}),
    ...(typeof coverMs === "number" && Number.isInteger(coverMs) && coverMs >= 0 && coverMs <= 36_000_000 ? { coverMs } : {}),
  };
  const at = typeof when === "string" && !Number.isNaN(new Date(when).getTime()) ? when : undefined;
  const text = typeof caption === "string" ? caption : "";
  if (Array.isArray(items) && items.length >= 2) {
    if (items.length > CAROUSEL_MAX) return null;
    const files = items.map((i) => ownFile(i, link.tenantId));
    if (files.some((f) => !f || f.type !== "IMAGE")) return null;
    const list = files as PublishMedia[];
    return { caption: text, media: list[0], mediaList: list.map((f) => ({ url: f.url, pathname: f.pathname, type: f.type })), ...(extras.autoAddMusic !== undefined ? { autoAddMusic: extras.autoAddMusic } : {}), ...(at ? { when: at } : {}) };
  }
  const one = ownFile(link.payload, link.tenantId);
  if (!one) return null;
  // Music belongs to photo posts and the cover frame to videos; the other one is never carried.
  return { caption: text, media: one, ...(one.type === "IMAGE" && extras.autoAddMusic !== undefined ? { autoAddMusic: extras.autoAddMusic } : {}), ...(one.type === "VIDEO" && extras.coverMs !== undefined ? { coverMs: extras.coverMs } : {}), ...(at ? { when: at } : {}) };
}
