// The write tools of /mcp (Gituas shops only): post_now, schedule_post, reply_to_comment, send_message. Each wraps the chat's own write
// tool, so the arguments, the checks that refuse what cannot work (accounts, caption length, the 24-hour window, WhatsApp rules) and
// the server action that does it are the chat's, not a copy. What the chat does with a card and a Confirm button is done here by the
// AI app's own rules: the scope must be granted, the call is checked by the chat tool's card(), the day's fences are taken (limits.ts),
// the same request_id within 10 minutes gives the first result back instead of doing it twice, the words the owner never typed
// (links, phone numbers, @handles: what is saved as their own stays, src/lib/shop/own-links.ts) are removed, a private message that would
// lose one is not sent, and every call is written to the audit log. Nothing here is destructive, standing
// or about money: hide_comment, cancel_scheduled_post, autopilot, rules, products, pictures, videos and billing are not offered.
// TikTok is the one platform that is never posted from here: TikTok's Content Posting rules need the person to see their own account,
// choose who can watch, see the switches and the commercial-content and music lines, and press Post. A chat cannot show that, so a
// TikTok target makes a personal one-time link (purpose "tiktok", /mcp-link/tiktok) that carries the prepared post; the person posts there.
// YouTube (post_now only) is not a chat tool: it is uploaded through the merchant Publish path (publishForWorkspace), with the title, privacy
// and made-for-kids answers the AI app must get from the user, kept private while public uploads are coming soon.
import { z } from "zod";
import { cleanOutbound, ownerCorpus } from "@/lib/chat/guard";
import { CUT_TEXT, looksCut } from "@/lib/chat/wrap";
import { isStaleWords, NOT_CHECKED, refusalOf } from "@/lib/mcp/tools/stale";
import { ToolRefusal, type ChatAttachment, type ToolCtx, type WriteTool } from "@/lib/chat/types";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import { wrapForModel } from "@/lib/chat/wrap";
import { withTimeout } from "@/lib/chat/util";
import { db } from "@/lib/db";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { withActor } from "@/lib/mcp/actor";
import { giveBackSlots, leftToday, monthWarning, planEndNote, takeSlots, type PlanEnding, type Taken, type TakeResult, type WriteKind } from "@/lib/mcp/limits";
import { hasScope, sha256hex, type McpScope } from "@/lib/mcp/tokens";
import { mediaSendTool, wantsMedia } from "@/lib/mcp/tools/send-media";
import { mcpSentence, SEVERAL } from "@/lib/mcp/tools/sentences";
import { audit, earlierResult, IDEMPOTENCY_MS, IN_DOUBT_SENTENCE, inFlight } from "@/lib/mcp/tools/write-support";
import { noAccountText } from "@/lib/mcp/tools/links";
import { ACCOUNT_TEXT, MEDIA_URL_TEXT, REQUEST_ID_TEXT, toolText } from "@/lib/mcp/tools/text";
import type { McpToolCtx, McpToolDef, McpToolResult } from "@/lib/mcp/tools/types";
import { YT_PRIVACY } from "@/lib/merchant/caption";
import { watchInDoubt, type DoubtBox } from "@/lib/publishers/in-doubt";
import { isSkippedTime, localToUtc, MIN_LEAD_MS, utcToLocal } from "@/lib/merchant/schedule";
import { ownLinkFacts, ownLinksPage, parseOwnEntry } from "@/lib/shop/own-links";
import { can, canUseAssistant } from "@/lib/workspace/roles";
import { roleMayUse } from "@/lib/workspace/tool-access";
import { withAccounts, type AccountChoice } from "@/lib/oauth/account-scope";
import { ordinaryRefusal, TOLD_BY_PUBLISH } from "@/lib/ops/fault-words";
import { ACCOUNT_ARGS, chosenAccounts } from "@/lib/tools/accounts-arg";
import { prepareTikTok, prepareYouTube, tiktokLink, uploadYouTube, type TikTokPrep, type Who, type YouTubePrep } from "@/lib/tools/publish-extra";
import { head, isStorageHost } from "@/lib/storage";
import { uploadRuleFor } from "@/lib/upload-rules";
import { clockWords } from "@/lib/time-zone";
import { currentZone } from "@/lib/zone-scope";

const w = mcpWords("en");
/** A write must be finished within this time (a post to Instagram can take 30 s). */
const WRITE_BUDGET_MS = 50_000;
export { IDEMPOTENCY_MS, mcpSentence, SEVERAL };
const MAX_WHEN_MS = 30 * 24 * 3_600_000;
/** Additive write that can still be cancelled in the Gituas app (a scheduled post). */
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;
/** Public or outbound at once and not undoable through this connector (a post, a public reply, a private message): ChatGPT's "irreversible send". */
const SEND = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
const MEDIA_ID = "a1";
/** A carousel (media_ids) holds 2 to 10 files: one simple rule for every platform (src/lib/merchant/carousel.ts). */
const CAROUSEL_MIN = 2;
const CAROUSEL_MAX = 10;
/** The argument of the chat's post tools that carries the list of attachment ids of a carousel ("a1", "a2", ... in order). */
const CHAT_LIST_ARG = "medias";
const EXT_TYPE: Record<string, { type: string; kind: "image" | "video" }> = {
  jpg: { type: "image/jpeg", kind: "image" },
  jpeg: { type: "image/jpeg", kind: "image" },
  png: { type: "image/png", kind: "image" },
  webp: { type: "image/webp", kind: "image" },
  mp4: { type: "video/mp4", kind: "video" },
  mov: { type: "video/quicktime", kind: "video" },
};

function chatTool(name: string): WriteTool {
  const t = WRITE_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`mcp writes: chat tool missing: ${name}`);
  return t;
}
function shapeOf(tool: WriteTool): Record<string, z.ZodType> {
  return (tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).shape;
}

const refuse = (sentence: string): McpToolResult => ({ text: sentence, isError: true });

// --- who is calling -----------------------------------------------------------------------------------------------------------

/**
 * What the owner's own workspace says about itself: a number or handle from it is not a stranger's (as in the chat), and neither are
 * the links, numbers and handles the owner saved or wrote in their shop's texts and rules (whole pieces only).
 */
