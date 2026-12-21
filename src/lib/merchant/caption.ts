import { isStorageHost } from "@/lib/storage-host";

/** Caption limits each platform enforces. Facebook's is effectively unbounded. YouTube's 5000 is the description limit. Telegram's 4096 is a text message (the 1024 of a file's caption is checked in telegramProblem). */
export const CAPTION_LIMITS = { FB: 63206, IG: 2200, TT: 2200, YT: 5000, TG: 4096 } as const;
export type Target = keyof typeof CAPTION_LIMITS;

/** True only for a platform we publish to. A plain `in` check would also let "toString" through. */
export function isKnownTarget(t: unknown): t is Target {
  return typeof t === "string" && Object.prototype.hasOwnProperty.call(CAPTION_LIMITS, t);
}

/**
 * A file this workspace uploaded to our storage: https, our storage host (R2, or the old Blob store), and this workspace's own folder.
 * The URL is parsed, so dot-segments are resolved before the folder is checked. Used wherever the
 * server fetches or republishes a URL the browser sent.
 */
/**
 * A Blob pathname in this workspace's folder, with nothing that climbs out of it once a URL is
 * built from it (`..`, an encoded `%2e%2e`, a backslash or an empty segment).
 */
export function isOwnPathname(pathname: unknown, workspaceId: string): pathname is string {
  return typeof pathname === "string" && pathname.startsWith(`merchant/${workspaceId}/`) && !/\.\.|%|\\|\/\//.test(pathname);
}

export function isOwnBlobUrl(raw: string, workspaceId: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && isStorageHost(u.hostname) && u.pathname.startsWith(`/merchant/${workspaceId}/`);
  } catch {
    return false;
  }
}

/**
 * The composite city tags Kurdish sellers use for region-wide discovery: one in
 * Kurdish script, one in Latin, so a buyer searching in either script finds it.
 */
export const CITY_TAGS = ["#کوردستان_هەولێر_سلێمانی", "#hawler_slemani_dhok_karkuk_hallabja"] as const;

const HASHTAG = /#[\p{L}\p{N}\p{M}_]+/gu;

export function captionProblems(caption: string, targets: readonly Target[]): { target: Target; problem: string }[] {
  const out: { target: Target; problem: string }[] = [];
  // Count code points, not UTF-16 units, so Kurdish text is measured the way
  // the platforms measure it.
  const length = [...caption].length;
  const tags = caption.match(HASHTAG)?.length ?? 0;
  for (const t of targets) {
    if (length > CAPTION_LIMITS[t]) out.push({ target: t, problem: "length" });
    else if (t === "IG" && tags > 30) out.push({ target: t, problem: "hashtags" });
  }
  return out;
}

export const YT_VIDEO_ONLY = "یوتیوب تەنها ڤیدیۆ وەردەگرێت.";

/** YouTube takes only a video: text alone or an image with a YT target is a problem. */
export function youtubeProblem(targets: readonly Target[], media?: { type: "IMAGE" | "VIDEO" } | null): string | null {
  return targets.includes("YT") && media?.type !== "VIDEO" ? YT_VIDEO_ONLY : null;
}

/** A YouTube title: the caption's first line, at most 100 characters (code points), or "ڤیدیۆ" when it has none. */
export function youtubeTitle(caption: string): string {
  const firstLine = caption.trim().split(/\r?\n/)[0].trim();
  return Array.from(firstLine).slice(0, 100).join("") || "ڤیدیۆ";
}

/** YouTube's privacy settings; the person picks one for every upload. */
export const YT_PRIVACY = ["public", "unlisted", "private"] as const;
export type YtPrivacy = (typeof YT_PRIVACY)[number];

/**
 * What the person sets for a YouTube upload (videos.insert snippet.title, snippet.description,
 * status.privacyStatus, status.selfDeclaredMadeForKids). Privacy and audience have no default.
 */
