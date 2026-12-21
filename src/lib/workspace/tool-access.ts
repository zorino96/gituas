// Which chat tools a role may use, on top of each tool's own `permission` (chat/types.ts). The staff role (MEMBER) gets every read,
// publish and engage tool EXCEPT the destructive ones named here: the owner's rule is "staff post and reply, they do not delete,
// hide, block or rewrite". The tools declare their permission as data in src/lib/chat/tools/*; this list is the one extra door.
// tests/workspace/tool-access.test.ts fails when a name here no longer exists, so it cannot drift silently.
import { can, type Permission, type Role } from "./roles";

export const STAFF_DENIED_TOOLS: readonly string[] = [
  // publish
  "delete_facebook_post",
  "edit_facebook_post",
  "cancel_scheduled_post",
  // engage
  "delete_instagram_comment",
  "hide_comment",
  "block_page_user",
  "block_whatsapp_user",
  "edit_page_comment",
  "set_instagram_comments",
  // Telegram (these tools are offered only to a workspace that has Telegram on)
  "delete_telegram_post",
  "edit_telegram_post",
  "block_telegram_user",
  "remove_telegram_channel",
];

/** True when this role may use the tool: its permission allows the role, and the role is not a staff role barred from that tool name. */
export function roleMayUse(role: Role, tool: { name: string; permission: Permission }): boolean {
  if (!can(role, tool.permission)) return false;
  if (role === "MEMBER" && STAFF_DENIED_TOOLS.includes(tool.name)) return false;
  return true;
}