export async function ownerFacts(tenantId: string): Promise<string[]> {
  const [facts, own] = await Promise.all([shopFacts(tenantId), ownLinkFacts(tenantId)]);
  return [...facts, ...own];
}

async function shopFacts(tenantId: string): Promise<string[]> {
  try {
    const [tenant, stores] = await Promise.all([
      db.tenant.findUnique({ where: { id: tenantId }, select: { whatsappNumber: true } }),
      db.store.findMany({ where: { tenantId }, select: { igUsername: true, name: true }, take: 15 }),
    ]);
    return [tenant?.whatsappNumber, ...stores.flatMap((s) => [s.igUsername ? `@${s.igUsername}` : null, s.name])].filter((x): x is string => !!x);
  } catch {
    return [];
  }
}

// --- what was taken out --------------------------------------------------------------------------------------------------------

/** How many removed pieces one answer names. */
const NAMED_MAX = 5;
const RULE_HINT = "A standing rule may carry links too, because the owner confirms its text.";

/** The removed pieces by name (the AI app wrote them itself) and, for each the owner can save, the page with it filled in. */
function namedPieces(pieces: string[]): { list: string; one: boolean; pages: string } {
  const named = [...new Set(pieces)].slice(0, NAMED_MAX);
  // The list takes https only; an address matches with or without it, so the https spelling is the one to save.
  const pages = named.map((p) => p.replace(/^http:\/\//i, "https://")).filter((p) => parseOwnEntry(p)).map(ownLinksPage);
  return { list: named.join(", "), one: named.length === 1, pages: pages.join("\n") };
}

/** A private message that would lose a piece is not sent at all. */
function notSentSentence(pieces: string[]): string {
  const { list, one, pages } = namedPieces(pieces);
  const how = pages
    ? `If ${one ? "it is" : "they are"} the owner's own, give the user this page to save ${one ? "it" : "them"}, and call again with the same text after they have saved:\n${pages}\nOtherwise write the message without ${one ? "it" : "them"}.`
    : `Write the message without ${one ? "it" : "them"}.`;
  return `Nothing was sent: ${list} ${one ? "is" : "are"} not saved as the owner's own, and a private message is never sent with a part cut out.\n${how}\n${RULE_HINT}`;
}

/** For a post or a public reply, which goes out without the pieces: what they were and where the owner saves them. */
function removedNote(pieces: string[], sent = true): string {
  if (!pieces.length) return "";
  const { list, one, pages } = namedPieces(pieces);
  const how = pages ? ` If ${one ? "it is" : "they are"} the owner's own, the user can save ${one ? "it" : "them"} here for next time:\n${pages}\n${RULE_HINT}` : "";
  return `\nNot saved as the owner's own, so removed: ${list}.${how}${sent ? "\nDo not post or send this again unless the user asks." : ""}`;
}

/** A batch of comment replies without its private message: the comments that still get a public reply. null = nothing is left to send. */
function withoutPrivate(data: Record<string, unknown>): { nothingFor: string[] } | null {
  const items = Array.isArray(data.items) ? (data.items as { comment: string; from?: string; text?: string }[]) : null;
  const keep = data.publicText ? items : (items?.filter((i) => i.text) ?? null);
  if (items ? !keep?.length : !data.publicText) return null;
  const nothingFor = items && keep ? items.filter((i) => !keep.includes(i)).map((i) => i.from || i.comment) : [];
  delete data.privateText;
  if (keep) data.items = keep;
  return { nothingFor };
}

/** What the AI app reads when the public replies go out and the private message does not. */
function privateLeftNote(pieces: string[], nothingFor: string[]): string {
  const { list, one, pages } = namedPieces(pieces);
  const save = pages ? ` If ${one ? "it is" : "they are"} the owner's own, the user can save ${one ? "it" : "them"} here first:\n${pages}\n` : " ";
  const none = nothingFor.length ? ` Nothing at all goes to these, which had no public reply of their own: ${nothingFor.slice(0, 20).join(", ")}${nothingFor.length > 20 ? ` and ${nothingFor.length - 20} more` : ""}.` : "";
  return `\nThe private message was NOT sent to anyone: ${list} ${one ? "is" : "are"} not saved as the owner's own, and a private message is never sent with a part cut out. Only the public replies go out.${none}${save}To send the private message, call reply_to_comments again with the comments (items: comment and from) and privateText only, with no publicText, no item text and a new request_id, so no public reply is repeated. If a public reply speaks of a private message, tell the owner it has not been sent yet.`;
}

// --- media --------------------------------------------------------------------------------------------------------------------

type Media = { ok: true; att?: ChatAttachment } | { ok: false; sentence: string };

/** media_id (an upload of this workspace) or media_url (a Gituas storage address of this workspace, https, an allowed type and size). */
async function resolveMedia(args: Record<string, unknown>, c: McpToolCtx): Promise<Media> {
  const id = typeof args.media_id === "string" ? args.media_id.trim() : "";
  const raw = typeof args.media_url === "string" ? args.media_url.trim() : "";
  if (id && raw) return { ok: false, sentence: "Give either media_id or media_url, not both." };
  if (!id && !raw) return { ok: true };
  if (id) {
    const row = await db.mcpMedia.findFirst({ where: { id, tenantId: c.auth.tenantId }, select: { url: true, pathname: true, kind: true } });
    if (!row) return { ok: false, sentence: w.refuse.mediaMissing };
    if (row.kind !== "image" && row.kind !== "video") return { ok: false, sentence: w.refuse.mediaType };
    return { ok: true, att: { id: MEDIA_ID, url: row.url, pathname: row.pathname, kind: row.kind, name: "" } };
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, sentence: w.refuse.mediaUrl };
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return { ok: false, sentence: w.refuse.mediaUrl };
  // Only a file that is already on Gituas storage under this workspace can be posted; for a new file the person uses get_upload_link.
  let pathname = "";
  try {
    pathname = decodeURIComponent(u.pathname.replace(/^\//, ""));
  } catch {
    return { ok: false, sentence: w.refuse.mediaUrl };
  }
  if (!isStorageHost(u.hostname) || !pathname.startsWith(`merchant/${c.auth.tenantId}/`) || pathname.includes("..")) {
    return { ok: false, sentence: "media_url must be a file uploaded to this workspace through get_upload_link. Ask for an upload link instead." };
  }
  const kind = EXT_TYPE[/\.([a-z0-9]+)$/i.exec(pathname)?.[1]?.toLowerCase() ?? ""];
  if (!kind) return { ok: false, sentence: w.refuse.mediaType };
  try {
    const rule = await uploadRuleFor({ id: c.auth.tenantId, kind: "MERCHANT", role: c.auth.role }, pathname, { count: false, direct: true });
    const stored = await head(pathname);
    if (!rule.types.includes(stored.contentType) || stored.contentType !== kind.type) return { ok: false, sentence: w.refuse.mediaType };
    if (stored.size > rule.max) return { ok: false, sentence: w.refuse.mediaSize(Math.round(rule.max / (1024 * 1024))) };
  } catch {
    return { ok: false, sentence: w.refuse.mediaMissing };
  }
  return { ok: true, att: { id: MEDIA_ID, url: `https://${u.hostname}${u.pathname}`, pathname, kind: kind.kind, name: "" } };
}

/** media_ids: the uploads of a carousel, in the order given; every id must be an upload of this workspace. */
async function resolveMediaList(ids: string[], c: McpToolCtx): Promise<{ ok: true; atts: ChatAttachment[] } | { ok: false; sentence: string }> {
  const rows = await Promise.all(ids.map((id) => db.mcpMedia.findFirst({ where: { id, tenantId: c.auth.tenantId }, select: { url: true, pathname: true, kind: true } })));
  const atts: ChatAttachment[] = [];
  for (const [i, row] of rows.entries()) {
    if (!row) return { ok: false, sentence: w.refuse.mediaMissing };
    if (row.kind !== "image" && row.kind !== "video") return { ok: false, sentence: w.refuse.mediaType };
    atts.push({ id: `a${i + 1}`, url: row.url, pathname: row.pathname, kind: row.kind, name: "" });
  }
  return { ok: true, atts };
}

/** The ids of media_ids as given (null when the argument is not there), trimmed; a wrong shape gives an empty list (refused later). */
function listedIds(args: Record<string, unknown>): string[] | null {
  if (args.media_ids === undefined || args.media_ids === null) return null;
  return Array.isArray(args.media_ids) ? args.media_ids.map((x) => (typeof x === "string" ? x.trim() : "")) : [];
}

/** An ISO time (with an offset, or without one: on the workspace's clock) as the chat tool's local time "YYYY-MM-DDTHH:mm" in that zone, within the allowed range. */
export function whenToLocal(raw: unknown, now = Date.now(), zone = currentZone()): { ok: true; local: string } | { ok: false; sentence: string } {
  const s = typeof raw === "string" ? raw.trim() : "";
  let at: Date;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) at = new Date(s);
  else at = localToUtc(s.slice(0, 16), zone);
  if (Number.isNaN(at.getTime()) && isSkippedTime(s.slice(0, 16), zone)) return { ok: false, sentence: `That hour does not exist on that day in ${zone}: the clocks go forward. Pick another time, or write it with its offset.` };
  if (Number.isNaN(at.getTime())) return { ok: false, sentence: clockWords("when must be an ISO time such as 2026-12-05T18:00 (Baghdad time unless it carries an offset).", zone) };
  if (at.getTime() < now + MIN_LEAD_MS) return { ok: false, sentence: `Pick a time at least ${MIN_LEAD_MS / 60_000} minutes from now.` };
  if (at.getTime() > now + MAX_WHEN_MS) return { ok: false, sentence: w.refuse.whenFar };
  return { ok: true, local: utcToLocal(at, zone) };
}

// --- idempotency and audit ----------------------------------------------------------------------------------------------------

// TikTok (a personal link instead of a post) and YouTube (an upload) are shared with the chat: src/lib/tools/publish-extra.ts.
const who = (c: McpToolCtx): Who => ({ tenantId: c.auth.tenantId, userId: c.auth.userId, role: c.auth.role });

// --- the tools ----------------------------------------------------------------------------------------------------------------

export interface Spec {
  name: string;
  title: string;
  annotations: McpToolDef["annotations"];
  description: string;
  scope: McpScope;
  kind: WriteKind;
  chat: WriteTool;
  inputSchema: Record<string, z.ZodType>;
  /** The chat tool's arguments from the AI app's (the media is put in as the attachment "a1"). */
  toChat(args: Record<string, unknown>, media: ChatAttachment | undefined): Record<string, unknown>;
  /**
   * A call that holds several sends (a batch of comment replies) says how many places each kind of write takes, from the chat tool's cleaned
   * arguments; every fence then takes that many, all or nothing. Left out: one place of `kind`.
   */
  weigh?(chatArgs: Record<string, unknown>): { kind: WriteKind; count: number }[];
  /** A scope the call needs besides `scope`, from the AI app's own arguments (a batch that also sends private messages needs "message"). */
  alsoScope?(args: Record<string, unknown>): McpScope | null;
}

/** The value at a path of a call's arguments ("items.*.text": every element's text; "texts.*": every key of an object), changed by `fn`. */
export function mapPath(node: unknown, segs: string[], fn: (text: string) => string): unknown {
  if (segs.length === 0) return typeof node === "string" ? fn(node) : node;
  const [head, ...rest] = segs;
  if (Array.isArray(node)) return head === "*" ? node.map((x) => mapPath(x, rest, fn)) : node;
  if (head === "*" && node && typeof node === "object") return Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, mapPath(v, rest, fn)]));
  if (node && typeof node === "object" && head in (node as object)) return { ...(node as Record<string, unknown>), [head]: mapPath((node as Record<string, unknown>)[head], rest, fn) };
  return node;
}

