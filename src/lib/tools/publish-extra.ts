// Two ways to put a post on a platform that the chat and /mcp share: a YouTube upload (through the merchant Publish path) and the personal link
// for a TikTok post. ONE implementation for both front doors, so a refusal, a limit or a coming-soon note reads the same wherever it is asked.
//
// TikTok is never posted from the server: TikTok's Content Posting rules need the person to see their own account, choose who can watch, see the
// switches and the commercial-content and music lines, and press Post. So a TikTok target makes a one-time personal link (purpose "tiktok",
// /mcp-link/tiktok) that carries the prepared post; the person posts there. YouTube is uploaded with the title, privacy and made-for-kids
// answers the caller (the AI model, for the owner) decides, kept private while public uploads are coming soon.
import { loadAccountLists } from "@/app/app/data";
import { cleanOutbound, type ownerCorpus } from "@/lib/chat/guard";
import type { ChatAttachment } from "@/lib/chat/types";
import { withTimeout } from "@/lib/chat/util";
import { markInDoubt } from "@/lib/publishers/in-doubt";
import { wrapForModel } from "@/lib/chat/wrap";
import { dict } from "@/lib/i18n";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { createLink, linkRoom, LINK_TTL_MS } from "@/lib/mcp/links";
import { noAccountText, TOO_MANY_LINKS } from "@/lib/mcp/tools/links";
import { CAPTION_LIMITS, isJpegPath, isLanguageTag, YT_CATEGORIES, YT_PRIVACY, youtubeOptionProblems, ytTagsProblem, type YtPrivacy } from "@/lib/merchant/caption";
import { publishForWorkspace } from "@/lib/merchant/publish-core";
import type { Role } from "@/lib/workspace/roles";
import { accountUsage } from "@/lib/oauth/account-limit";
import { scopedAccount } from "@/lib/oauth/account-scope";
import { isSoon, soonEntry, soonNote } from "@/lib/platform/coming-soon";

const w = mcpWords("en");
/** An upload must be finished within this time. */
const WRITE_BUDGET_MS = 50_000;

/** Who the post is for: the workspace and the person (an AI app's token, or the chat's session). */
export interface Who {
  tenantId: string;
  userId: string;
  role: Role;
}

// --- TikTok: a personal link instead of a post ------------------------------------------------------------------------------------

export interface TikTokPrep {
  caption: string;
  media: ChatAttachment;
  /** Two to ten pictures for a TikTok photo post, in order (media is the first of them). */
  items?: ChatAttachment[];
  mediaId?: string;
  /** A photo post only: let TikTok add recommended music (G-53). The page shows it; the creator can still change the music in TikTok. */
  autoAddMusic?: boolean;
  /** A video only: the frame to use as the cover, in milliseconds (G-54). */
  coverMs?: number;
  /** The time the AI app asked for (schedule_post); TikTok posts in Gituas are always sent live, so the page only shows it. */
  whenIso?: string;
}

/** Everything that can be refused before a link is made (nothing is written). */
export async function prepareTikTok(args: Record<string, unknown>, c: Who, media: ChatAttachment | undefined, corpus: ReturnType<typeof ownerCorpus>, whenIso?: string, items?: ChatAttachment[]): Promise<{ ok: true; prep: TikTokPrep } | { ok: false; sentence: string }> {
  if (!media) return { ok: false, sentence: w.refuse.tiktokNoMedia };
  // A carousel for TikTok is pictures only (a video among them was refused earlier); every picture must be JPEG.
  if ((items ?? [media]).some((f) => f.kind === "image" && !isJpegPath(f.pathname))) return { ok: false, sentence: w.refuse.tiktokJpeg };
  const caption = cleanOutbound(typeof args.caption === "string" ? args.caption : "", corpus).trim();
  if ([...caption].length > CAPTION_LIMITS.TT) return { ok: false, sentence: w.refuse.tiktokLong(CAPTION_LIMITS.TT) };
  try {
    const usage = await accountUsage(c.tenantId);
    if (!usage) return { ok: false, sentence: w.refuse.internal };
    if ((usage.have.TIKTOK ?? 0) < 1) return { ok: false, sentence: w.refuse.notConnected("TikTok") };
    if ((await linkRoom(c.tenantId, "tiktok")) < 1) return { ok: false, sentence: TOO_MANY_LINKS };
  } catch {
    return { ok: false, sentence: w.refuse.internal };
  }
  const id = typeof args.media_id === "string" ? args.media_id.trim() : "";
  // The two optional TikTok settings: each belongs to one kind of post. Said in words, never silently dropped.
  const isPhoto = media.kind === "image";
  const music = typeof args.auto_add_music === "boolean" ? args.auto_add_music : undefined;
  if (music !== undefined && !isPhoto) return { ok: false, sentence: "auto_add_music is only for a TikTok photo post. Leave it out for a video. Nothing was prepared." };
  const cover = typeof args.cover_ms === "number" ? args.cover_ms : undefined;
  if (cover !== undefined) {
    if (isPhoto) return { ok: false, sentence: "cover_ms is only for a TikTok video (the frame used as the cover). Leave it out for pictures. Nothing was prepared." };
    if (!Number.isInteger(cover) || cover < 0 || cover > 36_000_000) return { ok: false, sentence: "cover_ms must be a whole number of milliseconds from the start of the video (0 or more). Nothing was prepared." };
  }
  return { ok: true, prep: { caption, media, ...(items ? { items } : {}), ...(id ? { mediaId: id } : {}), ...(music !== undefined ? { autoAddMusic: music } : {}), ...(cover !== undefined ? { coverMs: cover } : {}), ...(whenIso ? { whenIso } : {}) } };
}

