// The /mcp face of the Instagram Batch 2 tools (G-34 to G-45): post_instagram (cover, collaborators, tags, alt text, AI label, location, trial Reel,
// audio name, first comment), comment_on_instagram_post, set_instagram_comments, delete_instagram_comment, reply_to_instagram_mention, hide_comment,
// list_instagram_mentions, get_instagram_story_insights, get_instagram_best_time and get_instagram_profile.
//
// The tools themselves are chat tools (src/lib/chat/tools/more-ig.ts): ONE definition that the in-app chat and /mcp both use, so the name, the
// arguments and the result are the chat's; the description is /mcp's own (text.ts). This file only gives each its MCP face (title, hints, scope) and, for a write, runs it
// through the very same `perform` of writes.ts: the scope and the role are checked, the day's fences are taken, the same request_id within 10
// minutes gives the first answer back, links, phone numbers and @handles the owner never typed are removed from the text, and every call is written
// to the audit log. Over /mcp a file is a media id (list_media, get_upload_link), never an attachment.
import { z } from "zod";
import {
  commentOnInstagramPost,
  deleteInstagramComment,
  getInstagramBestTime,
  getInstagramProfile,
  getInstagramStoryInsights,
  listInstagramMentions,
  postInstagram,
  replyToInstagramMention,
  setInstagramComments,
} from "@/lib/chat/tools/more-ig";
import type { ReadTool, WriteTool } from "@/lib/chat/types";
import { db } from "@/lib/db";
import { READ_LIVE, runChat, shapeOf } from "@/lib/mcp/tools/reads";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { ACCOUNT_TEXT, COMMENT_TEXT, MEDIA_URL_TEXT, REQUEST_ID_TEXT, toolText } from "@/lib/mcp/tools/text";
import type { Spec } from "@/lib/mcp/tools/writes";

/** Public or outbound at once and not undoable through this connector. */
const SEND = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
/** Switches off or hides something people can see now (a post's comments, a comment), even though it can be switched back. */
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const requestId = z.string().trim().min(1).max(100).optional().describe(REQUEST_ID_TEXT);

const shapeOfWrite = (tool: WriteTool): Record<string, z.ZodType> => (tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).shape;
const refuse = (text: string) => ({ text, isError: true as const });

// --- reads ------------------------------------------------------------------------------------------------------------------------------------

const READ_FACE: [ReadTool, string][] = [
  [listInstagramMentions, "Posts that tagged the Instagram account"],
  [getInstagramStoryInsights, "Instagram Story numbers"],
  [getInstagramBestTime, "When Instagram followers are online"],
  [getInstagramProfile, "Instagram profile and bio check"],
];

const readFace = ([tool, title]: [ReadTool, string]): McpToolDef => ({
  name: tool.name,
  title,
  description: toolText(tool.name),
  scope: "read",
  inputSchema: shapeOf(tool),
  annotations: READ_LIVE,
  run: (args, c) => runChat(tool, args, c, null),
});

// --- writes -----------------------------------------------------------------------------------------------------------------------------------

/** A Spec of writes.ts for a tool that is not a post: the chat tool's arguments are the MCP arguments, plus a request id. */
function plainSpec(def: { chat: WriteTool; title: string; annotations: McpToolDef["annotations"]; kind: Spec["kind"]; shape?: Record<string, z.ZodType> }): Spec {
  const keys = Object.keys(def.shape ?? shapeOfWrite(def.chat));
  return {
    name: def.chat.name,
    title: def.title,
    annotations: def.annotations,
    description: toolText(def.chat.name),
    scope: "reply",
    kind: def.kind,
    chat: def.chat,
    inputSchema: { ...(def.shape ?? shapeOfWrite(def.chat)), request_id: requestId },
    // The chat tool's schema is strict: only its own fields go in.
    toChat: (a) => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])),
  };
}

// post_instagram: a file is a media id or a storage address (the chat's `media` / `cover` attachment ids are not used here).
const { media: _media, cover: _cover, ...postShape } = shapeOfWrite(postInstagram);
const POST_KEYS = Object.keys(postShape);
const postSpec: Spec = {
  name: "post_instagram",
  title: "Publish an Instagram photo, Reel or Story with options",
  annotations: SEND,
  description: toolText("post_instagram"),
  scope: "post",
  kind: "post",
  chat: postInstagram,
  inputSchema: {
    ...postShape,
    media_id: z.string().trim().min(1).max(60).optional().describe("The media id of the uploaded picture (JPEG) or video to post."),
    media_url: z.string().trim().max(1000).optional().describe(MEDIA_URL_TEXT),
    cover_media_id: z.string().trim().min(1).max(60).optional().describe("Reel only: the media id of an uploaded JPEG picture to use as the cover."),
    request_id: requestId,
  },
  toChat: (a, m) => ({
    ...(m ? { media: m.id } : {}),
    ...Object.fromEntries(POST_KEYS.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])),
  }),
};