const requestId = z.string().trim().min(1).max(100).optional().describe(REQUEST_ID_TEXT);
const mediaId = z.string().trim().min(1).max(60).optional().describe("The media id of an uploaded file (one picture or video). Instagram requires a picture or video.");
const mediaIds = z
  .array(z.string().trim().min(1).max(60))
  .min(CAROUSEL_MIN)
  .max(CAROUSEL_MAX)
  .optional()
  .describe("Optional. A carousel: 2 to 10 media ids of uploaded files, in the order they appear, posted as ONE post; not together with media_id or media_url. Instagram takes pictures and videos mixed; Facebook and TikTok take pictures only in a multi-picture post; YouTube takes one video; a story takes one file.");
const mediaUrl = z.string().trim().max(1000).optional().describe(MEDIA_URL_TEXT);
const platforms = z.array(z.enum(["facebook", "instagram", "tiktok"])).min(1).max(3).describe("Where to post: facebook, instagram, tiktok or any mix. TikTok is never posted directly: the result is a personal link on which the account owner reviews TikTok's settings and presses Post. TikTok needs a picture (JPEG) or a video.");
const postPlatforms = z.array(z.enum(["facebook", "instagram", "tiktok", "youtube"])).min(1).max(4).describe("Where to post: facebook, instagram, tiktok, youtube or any mix. TikTok is never posted directly: the result is a personal link on which the account owner reviews TikTok's settings and presses Post. TikTok needs a picture (JPEG) or a video. YouTube needs a video and youtube_title, youtube_privacy and youtube_made_for_kids.");
const youtubeTitle = z.string().trim().min(1).max(100).optional().describe("For youtube: the video's title, at most 100 characters. Required for youtube. The caption becomes the description.");
const youtubePrivacy = z.enum(YT_PRIVACY).optional().describe("For youtube: who may watch: public, unlisted or private. Required for youtube.");
const youtubeMadeForKids = z.boolean().optional().describe("For youtube: whether the video is made for children (true only for content made for children). Required for youtube.");
const youtubeAccount = z.string().trim().min(1).max(120).optional().describe(ACCOUNT_TEXT.youtube);