/** Makes the TikTok link. Its text is for the AI app only: it is never written to the audit log. */
export async function tiktokLink(c: Who, p: TikTokPrep): Promise<{ ok: true; text: string; link: string; minutes: number } | { ok: false; sentence: string }> {
  try {
    const link = await createLink({
      purpose: "tiktok",
      userId: c.userId,
      tenantId: c.tenantId,
      payload: {
        caption: p.caption,
        pathname: p.media.pathname,
        url: p.media.url,
        kind: p.media.kind,
        // Several photos: the page reads the whole list from this row (the first file is also url / pathname / kind above).
        ...(p.items ? { items: p.items.map((f) => ({ url: f.url, pathname: f.pathname, kind: f.kind })) } : {}),
        ...(p.mediaId ? { mediaId: p.mediaId } : {}),
        ...(p.autoAddMusic !== undefined ? { autoAddMusic: p.autoAddMusic } : {}),
        ...(p.coverMs !== undefined ? { coverMs: p.coverMs } : {}),
        ...(p.whenIso ? { when: p.whenIso } : {}),
      },
    });
    const minutes = LINK_TTL_MS / 60_000;
    // Asked for a later time: TikTok cannot be scheduled through its API yet, so say it is coming soon and what works now.
    const soon = p.whenIso ? soonNote("tiktok_schedule") : "";
    const data = { platform: "tiktok", posted: false, ...(p.items ? { photos: p.items.length } : {}), link: link.url, expiresInMinutes: minutes, ...(soon ? { coming_soon: soonEntry("tiktok_schedule") } : {}) };
    return { ok: true, link: link.url, minutes, text: `${wrapForModel(data, { untrusted: false })}\nTikTok has NOT been posted: give this link to the user exactly as returned, because only they can check TikTok's settings and press Post themselves (it works once and expires in ${minutes} minutes).${soon ? ` ${soon}` : ""}` };
  } catch {
    return { ok: false, sentence: w.refuse.internal };
  }
}

// --- YouTube: an upload to the workspace's channel ----------------------------------------------------------------------------

export interface YouTubePrep {
  title: string;
  description: string;
  /** What the owner asked for, and what is really sent (private while public uploads are coming soon). */
  asked: YtPrivacy;
  privacy: YtPrivacy;
  madeForKids: boolean;
  media: ChatAttachment;
  /** The channel named with youtube_account (it is also the call's account scope). */
  account?: string;
  stripped: boolean;
  /** Optional details the AI app chose (G-57, G-58). Left out = YouTube's own defaults, except paidPromotion, which is sent as an explicit false. */
  tags?: string[];
  categoryId?: string;
  defaultLanguage?: string;
  defaultAudioLanguage?: string;
  paidPromotion: boolean;
}

