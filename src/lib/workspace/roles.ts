// Who may do what in a workspace. Every server action checks this — hiding a
// button is never the check. Roles are the stored MembershipRole values.

export type Role = "OWNER" | "ADMIN" | "MEMBER";
export type Permission = "read" | "draft" | "publish" | "engage" | "configure" | "team";

const ALLOWED: Record<Permission, readonly Role[]> = {
  read: ["OWNER", "ADMIN", "MEMBER"],
  draft: ["OWNER", "ADMIN", "MEMBER"],
  publish: ["OWNER", "ADMIN"],
  engage: ["OWNER", "ADMIN"],
  configure: ["OWNER", "ADMIN"],
  team: ["OWNER"],
};

export function can(role: Role, permission: Permission): boolean {
  return ALLOWED[permission].includes(role);
}