const surface = z.enum(["post", "story"]).optional().describe("post (the default) or story. A story is a 24-hour Instagram / Facebook Story (the round-ring story, not a story video and not a news story): it goes to Facebook Pages and Instagram only, takes exactly one picture or video (vertical 9:16 is best; a video up to 60 seconds) and carries no caption. TikTok, YouTube and WhatsApp cannot take stories: a story request that includes them is refused.");

const facebookVideo = z.enum(["auto", "reel", "video"]).optional().describe("Only for one video going to Facebook. auto (default): a vertical 9:16 video of 3 to 90 seconds is posted as a Facebook Reel, any other video as a normal video. reel: a Reel only (refused with the reason when the video cannot be one). video: always a normal video. Facebook allows 30 Reels per Page per 24 hours.");
const aiGenerated = z.boolean().optional().describe("True when the video was made with AI; Facebook then shows its AI label on the Reel. Default false.");

const post = chatTool("post_now");
const facebookAccount = z.string().trim().min(1).max(120).optional().describe(ACCOUNT_TEXT.facebook);
const instagramAccount = z.string().trim().min(1).max(120).optional().describe(ACCOUNT_TEXT.instagram);
export { chosenAccounts };

const PLATFORM_CODE = { facebook: "FB", instagram: "IG" } as const;
const isStory = (a: Record<string, unknown>): boolean => a.surface === "story";
const postArgs = (a: Record<string, unknown>, m: ChatAttachment | undefined): Record<string, unknown> => ({
  // A story carries no caption: whatever was given is not sent.
  caption: isStory(a) ? "" : a.caption ?? "",
  // One Facebook video as a Reel or a normal video, and Facebook's AI label (G-13). "auto" is the core's own default, so it is not sent.
  ...(a.facebook_video === "reel" || a.facebook_video === "video" ? { fbVideo: String(a.facebook_video).toUpperCase() } : {}),
  ...(a.ai_generated === true ? { aiGenerated: true } : {}),
  ...(isStory(a) ? { surface: "STORY" } : {}),
  targets: [...new Set(((a.platforms as string[]) ?? []).map((p) => PLATFORM_CODE[p as keyof typeof PLATFORM_CODE]).filter(Boolean))],
  // A carousel passes the whole list (the attachments a1, a2, ... in order) and no single media.
  ...(listedIds(a) ? { [CHAT_LIST_ARG]: listedIds(a)!.map((_, i) => `a${i + 1}`) } : m ? { media: m.id } : {}),
});
const postShape = (shapeOf(post).caption ? { caption: shapeOf(post).caption } : {}) as Record<string, z.ZodType>;

const SPECS: Spec[] = [
  {
    name: "post_now",
    title: "Publish a post now",
    annotations: SEND,
    description: toolText("post_now"),
    scope: "post",
    kind: "post",
    chat: post,
    inputSchema: {
      platforms: postPlatforms,
      ...postShape,
      surface,
      facebook_video: facebookVideo,
      ai_generated: aiGenerated,
      media_id: mediaId,
      media_ids: mediaIds,
      media_url: mediaUrl,
      youtube_title: youtubeTitle,
      youtube_privacy: youtubePrivacy,
      youtube_made_for_kids: youtubeMadeForKids,
      facebook_account: facebookAccount,
      instagram_account: instagramAccount,
      youtube_account: youtubeAccount,
      request_id: requestId,
    },
    toChat: postArgs,
  },
  {
    name: "schedule_post",
    title: "Schedule a post",
    annotations: WRITE,
    description: toolText("schedule_post"),
    scope: "post",
    kind: "post",
    chat: chatTool("schedule_post"),
    inputSchema: { platforms, ...postShape, surface, facebook_video: facebookVideo, ai_generated: aiGenerated, when: z.string().trim().min(10).max(40).describe("ISO 8601 time, for example 2026-12-05T18:00"), media_id: mediaId, media_ids: mediaIds, media_url: mediaUrl, facebook_account: facebookAccount, instagram_account: instagramAccount, request_id: requestId },
    toChat: (a, m) => ({ ...postArgs(a, m), when: a.when }),
  },
  {
    name: "reply_to_comment",
    title: "Reply to a comment",
    annotations: SEND,
    description: toolText("reply_to_comment"),
    scope: "reply",
    kind: "reply",
    chat: chatTool("reply_to_comment"),
    inputSchema: { ...shapeOf(chatTool("reply_to_comment")), request_id: requestId },
    toChat: (a) => ({ platform: a.platform, comment: a.comment, text: a.text }),
  },
  {
    name: "send_message",
    title: "Send a private message",
    annotations: SEND,
    description: toolText("send_message"),
    scope: "message",
    kind: "message",
    chat: chatTool("send_message"),
    inputSchema: {
      ...shapeOf(chatTool("send_message")),
      text: shapeOf(chatTool("send_message")).text.optional(),
      media_id: z.string().trim().min(1).max(60).optional().describe("A picture or video to send as the message: the media id of an uploaded file. Not together with media_url or ig_post."),
      media_url: z.string().trim().max(1000).optional().describe(MEDIA_URL_TEXT),
      ig_post: z.string().trim().min(1).max(120).optional().describe("Instagram only: the id of one of the account's own posts, sent as a post card."),
      request_id: requestId,
    },
    toChat: (a) => ({ platform: a.platform, conversation: a.conversation, text: a.text, quick_replies: a.quick_replies }),
  },
];