/** The optional YouTube details of a call, checked: a refusal says which one and how to fix it. Pure apart from the words it removes from tags. */
export function youtubeExtras(args: Record<string, unknown>, corpus: ReturnType<typeof ownerCorpus>): { ok: true; extras: Pick<YouTubePrep, "tags" | "categoryId" | "defaultLanguage" | "defaultAudioLanguage" | "paidPromotion"> } | { ok: false; sentence: string } {
  let tags: string[] | undefined;
  if (args.youtube_tags !== undefined) {
    if (!Array.isArray(args.youtube_tags) || args.youtube_tags.some((t) => typeof t !== "string")) return { ok: false, sentence: "youtube_tags must be a list of words. Nothing was posted." };
    const seen = new Set<string>();
    tags = [];
    for (const raw of args.youtube_tags as string[]) {
      const t = cleanOutbound(raw.replace(/^#+/, ""), corpus).replace(/\s+/g, " ").trim();
      if (t && !seen.has(t.toLowerCase())) {
        seen.add(t.toLowerCase());
        tags.push(t);
      }
    }
    if (ytTagsProblem(tags)) return { ok: false, sentence: "youtube_tags do not fit: YouTube takes at most 500 characters in all (commas count, a tag with a space counts two more), each tag up to 100 characters, none with < > or a comma. Shorten the list and try again. Nothing was posted." };
    if (!tags.length) tags = undefined;
  }
  let categoryId: string | undefined;
  if (args.youtube_category !== undefined) {
    const c = String(args.youtube_category).trim();
    const byName = (YT_CATEGORIES as Record<string, string>)[c];
    if (byName) categoryId = byName;
    else if ((Object.values(YT_CATEGORIES) as string[]).includes(c)) categoryId = c;
    else return { ok: false, sentence: `youtube_category must be one of: ${Object.keys(YT_CATEGORIES).join(", ")}. Nothing was posted.` };
  }
  const lang = (key: "youtube_language" | "youtube_audio_language"): string | undefined | "bad" => {
    if (args[key] === undefined) return undefined;
    const v = String(args[key]).trim();
    return isLanguageTag(v) ? v : "bad";
  };
  const defaultLanguage = lang("youtube_language");
  const defaultAudioLanguage = lang("youtube_audio_language");
  if (defaultLanguage === "bad" || defaultAudioLanguage === "bad") return { ok: false, sentence: "youtube_language and youtube_audio_language must be language codes such as ckb, ar or en. Nothing was posted." };
  if (args.youtube_paid_promotion !== undefined && typeof args.youtube_paid_promotion !== "boolean") return { ok: false, sentence: "youtube_paid_promotion must be true or false. Nothing was posted." };
  return {
    ok: true,
    extras: { ...(tags ? { tags } : {}), ...(categoryId ? { categoryId } : {}), ...(defaultLanguage ? { defaultLanguage } : {}), ...(defaultAudioLanguage ? { defaultAudioLanguage } : {}), paidPromotion: args.youtube_paid_promotion === true },
  };
}

/** Everything that can be refused before the upload (nothing is written). The privacy and the audience are the owner's answers, never the AI app's. */
export async function prepareYouTube(args: Record<string, unknown>, c: Who, media: ChatAttachment | undefined, corpus: ReturnType<typeof ownerCorpus>): Promise<{ ok: true; prep: YouTubePrep } | { ok: false; sentence: string }> {
  // The AI app made or chose the video, so it answers these itself (owner rule 2026-12-05: the user is not there to ask). All three YouTube
  // answers are required: youtube_title, youtube_privacy and youtube_made_for_kids; a left-out one is refused, never defaulted.
  // No Gituas default (our YouTube API compliance answer, III.C.1): the AI app sets title, privacy and made-for-kids itself, for the user.
  const rawTitle = typeof args.youtube_title === "string" ? args.youtube_title.trim() : "";
  const asked = typeof args.youtube_privacy === "string" && (YT_PRIVACY as readonly string[]).includes(args.youtube_privacy) ? (args.youtube_privacy as YtPrivacy) : null;
  const kids = typeof args.youtube_made_for_kids === "boolean" ? args.youtube_made_for_kids : null;
  const missing = [!rawTitle && "youtube_title (write a title for the video, at most 100 characters)", !asked && "youtube_privacy (choose public, unlisted or private, following the user's wishes if they gave any)", kids === null && "youtube_made_for_kids (decide it from what the video is: true only if it is made for children)"].filter((x): x is string => !!x);
  if (missing.length) return { ok: false, sentence: `YouTube still needs: ${missing.join("; ")}. Nothing was posted. Decide these yourself from the video you are posting and call again; ask the user only if you truly cannot tell.` };
  if (!media) return { ok: false, sentence: "YouTube needs a video: give media_id (a video uploaded through get_upload_link, see list_media). Nothing was posted." };
  if (media.kind !== "video") return { ok: false, sentence: "YouTube takes only videos and this media is a picture. Leave youtube out or give a video. Nothing was posted." };
  const title = cleanOutbound(rawTitle, corpus).trim();
  const rawDescription = typeof args.caption === "string" ? args.caption.trim() : "";
  const description = cleanOutbound(rawDescription, corpus).trim();
  if (!title) return { ok: false, sentence: "Nothing was left of youtube_title after links, phone numbers and @handles were removed. Write it without them." };
  const problems = youtubeOptionProblems({ title, description, privacy: asked, madeForKids: kids });
  if (problems.includes("title")) return { ok: false, sentence: "youtube_title must be at most 100 characters. Shorten it and try again." };
  if (problems.includes("description")) return { ok: false, sentence: "The caption is too long for a YouTube description (5000 bytes). Shorten it and try again." };
  if (problems.includes("brackets")) return { ok: false, sentence: "YouTube does not accept < or > in the title or the description. Remove them and try again." };
  const extras = youtubeExtras(args, corpus);
  if (!extras.ok) return extras;
  const account = scopedAccount("YOUTUBE");
  try {
    const lists = await loadAccountLists(c.tenantId);
    if (!lists.YOUTUBE.length) return { ok: false, sentence: await noAccountText({ tenantId: c.tenantId, userId: c.userId }, "YouTube") };
    if (lists.YOUTUBE.length > 1 && !account) return { ok: false, sentence: "This workspace has several YouTube channels, so Gituas will not guess which one to upload to. Pass youtube_account with an id from list_accounts, then try again." };
  } catch {
    return { ok: false, sentence: w.refuse.internal };
  }
  // While Google has not approved public uploads, every upload is private whatever was asked (the result says so).
  const privacy: YtPrivacy = isSoon("youtube_public") ? "private" : asked!;
  return { ok: true, prep: { title, description, asked: asked!, privacy, madeForKids: kids!, media, ...(account ? { account } : {}), stripped: title !== rawTitle || description !== rawDescription, ...extras.extras } };
}

/** The upload itself, through the merchant Publish path (publishForWorkspace, which calls publishToYouTube and writes its own audit row). */
export async function uploadYouTube(c: Who, p: YouTubePrep, budgetMs = WRITE_BUDGET_MS): Promise<{ ok: true; text: string; data: Record<string, unknown> } | { ok: false; sentence: string; reason: "refused" | "failed" | "unknown" | "error" }> {
  try {
    const r = await withTimeout(
      publishForWorkspace(
        { id: c.tenantId, role: c.role },
        {
          caption: p.description,
          targets: ["YT"],
          media: { url: p.media.url, pathname: p.media.pathname, type: "VIDEO" },
          youtube: { title: p.title, description: p.description, privacy: p.privacy, madeForKids: p.madeForKids, ...(p.tags ? { tags: p.tags } : {}), ...(p.categoryId ? { categoryId: p.categoryId } : {}), ...(p.defaultLanguage ? { defaultLanguage: p.defaultLanguage } : {}), ...(p.defaultAudioLanguage ? { defaultAudioLanguage: p.defaultAudioLanguage } : {}), paidPromotion: p.paidPromotion },
          ...(p.account ? { accounts: { YT: [p.account] } } : {}),
        },
        dict("en"),
      ),
      budgetMs,
    );
    if (!Array.isArray(r)) return { ok: false, sentence: `YouTube refused the upload: ${r.error}`, reason: "refused" };
    const o = r.find((x) => x.target === "YT");
    if (!o?.ok) return { ok: false, sentence: `YouTube: the upload failed${o?.error ? `: ${o.error.slice(0, 300)}` : "."}`, reason: "failed" };
    const soon = p.privacy !== p.asked ? soonNote("youtube_public") : "";
    // A vertical or square video of at most 3 minutes is a Short: the core added #Shorts to the description (G-19).
    const short = o.short === true;
    const data = { platform: "youtube", ok: true, videoId: o.externalId ?? null, url: o.url ?? null, privacy: p.privacy, ...(short ? { short: true } : {}), ...(soon ? { askedPrivacy: p.asked, coming_soon: soonEntry("youtube_public") } : {}) };
    const text = `YouTube: uploaded as ${p.privacy}${o.url ? ` (${o.url})` : ""}.${short ? " This video will be a YouTube Short: #Shorts was added to the description." : ""}${soon ? ` ${p.asked} was asked for, but it was uploaded as private: ${soon} ${soonEntry("youtube_public").works_now}` : ""}`;
    return { ok: true, text, data };
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") markInDoubt();
    if (e instanceof Error && e.name === "TimeoutError") return { ok: false, sentence: "The YouTube upload took too long and may still have gone through. Check YouTube Studio before trying again.", reason: "unknown" };
    return { ok: false, sentence: w.refuse.internal, reason: "error" };
  }
}

