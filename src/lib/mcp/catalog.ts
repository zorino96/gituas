// The public face of the MCP server's tools: name, title, description, platform and hints, built from the same list the
// server registers (src/lib/mcp/tools/index.ts), so the website, llms.txt and the server card can never disagree with
// the server. Nothing the server registers is left out. No input schemas are exposed here.

import { mcpTools } from "@/lib/mcp/tools";
import type { McpScope } from "@/lib/mcp/tokens";
import type { McpPlatform } from "@/lib/site/langs";

export interface PublicTool {
  name: string;
  title: string;
  description: string;
  /** The one platform the tool works on, or "general" when it works across platforms or on the workspace itself. */
  platform: McpPlatform | "general";
  readOnly: boolean;
  destructive: boolean;
  openWorld: boolean;
  scope: McpScope;
}

type P = McpPlatform | "general";

/** Explicit, never guessed from the name: a new tool without an entry here fails tests/mcp/catalog.test.ts. */
export const NAME_TO_PLATFORM: Record<string, P> = {
  // Across platforms or the workspace itself.
  list_accounts: "general",
  list_scheduled_posts: "general",
  list_comments: "general",
  list_conversations: "general",
  read_message_file: "general",
  get_insights: "general",
  list_media: "general",
  get_plan: "general",
  get_connect_link: "general",
  get_upload_link: "general",
  add_file_from_url: "general",
  get_coming_soon: "general",
  post_now: "general",
  schedule_post: "general",
  reply_to_comment: "general",
  reply_to_comments: "general",
  hide_comment: "general",
  send_message: "general",
  private_reply: "general",
  // The owner's automatic rules (any platform the shop is on).
  list_rules: "general",
  get_rule: "general",
  preview_rule: "general",
  list_rule_runs: "general",
  create_rule: "general",
  pause_rule: "general",
  resume_rule: "general",
  delete_rule: "general",
  // Facebook
  list_facebook_posts: "facebook",
  get_page_info: "facebook",
  get_messenger_profile: "facebook",
  get_page_signals: "facebook",
  react_to_message: "facebook",
  send_typing_or_seen: "facebook",
  edit_facebook_post: "facebook",
  delete_facebook_post: "facebook",
  set_messenger_profile: "facebook",
  update_page_info: "facebook",
  block_page_user: "facebook",
  like_page_comment: "facebook",
  edit_page_comment: "facebook",
  post_facebook_geo: "facebook",
  // Instagram
  get_post_insights: "instagram",
  get_ice_breakers: "instagram",
  set_ice_breakers: "instagram",
  set_persistent_menu: "instagram",
  list_instagram_mentions: "instagram",
  get_instagram_story_insights: "instagram",
  get_instagram_best_time: "instagram",
  get_instagram_profile: "instagram",
  post_instagram: "instagram",
  comment_on_instagram_post: "instagram",
  set_instagram_comments: "instagram",
  delete_instagram_comment: "instagram",
  reply_to_instagram_mention: "instagram",
  // WhatsApp
  get_whatsapp_ice_breakers: "whatsapp",
  set_whatsapp_ice_breakers: "whatsapp",
  get_shop_location: "whatsapp",
  set_shop_location: "whatsapp",
  send_shop_location: "whatsapp",
  list_whatsapp_templates: "whatsapp",
  create_whatsapp_template: "whatsapp",
  edit_whatsapp_template: "whatsapp",
  delete_whatsapp_template: "whatsapp",
  send_whatsapp_template: "whatsapp",
  get_order_notices: "whatsapp",
  set_order_notices: "whatsapp",
  send_order_notice: "whatsapp",
  list_whatsapp_phone_contacts: "whatsapp",
  request_whatsapp_phone: "whatsapp",
  get_whatsapp_profile: "whatsapp",
  set_whatsapp_profile: "whatsapp",
  get_whatsapp_health: "whatsapp",
  get_whatsapp_analytics: "whatsapp",
  get_message_status: "whatsapp",
  send_whatsapp_interactive: "whatsapp",
  send_whatsapp_extra: "whatsapp",
  block_whatsapp_user: "whatsapp",
  create_whatsapp_qr: "whatsapp",
  // TikTok
  get_tiktok_boost_brief: "tiktok",
  get_tiktok_creator_info: "tiktok",
  list_tiktok_posts: "tiktok",
  get_tiktok_post_status: "tiktok",
  post_tiktok: "tiktok",
  // YouTube
  get_youtube_video_stats: "youtube",
  set_youtube_thumbnail: "youtube",
  post_youtube: "youtube",
};

/** Every tool the server registers, in the server's order. */
export function publicTools(): PublicTool[] {
  return mcpTools.map((t) => {
    const platform = NAME_TO_PLATFORM[t.name];
    if (!platform) throw new Error(`mcp catalog: no platform for tool ${t.name}`);
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      platform,
      readOnly: t.annotations.readOnlyHint,
      destructive: t.annotations.destructiveHint,
      openWorld: t.annotations.openWorldHint,
      scope: t.scope,
    };
  });
}

/** The tools of one platform ("general" for the cross-platform ones). */
export const toolsFor = (p: P): PublicTool[] => publicTools().filter((t) => t.platform === p);

export const toolCount = (): number => mcpTools.length;
