// Who may do what in a workspace. Every server action checks this — hiding a
// button is never the check. Roles are the stored MembershipRole values:
//   OWNER  everything: billing, the team, ownership.
//   ADMIN  everything except billing and the owner's own rights (remove the owner, hand over ownership).
//   MEMBER the staff: use the chat and the app to post, reply, message and make pictures and videos; no settings,
//          no connecting accounts, no billing, no team, nothing destructive.

export type Role = "OWNER" | "ADMIN" | "MEMBER";
export type Permission = "read" | "draft" | "publish" | "engage" | "configure" | "team" | "billing" | "members";

const ALLOWED: Record<Permission, readonly Role[]> = {
  read: ["OWNER", "ADMIN", "MEMBER"],
  draft: ["OWNER", "ADMIN", "MEMBER"],
  publish: ["OWNER", "ADMIN", "MEMBER"],
  engage: ["OWNER", "ADMIN", "MEMBER"],
  configure: ["OWNER", "ADMIN"],
  /** The owner's own rights: redeem codes, TikTok campaigns, remove an owner, hand over the workspace. */
  team: ["OWNER"],
  /** Pay, change the plan, see invoices. */
  billing: ["OWNER"],
  /** Invite people, revoke invites, change a staff or admin role, remove a staff or admin. */
  members: ["OWNER", "ADMIN"],
};

export function can(role: Role, permission: Permission): boolean {
  return ALLOWED[permission].includes(role);
}

/** Every member may use the chat and an AI app (/mcp); WHICH tools they get is decided per tool (see tool-access.ts). */
export function canUseAssistant(role: Role): boolean {
  return can(role, "draft");
}

export const ROLES: readonly Role[] = ["OWNER", "ADMIN", "MEMBER"];

/** The roles an invite or a role change may give: never OWNER (ownership is handed over, not invited). */
export const INVITABLE_ROLES: readonly Role[] = ["ADMIN", "MEMBER"];
