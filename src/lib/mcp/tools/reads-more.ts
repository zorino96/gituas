// The read tools of /mcp for the features of Batch 1 of the API coverage plan (G-5 to G-32): how each Instagram post did, TikTok's rules and a post's
// status, the Instagram quick questions and menu, the WhatsApp quick questions and commands, the shop's map pin, the WhatsApp message templates with
// their review result, the automatic order notices, and the contacts imported from the owner's phone.
//
// The tools themselves are chat tools (src/lib/chat/tools/reads-more.ts): ONE definition that the in-app chat and /mcp both use. This file only gives
// each of them its MCP face (title, hints, the scope) and runs it for the token's person, so the name, the arguments and the result
// are the chat's; the description is /mcp's own (text.ts). All of them only read. They never count against a monthly allowance (a read that calls a platform is held by the day's fair-use count, see read-fence.ts), never send and never change a setting.
import { MORE_READ_TOOLS } from "@/lib/chat/tools/reads-more";
import type { ReadTool } from "@/lib/chat/types";
import { READ_LIVE, READ_ONLY, runChat, shapeOf } from "@/lib/mcp/tools/reads";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { toolText } from "@/lib/mcp/tools/text";

/** What MCP adds to a chat read: the short title the directories require, and whether it reads the platform live. */
const FACE: Record<string, { title: string; live: boolean }> = {
  get_post_insights: { title: "How the Instagram posts did", live: true },
  get_tiktok_creator_info: { title: "TikTok rules for the account", live: true },
  list_tiktok_posts: { title: "Recent TikTok posts", live: false },
  get_tiktok_post_status: { title: "TikTok post status", live: true },
  get_ice_breakers: { title: "Instagram quick questions and menu", live: true },
  get_whatsapp_ice_breakers: { title: "WhatsApp quick questions and commands", live: true },
  get_shop_location: { title: "Shop map pin", live: false },
  list_whatsapp_templates: { title: "List WhatsApp templates", live: true },
  get_order_notices: { title: "Automatic order notices", live: false },
  list_whatsapp_phone_contacts: { title: "Contacts from the owner's phone", live: false },
};

function mcpFace(tool: ReadTool): McpToolDef {
  const face = FACE[tool.name];
  if (!face) throw new Error(`mcp reads-more: no MCP face for ${tool.name}`);
  return {
    name: tool.name,
    title: face.title,
    description: toolText(tool.name),
    scope: "read",
    inputSchema: shapeOf(tool),
    annotations: face.live ? READ_LIVE : READ_ONLY,
    run: (args, c) => runChat(tool, args, c, null),
  };
}

export const moreReadTools: McpToolDef[] = MORE_READ_TOOLS.map(mcpFace);