/** send_message that carries a picture, a video or a post card: the same Spec, with the derived chat tool that sends media (send-media.ts). */
function mediaSpecOf(spec: Spec): Spec {
  return {
    ...spec,
    chat: mediaSendTool,
    toChat: (a, m) => ({
      platform: a.platform,
      conversation: a.conversation,
      text: a.text,
      ...(typeof a.media_id === "string" && a.media_id.trim() ? { mediaId: a.media_id.trim() } : m ? { url: m.url } : {}),
      ...(typeof a.ig_post === "string" && a.ig_post.trim() ? { igPost: a.ig_post.trim() } : {}),
      buttons: Array.isArray(a.quick_replies) && a.quick_replies.length > 0,
    }),
  };
}

/** Takes the places of every part of a call, all or nothing (what was taken before a refusal goes back). */
async function takeAll({ tenantId, client }: McpToolCtx["auth"], weights: { kind: WriteKind; count: number }[]): Promise<TakeResult> {
  if (weights.length === 1) return takeSlots(tenantId, weights[0].kind, undefined, weights[0].count, client);
  const taken: Taken[] = [];
  let used: number | undefined;
  let ending: PlanEnding | undefined;
  for (const p of weights) {
    const got = await takeSlots(tenantId, p.kind, undefined, p.count, client);
    if (!got.ok) {
      await giveBackSlots(tenantId, taken);
      return got;
    }
    taken.push(...got.taken);
    if (got.used != null) used = got.used;
    ending ??= got.ending;
  }
  return { ok: true, taken, ...(used != null ? { used } : {}), ...(ending ? { ending } : {}) };
}

