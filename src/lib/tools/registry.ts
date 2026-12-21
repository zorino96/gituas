// The ONE registry of what Gituas can do for a workspace. A capability is written once, as a chat tool (defineRead / defineWrite: zod schema,
// description, risk, permission, the words of its card in ckb / ar / en), and both front doors read it:
//   - the in-app chat offers `ALL_TOOLS` (src/lib/chat/tools/index.ts) as they are;
//   - /mcp (src/lib/mcp/tools) wraps the very same objects, adding only what a connector needs (a scope, request_id replay, the day's fences, the
//     audit row, account arguments) and never the card, because /mcp has no screen.
// Neither wrapper contains tool logic. New platform capabilities are added here as tools, never as buttons or screens.
//
// This file says HOW each chat tool reaches /mcp, so a test (tests/tools/registry.test.ts) can prove that the two lists cannot drift apart.
import { ALL_TOOLS } from "@/lib/chat/tools";
import type { ChatTool } from "@/lib/chat/types";

/** Every tool the chat has: the registry. */
export const REGISTRY: readonly ChatTool[] = ALL_TOOLS;

/**
 * The chat tools that /mcp serves under another name. (Most have the same name on both sides; the exceptions are these.)
 */
export const MCP_NAME_OF: Readonly<Record<string, string>> = {
  show_accounts: "list_accounts",
  get_plan_usage: "get_plan",
};

/**
 * Chat tools that /mcp reaches through ANOTHER /mcp tool's arguments, not as a tool of their own (the AI app keeps one `post_now`).
 * post_youtube and post_tiktok are post_now with platforms youtube / tiktok; send_message_media is send_message with media_id, media_url or ig_post.
 */
export const MCP_VIA: Readonly<Record<string, string>> = {
  post_youtube: "post_now",
  post_tiktok: "post_now",
  send_message_media: "send_message",
};

/** /mcp tools that have no chat tool of the same capability on purpose: the chat does these with its own screens (accounts buttons, attachments).
 * read_message_file: the chat hears Instagram / Messenger voice notes inside get_conversation; a chat tool that shows a customer's picture is still to come. */
export const MCP_ONLY: readonly string[] = ["list_media", "get_connect_link", "get_upload_link", "add_file_from_url", "read_message_file"];

/** What /mcp never offers, whatever the chat does: money, autopilot, disconnecting and order status stay in the app.
 * "destructive" chat tools reach /mcp only with a confirm_token step (delete_facebook_post, delete_whatsapp_template, delete_rule).
 * Standing rules (create_rule, resume_rule ...) ARE on /mcp since 2026-12-16 (owner's order), behind a confirm_token: src/lib/mcp/tools/rules.ts. */
export const MCP_NEVER_RISKS: readonly string[] = ["money", "destructive"];

/** Telegram chat tools that never reach /mcp: no voice on /mcp (owner rule), and disconnecting stays in the app. The other Telegram chat tools keep their name on /mcp. */
export const MCP_CHAT_ONLY: readonly string[] = ["send_telegram_voice", "disconnect_telegram"];

/** The name /mcp gives a chat tool, or null when /mcp does not serve it as a tool of its own. */
export function mcpNameOf(toolName: string): string | null {
  if (MCP_VIA[toolName] || MCP_CHAT_ONLY.includes(toolName)) return null;
  return MCP_NAME_OF[toolName] ?? toolName;
}
