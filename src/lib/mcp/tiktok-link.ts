// What a "tiktok" personal link carries (see tools/writes.ts) and how the page reads it back. The link row is the only source: the page
// never trusts a caption, a file or a time from the address bar.
import type { LinkInfo } from "@/lib/mcp/links";

export interface TikTokLinkPost {
  caption: string;
  media: { url: string; pathname: string; type: "IMAGE" | "VIDEO" };
  /** ISO time the AI app asked for (schedule_post); only shown, TikTok posts from Gituas always go out live. */
  when?: string;
}

/** The prepared post of a link, or null when it is not a file of the link's own workspace (never used for another workspace's file). */
export function readTikTokLink(link: LinkInfo): TikTokLinkPost | null {
  const { url, pathname, kind, caption, when } = link.payload;
  if (typeof url !== "string" || typeof pathname !== "string" || (kind !== "image" && kind !== "video")) return null;
  if (!/^https:\/\//.test(url) || !pathname.startsWith(`merchant/${link.tenantId}/`) || pathname.includes("..")) return null;
  const at = typeof when === "string" && !Number.isNaN(new Date(when).getTime()) ? when : undefined;
  return { caption: typeof caption === "string" ? caption : "", media: { url, pathname, type: kind === "video" ? "VIDEO" : "IMAGE" }, ...(at ? { when: at } : {}) };
}
