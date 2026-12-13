// Tool groups: the registry grew by about 25 tools, and a model is sent every tool's description on every call. The tools that only a part of the
// owners need on a given day sit in a group that costs nothing until it is asked for: a small always-on set, plus `more_tools({ group })`, a read
// that opens one group for the rest of the turn (and for the next turns of the same chat, because the history shows the group was used).
// Pure data and two helpers: nothing here touches the database or the network.

export interface ToolGroupInfo {
  /** One line the model reads in more_tools' own description: what is inside. */
  about: string;
  tools: readonly string[];
}

export const TOOL_GROUPS = {
  whatsapp: {
    about: "WhatsApp message templates (list, send, create, edit, delete), the WhatsApp quick questions and commands, automatic order notices, the shop's map pin, asking a buyer for their number, and the contacts imported from the owner's phone.",
    tools: [
      "list_whatsapp_templates",
      "send_whatsapp_template",
      "create_whatsapp_template",
      "edit_whatsapp_template",
      "delete_whatsapp_template",
      "get_whatsapp_ice_breakers",
      "set_whatsapp_ice_breakers",
      "get_order_notices",
      "set_order_notices",
      "send_order_notice",
      "get_shop_location",
      "set_shop_location",
      "send_shop_location",
      "request_whatsapp_phone",
      "list_whatsapp_phone_contacts",
    ],
  },
  whatsapp_more: {
    about: "More WhatsApp: a tap-to-choose list, a link button or a location request to a customer, a contact card, sticker, emoji reaction or quoted reply, a PDF, a spoken voice note, switching the bot on or off in one chat, blocking a customer, the public business profile, a chat QR code, the number's health and limits, message and billing statistics, and whether messages were delivered or read.",
    tools: [
      "send_whatsapp_interactive",
      "send_whatsapp_extra",
      "send_whatsapp_document",
      "send_voice_note",
      "set_chat_bot",
      "block_whatsapp_user",
      "create_whatsapp_qr",
      "set_whatsapp_profile",
      "get_whatsapp_profile",
      "get_whatsapp_health",
      "get_whatsapp_analytics",
      "get_message_status",
    ],
  },
  instagram: {
    about: "How each Instagram post did, the Instagram quick questions and the chat menu (read and set).",
    tools: ["get_post_insights", "get_ice_breakers", "set_ice_breakers", "set_persistent_menu"],
  },
  messaging: {
    about: "A private message to someone who commented, and sending a picture, a video or an Instagram post in a conversation.",
    tools: ["private_reply", "send_message_media"],
  },
  facebook_page: {
    about: "The Facebook Page itself: its posts (list, edit, delete), a post for chosen countries only, the Page's public info and opening hours, the Messenger welcome, menu and quick questions, blocking a person, liking or editing the Page's own comment, typing / seen / reactions in a chat, and the shares, mentions and reviews Facebook reports.",
    tools: [
      "list_facebook_posts",
      "edit_facebook_post",
      "delete_facebook_post",
      "post_facebook_geo",
      "get_page_info",
      "update_page_info",
      "get_messenger_profile",
      "set_messenger_profile",
      "block_page_user",
      "like_page_comment",
      "edit_page_comment",
      "react_to_message",
      "send_typing_or_seen",
      "get_page_signals",
    ],
  },
  video_platforms: {
    about: "Uploading a video to YouTube (tags, category, languages, paid placement), a YouTube video's thumbnail and its numbers (views, likes, comments), preparing a TikTok post (a personal link; photo music, video cover frame), and TikTok's rules, recent posts and a post's status.",
    tools: ["post_youtube", "post_tiktok", "get_tiktok_creator_info", "list_tiktok_posts", "get_tiktok_post_status", "set_youtube_thumbnail", "get_youtube_video_stats"],
  },
} as const satisfies Record<string, ToolGroupInfo>;

export type ToolGroup = keyof typeof TOOL_GROUPS;
export const TOOL_GROUP_NAMES = Object.keys(TOOL_GROUPS) as [ToolGroup, ...ToolGroup[]];

const GROUP_OF = new Map<string, ToolGroup>(TOOL_GROUP_NAMES.flatMap((g) => TOOL_GROUPS[g].tools.map((t) => [t, g] as const)));

/** The group a tool sits in, or undefined when it is always offered. */
export const groupOf = (toolName: string): ToolGroup | undefined => GROUP_OF.get(toolName);

/** The tools a model is offered now: every always-on tool, and the tools of the groups that are open. */
export function visibleTools<T extends { name: string }>(tools: readonly T[], open: ReadonlySet<string>): T[] {
  return tools.filter((t) => {
    const g = GROUP_OF.get(t.name);
    return !g || open.has(g);
  });
}

/** The groups that earlier turns of this chat already used (by the names of the tools they called). */
export function groupsUsed(toolNames: Iterable<string>): Set<ToolGroup> {
  const out = new Set<ToolGroup>();
  for (const n of toolNames) {
    const g = GROUP_OF.get(n);
    if (g) out.add(g);
  }
  return out;
}
