// The /mcp face of the Facebook Batch 2 tools (OC-3-FB: G-46, G-48 to G-52): react_to_message, send_typing_or_seen, edit_facebook_post,
// delete_facebook_post, set_messenger_profile, update_page_info, block_page_user, like_page_comment, edit_page_comment, post_facebook_geo, and the reads
// list_facebook_posts, get_page_info, get_messenger_profile and get_page_signals.
//
// The tools themselves are chat tools (src/lib/chat/tools/more-fb.ts): ONE definition that the in-app chat and /mcp both use, so the name, the
// arguments and the result are the chat's; the description is /mcp's own (text.ts). This file only gives each its MCP face (title, hints, scope, request_id, the account
// argument) and, for a write, runs it through the very same `perform` of writes.ts: the scope and the role are checked, the day's fences are taken,
// the same request_id within 10 minutes gives the first answer back, links, phone numbers and @handles the owner never typed are removed from the
// text, and every call is written to the audit log. Deleting a post, editing a live post and blocking a person take a second call with the confirm_token the first call returned.
import { z } from "zod";
import { MORE_FB_READ_TOOLS, MORE_FB_WRITE_TOOLS } from "@/lib/chat/tools/more-fb";
import type { ReadTool, WriteTool } from "@/lib/chat/types";
import { READ_LIVE, runChat, shapeOf } from "@/lib/mcp/tools/reads";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { ACCOUNT_TEXT, REQUEST_ID_TEXT, toolText } from "@/lib/mcp/tools/text";
import type { Spec } from "@/lib/mcp/tools/writes";

/** Public or outbound at once and not undoable through this connector. */
const SEND = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
/** Replaces something the Page already shows (its info, its Messenger profile), or reaches the customer at once (typing, seen). */
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const requestId = z.string().trim().min(1).max(100).optional().describe(REQUEST_ID_TEXT);
const facebookAccount = z.string().trim().min(1).max(120).optional().describe(ACCOUNT_TEXT.facebook);
const instagramAccount = z.string().trim().min(1).max(120).optional().describe(ACCOUNT_TEXT.instagram);

const FACE: Record<string, { title: string; read: boolean }> = {
  list_facebook_posts: { title: "List the Facebook Page's posts", read: true },
  get_page_info: { title: "Facebook Page info", read: true },
  get_messenger_profile: { title: "Messenger welcome, menu and quick questions", read: true },
  get_page_signals: { title: "Shares, mentions and reviews of the Page", read: true },
};

const readFace = (tool: ReadTool): McpToolDef => ({
  name: tool.name,
  title: FACE[tool.name]!.title,
  description: toolText(tool.name),
  scope: "read",
  inputSchema: shapeOf(tool),
  annotations: READ_LIVE,
  run: (args, c) => runChat(tool, args, c, null),
});

const chatWrite = (name: string): WriteTool => {
  const t = MORE_FB_WRITE_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`mcp more-fb: chat tool missing: ${name}`);
  return t;
};
const shapeOfWrite = (tool: WriteTool): Record<string, z.ZodType> => (tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).shape;

/** A Spec of writes.ts: the chat tool's arguments are the MCP arguments, plus a request id and the account argument. */
function spec(def: { name: string; title: string; annotations: McpToolDef["annotations"]; scope: Spec["scope"]; kind: Spec["kind"]; account?: "facebook" | "instagram" | "both" }): Spec {
  const chat = chatWrite(def.name);
  const shape = shapeOfWrite(chat);
  const keys = Object.keys(shape);
  const accounts: Record<string, z.ZodType> = {
    ...(def.account === "facebook" || def.account === "both" || def.account === undefined ? { facebook_account: facebookAccount } : {}),
    ...(def.account === "instagram" || def.account === "both" ? { instagram_account: instagramAccount } : {}),
  };
  return {
    name: def.name,
    title: def.title,
    annotations: def.annotations,
    description: toolText(def.name),
    scope: def.scope,
    kind: def.kind,
    chat,
    inputSchema: { ...shape, ...accounts, request_id: requestId },
    // The chat tool's schema is strict: only its own fields go in.
    toChat: (a) => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])),
  };
}

const SPECS: Spec[] = [
  spec({ name: "react_to_message", title: "React to a customer's message", annotations: SEND, scope: "message", kind: "message", account: "both" }),
  spec({ name: "send_typing_or_seen", title: "Show typing or seen in a chat", annotations: CHANGE, scope: "message", kind: "change", account: "both" }),
  spec({ name: "edit_facebook_post", title: "Edit a published Facebook post", annotations: SEND, scope: "post", kind: "change" }),
  spec({ name: "delete_facebook_post", title: "Delete a published Facebook post", annotations: SEND, scope: "post", kind: "change" }),
  spec({ name: "set_messenger_profile", title: "Set the Messenger welcome, menu and quick questions", annotations: CHANGE, scope: "message", kind: "change" }),
  spec({ name: "update_page_info", title: "Change the Facebook Page info", annotations: CHANGE, scope: "post", kind: "change" }),
  spec({ name: "block_page_user", title: "Block or unblock a person on the Page", annotations: SEND, scope: "reply", kind: "change" }),
  spec({ name: "like_page_comment", title: "Like a comment as the Page", annotations: SEND, scope: "reply", kind: "reply" }),
  spec({ name: "edit_page_comment", title: "Edit the Page's own comment", annotations: SEND, scope: "reply", kind: "reply" }),
  spec({ name: "post_facebook_geo", title: "Post on Facebook for chosen countries only", annotations: SEND, scope: "post", kind: "post" }),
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
    const { toolFor } = await import("@/lib/mcp/tools/writes");
    return toolFor(s).run(args, c);
  },
});

export const moreFbTools: McpToolDef[] = [...MORE_FB_READ_TOOLS.map(readFace), ...SPECS.map(writeFace)];
