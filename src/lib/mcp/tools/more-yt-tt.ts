// The /mcp face of the YouTube and TikTok Batch 2 tools (G-53 to G-62): get_youtube_video_stats, set_youtube_thumbnail, and post_youtube and
// post_tiktok with their extra settings (YouTube tags, category, languages, paid product placement; TikTok photo music and video cover frame).
//
// The tools themselves are chat tools (src/lib/chat/tools/more-yt-tt.ts and writes-extra.ts): ONE definition that the in-app chat and /mcp both use, so
// the name, the arguments, the description and the result are the chat's. This file only gives each its MCP face (title, hints, scope) and, for a write,
// runs it through the very same `perform` of writes.ts: the scope and the role are checked, the day's fences are taken, the same request_id within
// 10 minutes gives the first answer back, links, phone numbers and @handles the owner never typed are removed from the text, and every call is written
// to the audit log. Over /mcp a file is a media id (list_media, get_upload_link), never an attachment.
//
// post_now still uploads to YouTube and prepares TikTok with its own arguments; these two tools are for when the extra settings matter.
import { z } from "zod";
import { getYoutubeVideoStats, setYoutubeThumbnail } from "@/lib/chat/tools/more-yt-tt";
import { post_tiktok, post_youtube } from "@/lib/chat/tools/writes-extra";
import type { WriteTool } from "@/lib/chat/types";
import { READ_LIVE, runChat, shapeOf } from "@/lib/mcp/tools/reads";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import type { Spec } from "@/lib/mcp/tools/writes";

/** Public at once and not undoable through this connector. */
const SEND = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
/** Nothing is published: a link or a setting the person finishes or changes again. */
const LOW = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

const requestId = z.string().trim().min(1).max(100).optional().describe("Optional. A unique id you make up for this action: the same id within 10 minutes returns the first result and does nothing twice. Use it when you retry.");
const youtubeAccount = z.string().trim().min(1).max(120).optional().describe("Optional. The YouTube channel to act as: its id exactly as list_accounts gives it. Needed when several channels are connected.");
const refuse = (text: string) => ({ text, isError: true as const });

const shapeOfWrite = (tool: WriteTool): Record<string, z.ZodType> => (tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).shape;
const pick = (a: Record<string, unknown>, keys: string[]): Record<string, unknown> => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

// --- the read ---------------------------------------------------------------------------------------------------------------------------------

const statsFace: McpToolDef = {
  name: getYoutubeVideoStats.name,
  title: "How the YouTube videos did",
  description: getYoutubeVideoStats.description,
  scope: "read",
  inputSchema: shapeOf(getYoutubeVideoStats),
  annotations: READ_LIVE,
  run: (args, c) => runChat(getYoutubeVideoStats, args, c, null),
};

// --- the writes -------------------------------------------------------------------------------------------------------------------------------

const MEDIA_NOTE = " Over this connector a file is its media id (from list_media or get_upload_link).";

const thumbKeys = ["video_id", "youtube_account"];
const thumbSpec: Spec = {
  name: setYoutubeThumbnail.name,
  title: "Set a YouTube video's thumbnail",
  annotations: LOW,
  description: setYoutubeThumbnail.description.replace('image: the id of the attached picture, for example "a1" (JPEG or PNG; over /mcp the media id of an uploaded picture).', "image: the media id of an uploaded JPEG or PNG picture (from list_media or get_upload_link).") + " It is public at once, so show the user the picture and get a clear yes first.",
  scope: "post",
  kind: "change",
  chat: setYoutubeThumbnail,
  inputSchema: {
    video_id: shapeOfWrite(setYoutubeThumbnail).video_id,
    image: z.string().trim().min(1).max(60).describe("The media id of the JPEG or PNG picture to use, from list_media or get_upload_link."),
    youtube_account: youtubeAccount,
    request_id: requestId,
  },
  toChat: (a, m) => ({ ...pick(a, thumbKeys), ...(m ? { image: m.id } : {}) }),
};

const { video: _video, ...ytShape } = shapeOfWrite(post_youtube);
const ytKeys = Object.keys(ytShape);
const youtubeSpec: Spec = {
  name: post_youtube.name,
  title: "Upload a video to YouTube with options",
  annotations: SEND,
  description:
    post_youtube.description.replace("video: the id of the attached video, for example \"a1\".", "video: the media id of the uploaded video.") +
    MEDIA_NOTE +
    " It is public at once (unless private) and cannot be undone through this connector, so the user should confirm the title and the settings first. Counts against the workspace's monthly post allowance (30 posts a month on the Free plan; a paid plan has no count limit). Links, phone numbers and @handles the owner did not write are removed.",
  scope: "post",
  kind: "post",
  chat: post_youtube,
  inputSchema: {
    video: z.string().trim().min(1).max(60).describe("The media id of the video to upload, from list_media or get_upload_link."),
    ...ytShape,
    youtube_account: youtubeAccount,
    request_id: requestId,
  },
  toChat: (a, m) => ({ ...(m ? { video: m.id } : {}), ...pick(a, ytKeys) }),
};

const { media: _media, ...ttShape } = shapeOfWrite(post_tiktok);
const ttKeys = Object.keys(ttShape);
const tiktokSpec: Spec = {
  name: post_tiktok.name,
  title: "Prepare a TikTok post with options",
  annotations: LOW,
  description:
    post_tiktok.description.replace("media: the ids of the attached files, for example [\"a1\"]:", "media: the media ids of the uploaded files:") +
    MEDIA_NOTE +
    " Nothing is posted: the link goes to the user, who presses Post on TikTok's own page.",
  scope: "post",
  kind: "post",
  chat: post_tiktok,
  inputSchema: {
    media: z.array(z.string().trim().min(1).max(60)).min(1).max(10).describe("The media ids of the files, from list_media or get_upload_link: ONE video, or 2 to 10 JPEG pictures for a photo post."),
    ...ttShape,
    request_id: requestId,
  },
  toChat: (a, m) => {
    const n = Array.isArray(a.media) ? a.media.length : m ? 1 : 0;
    return { media: Array.from({ length: n }, (_, i) => `a${i + 1}`), ...pick(a, ttKeys) };
  },
};

/** Each spec as a tool whose body is loaded on first use, so this file never needs writes.ts while the tool list is built. */
const writeFace = (s: Spec): McpToolDef => ({
  name: s.name,
  title: s.title,
  description: s.description,
  scope: s.scope,
  inputSchema: s.inputSchema,
  annotations: s.annotations,
  async run(args, c) {
    let a: Record<string, unknown> = args;
    // The file of the call goes in the places writes.ts reads a file from (media_id, or media_ids for several).
    if (s.name === "set_youtube_thumbnail") a = { ...args, media_id: args.image };
    if (s.name === "post_youtube") a = { ...args, media_id: args.video };
    if (s.name === "post_tiktok") {
      const ids = Array.isArray(args.media) ? (args.media as string[]) : [];
      if (!ids.length) return refuse("post_tiktok needs media: one video or 2 to 10 pictures (media ids from list_media or get_upload_link).");
      a = ids.length === 1 ? { ...args, media_id: ids[0] } : { ...args, media_ids: ids };
    }
    const { toolFor } = await import("@/lib/mcp/tools/writes");
    return toolFor(s).run(a, c);
  },
});

export const moreYtTtTools: McpToolDef[] = [statsFace, writeFace(thumbSpec), writeFace(youtubeSpec), writeFace(tiktokSpec)];