export interface YouTubeOptions {
  title: string;
  description: string;
  privacy: YtPrivacy | null;
  madeForKids: boolean | null;
  /** Optional extras (G-57, G-58): never asked of anyone, never defaulted except paidPromotion, which is sent as an explicit false. */
  tags?: string[];
  categoryId?: string;
  defaultLanguage?: string;
  defaultAudioLanguage?: string;
  paidPromotion?: boolean;
}

/** The categories a video may be given (YouTube's assignable ones), by the name an AI app uses. */
export const YT_CATEGORIES = {
  film_animation: "1",
  autos_vehicles: "2",
  music: "10",
  pets_animals: "15",
  sports: "17",
  travel_events: "19",
  gaming: "20",
  people_blogs: "22",
  comedy: "23",
  entertainment: "24",
  news_politics: "25",
  howto_style: "26",
  education: "27",
  science_technology: "28",
  nonprofits_activism: "29",
} as const;
export type YtCategory = keyof typeof YT_CATEGORIES;
export const YT_TAGS_MAX_CHARS = 500;
const LANG_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
export const isLanguageTag = (s: string): boolean => LANG_TAG.test(s);

/**
 * Why YouTube would refuse these tags: more than 500 characters in all (a tag with a space counts its two quotation marks, and every comma
 * counts), a tag over 100 characters, or an angle bracket. Empty when they fit.
 */
export function ytTagsProblem(tags: readonly string[]): "tags" | null {
  let total = 0;
  for (const raw of tags) {
    const t = raw.trim();
    if (!t || Array.from(t).length > 100 || /[<>,]/.test(t)) return "tags";
    total += Array.from(t).length + (/\s/.test(t) ? 2 : 0);
  }
  total += Math.max(0, tags.length - 1);
  return total > YT_TAGS_MAX_CHARS ? "tags" : null;
}

export const YT_TITLE_MAX = 100;
/** YouTube counts the description in UTF-8 bytes: Kurdish and Arabic letters take two each. */
export const YT_DESCRIPTION_MAX = 5000;
export const ytDescriptionBytes = (s: string): number => new TextEncoder().encode(s).length;

/** Why YouTube would refuse these options: no title, too long, angle brackets (YouTube rejects them), or no privacy or audience chosen. */
export function youtubeOptionProblems(o: YouTubeOptions): ("title" | "description" | "brackets" | "privacy" | "audience" | "tags" | "category" | "language")[] {
  const out: ("title" | "description" | "brackets" | "privacy" | "audience" | "tags" | "category" | "language")[] = [];
  const title = typeof o.title === "string" ? o.title.trim() : "";
  const description = typeof o.description === "string" ? o.description : "";
  if (!title || Array.from(title).length > YT_TITLE_MAX) out.push("title");
  if (ytDescriptionBytes(description) > YT_DESCRIPTION_MAX) out.push("description");
  if (/[<>]/.test(title + description)) out.push("brackets");
  if (!o.privacy || !(YT_PRIVACY as readonly string[]).includes(o.privacy)) out.push("privacy");
  if (typeof o.madeForKids !== "boolean") out.push("audience");
  if (o.tags && ytTagsProblem(o.tags)) out.push("tags");
  if (o.categoryId !== undefined && !(Object.values(YT_CATEGORIES) as string[]).includes(o.categoryId)) out.push("category");
  if ((o.defaultLanguage !== undefined && !isLanguageTag(o.defaultLanguage)) || (o.defaultAudioLanguage !== undefined && !isLanguageTag(o.defaultAudioLanguage))) out.push("language");
  return out;
}

/** TikTok and Instagram photo posts accept only JPEG (WebP works for TikTok, but not Instagram). */
export function isJpegPath(pathname: string): boolean {
  return /\.jpe?g$/i.test(pathname);
}

export function mergeHashtags(caption: string, tags: readonly string[]): string {
  const present = new Set(caption.match(HASHTAG) ?? []);
  const missing = tags.filter((t) => !present.has(t));
  return missing.length ? `${caption.trimEnd()}\n\n${missing.join(" ")}` : caption;
}