const specs: Spec[] = [
  postSpec,
  plainSpec({ chat: commentOnInstagramPost, title: "Comment on an own Instagram post", annotations: SEND, kind: "reply" }),
  plainSpec({ chat: setInstagramComments, title: "Turn comments on or off for a post", annotations: CHANGE, kind: "change" }),
  plainSpec({
    chat: deleteInstagramComment,
    title: "Delete an Instagram comment",
    annotations: SEND,
    kind: "change",
  }),
  plainSpec({
    chat: replyToInstagramMention,
    title: "Reply to an Instagram mention",
    annotations: SEND,
    kind: "reply",
    shape: {
      post: z.string().trim().min(1).max(120).optional().describe("The id of a tagged post whose caption mentions the account, as the mentions list returns it. This or comment, not both."),
      comment: z.string().trim().min(1).max(120).optional().describe("The id of a comment that mentions the account. This or post, not both."),
      text: z.string().trim().min(1).max(2200).describe("The text of the public reply."),
      instagram_account: z.string().trim().min(1).max(120).optional().describe(ACCOUNT_TEXT.instagram),
    },
  }),
];

/** Each spec as a tool whose body is loaded on first use, so this file never needs writes.ts while the tool list is built. */
const writeFace = (s: Spec): McpToolDef => ({
  name: s.name,
  title: s.title,
  description: s.description,
  scope: s.scope,
  inputSchema: s.inputSchema,
  annotations: s.annotations,
  async run(args, c) {
    let a = args;
    if (s.name === "post_instagram") {
      const given = [args.media_id, args.media_url].some((x) => typeof x === "string" && x.trim());
      if (!given) return refuse("post_instagram needs a file: give media_id (from list_media or get_upload_link) or media_url.");
      const coverId = typeof args.cover_media_id === "string" ? args.cover_media_id.trim() : "";
      if (coverId) {
        if (typeof args.cover_url === "string" && args.cover_url.trim()) return refuse("Give cover_media_id or cover_url, not both.");
        const row = await db.mcpMedia.findFirst({ where: { id: coverId, tenantId: c.auth.tenantId }, select: { url: true, kind: true } });
        if (!row || row.kind !== "image") return refuse("cover_media_id must be a picture uploaded to this workspace (see list_media).");
        a = { ...args, cover_url: row.url };
      }
    }
    const { toolFor } = await import("@/lib/mcp/tools/writes");
    return toolFor(s).run(a, c);
  },
});

/**
 * hide_comment is a chat tool that /mcp did not serve yet (the audit's MCP gap): hides one comment on Facebook or Instagram, or shows it again.
 * Reversible, so no confirmation step. The real chat tool is found when the tool runs (a thin stand-in here keeps the tool list light).
 */
const realHide = async (): Promise<WriteTool> => {
  const { WRITE_TOOLS } = await import("@/lib/chat/tools/writes");
  const t = WRITE_TOOLS.find((x) => x.name === "hide_comment");
  if (!t) throw new Error("mcp more-ig: chat tool missing: hide_comment");
  return t;
};
const hideSchema = z.object({ platform: z.enum(["FB", "IG"]), comment: z.string().trim().min(1).max(120), hidden: z.boolean() }).strict();
const hideChat: WriteTool = {
  name: "hide_comment",
  description: "Hide a comment on one of the account's posts, or show a hidden one again (hidden: false).",
  schema: hideSchema,
  kinds: ["shop"],
  permission: "engage",
  risk: "low",
  label: (lang) => ({ ckb: "کۆمێنتەکە ئامادە دەکەم…", ar: "أجهّز التعليق…", en: "Preparing the comment…" })[lang],
  card: async (ctx, args) => (await realHide()).card(ctx, args),
  execute: async (ctx, args) => (await realHide()).execute(ctx, args),
};
const hideSpec: Spec = {
  name: "hide_comment",
  title: "Hide or show a comment",
  annotations: CHANGE,
  description: toolText("hide_comment"),
  scope: "reply",
  kind: "change",
  chat: hideChat,
  inputSchema: {
    platform: z.enum(["FB", "IG"]).describe("FB = a Facebook Page comment, IG = an Instagram comment."),
    comment: z.string().trim().min(1).max(120).describe(COMMENT_TEXT),
    hidden: z.boolean().describe("true hides the comment, false shows a hidden one again."),
    request_id: requestId,
  },
  toChat: (a) => ({ platform: a.platform, comment: a.comment, hidden: a.hidden }),
};

export const moreIgTools: McpToolDef[] = [...READ_FACE.map(readFace), ...specs.map(writeFace), writeFace(hideSpec)];