/** The whole of one write call. `rid` is set when the caller gave a request_id. */
async function perform(spec: Spec, args: Record<string, unknown>, c: McpToolCtx, rid: string | undefined): Promise<McpToolResult> {
  const { auth } = c;
  const risk = spec.kind === "post" ? "public" : spec.kind === "change" ? "settings" : "outbound";
  // `shown` is what the AI app reads on top of `text`; it holds the TikTok link, which must never reach the audit log.
  const done = async (ok: boolean, text: string, reason?: string, shown = ""): Promise<McpToolResult> => {
    // A publish that failed was told by the publish core, and a closed window is no fault.
    const told = !ok && reason === "failed" && (TOLD_BY_PUBLISH.has(spec.name) || ordinaryRefusal(text));
    await audit(c, spec.name, risk, ok, { rid, result: ok ? text : undefined, reason, ...(told ? { told } : {}) });
    return ok ? { text: text + shown } : refuse(text);
  };

  /** A refusal from the chat tool's card, in the AI app's words; "nothing / not connected" also carries the single hub link. */
  const refusedSentence = async (message: string): Promise<string> => {
    const base = mcpSentence(message);
    if (!/show_accounts/.test(message) || /several/i.test(message)) return base;
    const not = /^(\w+) is not connected/.exec(message);
    return noAccountText({ tenantId: auth.tenantId, userId: auth.userId }, not?.[1]);
  };

  // Read once, and only by a call that carries words.
  let facts: Promise<string> | undefined;
  const corpusOf = (): Promise<string> => (facts ??= ownerFacts(auth.tenantId).then((f) => ownerCorpus(f)));
  // Every piece the guard takes out of this call's words, and those it would take out of a private message.
  const removed: string[] = [];
  const cut: string[] = [];
  /** TikTok and YouTube clean their words themselves (publish-extra.ts): what they take out is noted here, to be named. */
  const noteRemoved = async (...texts: unknown[]): Promise<void> => {
    const corpus = await corpusOf();
    for (const t of texts) if (typeof t === "string") cleanOutbound(t, corpus, removed);
  };

  // A Story (Facebook and Instagram only) is refused up front when it cannot be one: never turned into a normal post, never a platform dropped silently.
  const story = spec.kind === "post" && isStory(args);
  if (story) {
    const platformList = Array.isArray(args.platforms) ? (args.platforms as string[]) : [];
    if (platformList.includes("tiktok")) return refuse(w.refuse.storyNoTiktok);
    if (platformList.includes("youtube") || ["youtube_title", "youtube_privacy", "youtube_made_for_kids", "youtube_account"].some((k) => args[k] !== undefined)) return refuse(w.refuse.storyNoYoutube);
    // Several files (media_ids) are never one story.
    if (listedIds(args)?.length) return refuse(w.refuse.carouselStory);
    const given = [args.media_id, args.media_url].filter((x) => typeof x === "string" && x.trim());
    if (given.length > 1) return refuse(w.refuse.storyOneMedia);
    if (given.length === 0) return refuse(w.refuse.storyNeedsMedia);
  }

  let whenIso: string | undefined;
  // (post_youtube takes a time too: an offset the app wrote is read here, never dropped)
  if (spec.name === "schedule_post" || (spec.name === "post_youtube" && args.when !== undefined)) {
    const when = whenToLocal(args.when);
    if (!when.ok) return refuse(when.sentence);
    args = { ...args, when: when.local };
    whenIso = localToUtc(when.local, currentZone()).toISOString();
  }
  // A carousel: media_ids (2 to 10 uploads of this workspace). Refused whole when it cannot go to every platform asked for; nothing is dropped.
  const listed = spec.kind === "post" ? listedIds(args) : null;
  let carousel: ChatAttachment[] | null = null;
  if (listed) {
    if ([args.media_id, args.media_url].some((x) => typeof x === "string" && x.trim())) return refuse(w.refuse.carouselBoth);
    if (listed.length < CAROUSEL_MIN || listed.length > CAROUSEL_MAX || listed.some((x) => !x)) return refuse(w.refuse.carouselCount);
    const platformList = Array.isArray(args.platforms) ? (args.platforms as string[]) : [];
    if (platformList.includes("youtube")) return refuse(w.refuse.carouselNoYoutube);
    const got = await resolveMediaList(listed, c);
    if (!got.ok) return refuse(got.sentence);
    if (got.atts.some((f) => f.kind === "video")) {
      if (platformList.includes("facebook")) return refuse(w.refuse.carouselFbPhotosOnly);
      if (platformList.includes("tiktok")) return refuse(w.refuse.carouselTtPhotosOnly);
    }
    carousel = got.atts;
  }
  const media: Media = carousel ? { ok: true, att: carousel[0] } : await resolveMedia(args, c);
  if (!media.ok) return refuse(media.sentence);
  if (story && !media.att) return refuse(w.refuse.storyNeedsMedia);
  const storyCaptionDropped = story && typeof args.caption === "string" && args.caption.trim() !== "";

  // YouTube is split off too: it is uploaded through the merchant Publish path, after the Facebook / Instagram part, as the same one action.
  let youtube: YouTubePrep | null = null;
  if (spec.name === "post_now" && Array.isArray(args.platforms) && args.platforms.includes("youtube")) {
    const prep = await prepareYouTube(args, who(c), media.att, await corpusOf());
    if (!prep.ok) return refuse(prep.sentence);
    youtube = prep.prep;
    await noteRemoved(args.youtube_title, args.caption, ...(Array.isArray(args.youtube_tags) ? args.youtube_tags.map((x) => (typeof x === "string" ? x.replace(/^#+/, "") : x)) : []));
    args = { ...args, platforms: (args.platforms as string[]).filter((p) => p !== "youtube") };
  }

  // TikTok is never posted from here: it is split off, and the person gets a link to the page where they post it themselves.
  let tiktok: TikTokPrep | null = null;
  if (spec.kind === "post" && Array.isArray(args.platforms) && args.platforms.includes("tiktok")) {
    const prep = await prepareTikTok(args, who(c), media.att, await corpusOf(), whenIso, carousel ?? undefined);
    if (!prep.ok) return refuse(prep.sentence);
    tiktok = prep.prep;
    await noteRemoved(args.caption);
    const rest = (args.platforms as string[]).filter((p) => p !== "tiktok");
    if (rest.length === 0 && !youtube) {
      const made = await tiktokLink(who(c), tiktok);
      if (!made.ok) return done(false, made.sentence, "error");
      return done(true, `${wrapForModel({ ok: true, tool: spec.name, tiktok: "link made, not posted", ...(carousel ? { carousel: carousel.length } : {}) }, { untrusted: false })}\nTikTok was not posted: the user must open the personal link and press Post.`, undefined, `${removedNote(removed)}\n${made.text}`);
    }
    args = { ...args, platforms: rest };
  }

  const actor = { userId: auth.userId, tenantId: auth.tenantId };
  // Only YouTube (and maybe the TikTok link) is left: the chat's tool, which knows Facebook and Instagram, is not used.
  const viaChat = !(youtube && (args.platforms as string[]).length === 0);
  let chatRun: { ctx: ToolCtx; data: unknown } | null = null;
  // Said only when a piece was really taken out: a text that lost nothing but hidden characters lost no link.
  let stripped = !!youtube?.stripped && removed.length > 0;
  // What went wrong with the Facebook / Instagram part says which of the other parts were therefore never tried.
  const others = [...(youtube ? ["youtube"] : []), ...(tiktok ? ["tiktok"] : [])];
  const skipped = !viaChat || !others.length ? "" : `\n${[youtube ? "The YouTube upload was not tried." : "", tiktok ? "No TikTok link was made." : ""].filter(Boolean).join(" ")} To do ${others.length > 1 ? "them" : "it"} anyway, call ${spec.name} again with platforms ${JSON.stringify(others)} only and a new request_id.`;
  // A private message left out of a batch of comment replies, said with the result.
  let privateLeft = "";
  if (viaChat) {
    const parsed = spec.chat.schema.safeParse(spec.toChat(args, media.att));
    if (!parsed.success) return refuse("Those arguments do not fit this tool. Check the argument names and values and try again.");
    // Words the owner never typed (links, phone numbers, @handles: a customer's text can smuggle them into a caption) are removed.
    const corpus = await corpusOf();
    const data = { ...(parsed.data as Record<string, unknown>) };
    // For a setting an empty text means "clear it", so one that held only such words must not arrive empty.
    let emptied = false;
    let changed = false;
    for (const f of spec.chat.textFields ?? []) {
      const before = data[f];
      // A message to one customer, or the private message of a batch of comment replies.
      const isPrivate = spec.kind === "message" || f === "privateText";
      const cleaned = (text: string): string => {
        const gone: string[] = [];
        const after = cleanOutbound(text, corpus, gone);
        removed.push(...gone);
        if (isPrivate) cut.push(...gone);
        if (after.replace(/\s+/g, " ") !== text.trim().replace(/\s+/g, " ")) changed = true;
        if (gone.length) stripped = true;
        if (text.trim() && !after.trim()) emptied = true;
        return after;
      };
      if (f.includes(".")) {
        // A text inside a list ("items.*.text"): cleaned wherever it stands.
        const [top, ...path] = f.split(".");
        if (top in data) data[top] = mapPath(data[top], path, cleaned);
      } else if (typeof before === "string") data[f] = cleaned(before);
      // A list of words (the values of a WhatsApp template) is cleaned value by value.
      else if (Array.isArray(before) && before.every((x) => typeof x === "string")) data[f] = (before as string[]).map(cleaned);
    }
    // Refused before a place is taken, and never replayed: the same request_id works once the owner has saved the address.
    if (cut.length) {
      // A batch of comment replies still sends its public replies; only the private message is held back, and named.
      const rest = spec.name === "reply_to_comments" ? withoutPrivate(data) : null;
      if (!rest) return done(false, notSentSentence(cut), "refused");
      privateLeft = privateLeftNote(cut, rest.nothingFor);
      for (const piece of cut) {
        const at = removed.indexOf(piece);
        if (at >= 0) removed.splice(at, 1);
      }
      stripped = removed.length > 0;
      changed = true;
    }
    // An edit of a waiting post must not write back a caption that was only read in part.
    if (spec.chat.name === "update_scheduled_post" && typeof data.caption === "string" && looksCut(data.caption)) return done(false, CUT_TEXT, "refused");
    const clean = changed ? spec.chat.schema.safeParse(data) : parsed;
    if (!clean.success || (emptied && spec.kind === "change")) return refuse(`Nothing was left of the text after links, phone numbers and @handles were removed. Write it without them.${removedNote(removed, false)}`);
    // Safety net: if the chat tool's schema drops the list, the post must not go out with only the first file.
    if (carousel) {
      // post_tiktok's chat tool calls its list "media".
      const sent = clean.data as Record<string, unknown>;
      const kept = sent[CHAT_LIST_ARG] ?? sent.media;
      if (!Array.isArray(kept) || kept.length !== carousel.length) return refuse(w.refuse.carouselNotApplied);
    }
    // Safety net: if the chat tool's schema ever drops the story setting, the post must not go out as a normal one. post_now's tool writes
    // it as "STORY" and post_instagram's as "story".
    if (story && String((clean.data as { surface?: unknown }).surface).toUpperCase() !== "STORY") return refuse(w.refuse.storyNotApplied);

    const ctx: ToolCtx = {
      tenantId: auth.tenantId,
      userId: auth.userId,
      role: auth.role,
      kind: "shop",
      lang: "en",
      threadId: "mcp",
      attachments: carousel ?? (media.att ? [media.att] : []),
      review: false,
      deadline: Date.now() + WRITE_BUDGET_MS,
    };

    // The chat tool's card looks at the live state and refuses what cannot work; here its refusal is the tool's plain error.
    try {
      await withActor(actor, () => spec.chat.card(ctx, clean.data));
    } catch (e) {
      if (e instanceof ToolRefusal) return done(false, (await refusedSentence(e.message)) + skipped, "refused");
      return done(false, w.refuse.internal + skipped, "error");
    }
    chatRun = { ctx, data: clean.data };
  }

  // One place of the tool's kind, or (a batch) as many places of each kind as it holds sends; the first fence that is full refuses the whole call.
  const weights = chatRun && spec.weigh ? spec.weigh(chatRun.data as Record<string, unknown>).filter((p) => p.count > 0) : [{ kind: spec.kind, count: 1 }];
  const slots = await takeAll(auth, weights);
  if (!slots.ok) {
    // The monthly allowance also gives the facts as JSON (limit, used, resetsOn, payUrl, price; plansPage for ChatGPT) for the models that read it.
    const facts = slots.monthFull ? `${wrapForModel({ ok: false, tool: spec.name, error: "monthly_limit", ...slots.monthFull }, { untrusted: false })}\n` : "";
    return done(false, facts + slots.sentence, "limit");
  }

  let resultText = "";
  const doubt: DoubtBox = { inDoubt: false };
  const mayBeThere = `It took too long and may still have gone through. Check ${spec.name === "post_youtube" ? "YouTube Studio" : "Facebook or Instagram"} before trying again.`;
  // Each Facebook / Instagram target with the account it went (or goes) to and the post's link: the same facts as the text, as data.
  let posts: unknown;
  let detail: Record<string, unknown> | undefined;
  if (chatRun) {
    const run = chatRun;
    let result;
    try {
      result = await withTimeout(withActor(actor, () => watchInDoubt(doubt, () => spec.chat.execute(run.ctx, run.data))), run.ctx.deadline - Date.now());
    } catch (e) {
      if (e instanceof ToolRefusal) {
        await giveBackSlots(auth.tenantId, slots.taken);
        return done(false, (await refusedSentence(e.message)) + skipped, "refused");
      }
      // The wait ended while the work may still go on (a post being published): the places stay taken and nobody should repeat it blindly.
      if (e instanceof Error && e.name === "TimeoutError") return done(false, mayBeThere + skipped, "unknown");
      console.error("[mcp] write failed:", spec.name, e instanceof Error ? e.name : "unknown");
      await giveBackSlots(auth.tenantId, slots.taken);
      return done(false, w.refuse.internal + skipped, "error");
    }
    if (!result.ok) {
      // A Facebook call that was cut off may still have posted: the places stay taken and the same request_id will not run again.
      if (doubt.inDoubt) return done(false, mayBeThere + skipped, "unknown");
      await giveBackSlots(auth.tenantId, slots.taken);
      // No card exists here: a sentence about one is replaced by what was really in the way.
      const why = isStaleWords(result.text) ? ((await refusalOf(() => withActor(actor, () => spec.chat.card(run.ctx, run.data)))) ?? NOT_CHECKED) : result.text;
      return done(false, (await refusedSentence(why)) + skipped, "failed");
    }
    resultText = result.text;
    posts = (result.data as { posts?: unknown } | undefined)?.posts;
    // What a setting or a send tool wants the AI app to read next (the saved lists, the kind sent): small data, never a token or a number.
    if (spec.kind !== "post" && result.data && typeof result.data === "object" && !Array.isArray(result.data)) detail = result.data as Record<string, unknown>;
  }
  // YouTube, in the same one action: on its own a failure gives the places back (unless it may still go through); after a Facebook /
  // Instagram post that went out, the call stays a success and the YouTube line says what happened.
  let ytData: Record<string, unknown> | null = null;
  if (youtube) {
    const yt = await uploadYouTube(who(c), youtube);
    if (!yt.ok && !chatRun) {
      if (yt.reason !== "unknown") await giveBackSlots(auth.tenantId, slots.taken);
      return done(false, yt.sentence, yt.reason);
    }
    ytData = yt.ok ? yt.data : { platform: "youtube", ok: false };
    resultText = [resultText, yt.ok ? yt.text : yt.sentence].filter(Boolean).join("\n");
  }
  const left = await leftToday(auth.tenantId);
  // A Free workspace with 5 or fewer of the month's posts left (10 for replies and messages) hears it now, with the pay link; unlimited plans never do.
  const warn = monthWarning(auth.tenantId, spec.kind, slots.used, undefined, auth.client);
  const body = { ok: true, tool: spec.name, ...(story ? { surface: "story" } : {}), ...(carousel ? { carousel: carousel.length } : {}), ...(Array.isArray(posts) ? { posts } : {}), ...(detail ? { result: detail } : {}), ...(ytData ? { youtube: ytData } : {}), ...(warn ? { free_left: warn.free_left, free_left_for: warn.kind } : {}), ...(left ? { leftToday: spec.kind === "post" ? { posts: left.posts, changes: left.changes } : spec.kind === "change" ? { changes: left.changes } : { repliesAndMessages: left.outbound, changes: left.changes } } : {}) };
  const warnNote = warn ? `\n${warn.sentence}` : "";
  // A Story takes neither of these two settings of post_now and schedule_post: said, never dropped without a word (post_instagram names its own).
  const unused = story && (spec.name === "post_now" || spec.name === "schedule_post") ? [...(args.facebook_video === "reel" || args.facebook_video === "video" ? ["facebook_video"] : []), ...(args.ai_generated === true ? ["ai_generated (the AI label)"] : [])] : [];
  const unusedNote = unused.length ? ` ${unused.join(" and ")} ${unused.length > 1 ? "were" : "was"} not used: a Story has no such setting.` : "";
  const storyNote = story ? `\nThis is a Story: it is public for 24 hours and has no caption${storyCaptionDropped ? " (the caption you gave was not used)" : ""}. Do not call it a post.${unusedNote}` : "";
  const carouselNote = carousel ? `\nThis is one carousel post of ${carousel.length} files, in the order given. Do not call it several posts.` : "";
  const note = stripped ? "\nLinks, phone numbers or @handles in your text were removed because only the owner may add them." : "";
  // Facebook / Instagram are posted; the TikTok part, if asked for, is a link for the person.
  const made = tiktok ? await tiktokLink(who(c), tiktok) : null;
  const processingNote = Array.isArray(posts) && posts.some((x) => (x as { pending?: boolean })?.pending) ? "\nA post marked pending is still processing and is not live yet; it finishes by itself, do not post it again." : "";
  // A Facebook video that went out as a Reel is a Reel: never call it a normal video post (it can still be processing for a minute).
  const reelNote = Array.isArray(posts) && posts.some((x) => (x as { reel?: boolean })?.reel) ? "\nThe Facebook video was published as a Facebook Reel (reel: true). Call it a Reel; it can take a minute to show on the Page." : "";
  const ttNote = made ? (made.ok ? "\nTikTok was not posted: the user must open the personal link and press Post." : `\nThe TikTok link could not be made: ${made.sentence}`) : "";
  // The paid plan ends in a few days: said once a day, after what was done.
  // Only whoever may pay is told here: a staff member's post must not use up the day's one notice.
  const endNote = can(auth.role, "billing") ? await planEndNote(auth.tenantId, slots.ending, auth.client) : "";
  // The pieces, the page's address and the renewal link are for the AI app only: the audit log keeps no link.
  return done(true, `${wrapForModel(body, { untrusted: false })}\n${resultText}${privateLeft}${storyNote}${carouselNote}${processingNote}${reelNote}${warnNote}${note}${ttNote}`, undefined, `${removedNote(removed)}${made?.ok ? `\n${made.text}` : ""}${endNote}`);
}

export function toolFor(spec: Spec): McpToolDef {
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    scope: spec.scope,
    inputSchema: spec.inputSchema,
    annotations: spec.annotations,
    async run(args, c) {
      // The scope and the role are checked here too, not only when the tool is listed.
      if (!hasScope(c.auth.scopes, spec.scope)) return { ...refuse(w.refuse.scope), needsScope: spec.scope };
      const also = spec.alsoScope?.(args);
      if (also && !hasScope(c.auth.scopes, also)) return { ...refuse(w.refuse.scope), needsScope: also };
      if (!roleMayUse(c.auth.role, spec.chat) || !canUseAssistant(c.auth.role)) return refuse("This workspace role may not use this tool.");
      // send_message with a picture, a video or a post card goes through the derived tool of send-media.ts; the text one needs its text.
      let active = spec;
      if (spec.name === "send_message") {
        if (wantsMedia(args)) active = mediaSpecOf(spec);
        else if (typeof args.text !== "string" || !args.text.trim()) return refuse("text is required unless media_id, media_url or ig_post is given.");
      }
      // facebook_account / instagram_account: the whole call acts as those accounts (the chat's checks and the publishing honour it).
      let choice: AccountChoice = {};
      if (active.kind === "post" || ACCOUNT_ARGS.some(([arg]) => typeof args[arg] === "string" && (args[arg] as string).trim())) {
        const chosen = await chosenAccounts(args, c.auth.tenantId).catch(() => null);
        if (!chosen) return refuse(w.refuse.internal);
        if (!chosen.ok) return refuse(chosen.sentence);
        choice = chosen.choice;
      }
      const given = typeof args.request_id === "string" ? args.request_id.trim() : "";
      // A replay gives the first answer back word for word, so ChatGPT's ids are kept apart: it never reads an answer another app got with the payment link.
      const rid = given ? sha256hex(`${c.auth.tenantId}:${spec.name}:${given}${c.auth.client ? `:${c.auth.client}` : ""}`) : undefined;
      if (rid) {
        const earlier = await earlierResult(c.auth.tenantId, rid);
        if (earlier?.kind === "unknown") return refuse(IN_DOUBT_SENTENCE);
        if (earlier?.kind === "done") return { text: `${earlier.text}\nThis request_id was already done: nothing was done again.` };
        const running = inFlight.get(rid);
        if (running) return running;
      }
      const job = withAccounts(choice, () => perform(active, args, c, rid)).catch((): McpToolResult => refuse(w.refuse.internal));
      if (!rid) return job;
      inFlight.set(rid, job);
      try {
        return await job;
      } finally {
        inFlight.delete(rid);
      }
    },
  };
}

export const writeTools: McpToolDef[] = SPECS.map(toolFor);
