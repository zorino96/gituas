// The Team page's data in a form a client component can take: dates as ISO strings, "you" marked, and for each member whether THIS
// viewer may change or remove them (the server actions check again; this only decides which buttons to draw).
import { can, type Role } from "./roles";
import { listTeam } from "./team";

export type TeamMemberView = {
  userId: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: Role;
  joinedAt: string;
  lastActiveAt: string | null;
  isYou: boolean;
  /** The viewer may change this member's role (staff <-> admin). */
  canChangeRole: boolean;
  /** The viewer may remove this member. */
  canRemove: boolean;
  /** The viewer is the owner and may hand the workspace to this member. */
  canTransfer: boolean;
};
export type TeamInviteView = { id: string; email: string | null; role: Role; createdAt: string; expiresAt: string };
export type TeamView = {
  /** The viewer may invite, revoke and manage staff and admins. */
  canManage: boolean;
  /** The viewer may leave: everyone except the last owner. */
  canLeave: boolean;
  viewerRole: Role;
  members: TeamMemberView[];
  invites: TeamInviteView[];
};

export async function teamView(tenantId: string, viewer: { userId: string; role: Role }): Promise<TeamView> {
  const t = await listTeam(tenantId, viewer);
  const owners = t.members.filter((m) => m.role === "OWNER").length;
  const manage = can(viewer.role, "members");
  return {
    canManage: manage,
    canLeave: viewer.role !== "OWNER" || owners > 1,
    viewerRole: viewer.role,
    members: t.members.map((m) => {
      const other = m.userId !== viewer.userId && m.role !== "OWNER";
      return {
        userId: m.userId,
        name: m.name,
        email: m.email,
        image: m.image,
        role: m.role,
        joinedAt: m.joinedAt.toISOString(),
        lastActiveAt: m.lastActiveAt ? m.lastActiveAt.toISOString() : null,
        isYou: m.userId === viewer.userId,
        canChangeRole: manage && other,
        canRemove: manage && other,
        canTransfer: can(viewer.role, "team") && other,
      };
    }),
    invites: t.invites.map((v) => ({ id: v.id, email: v.email, role: v.role, createdAt: v.createdAt.toISOString(), expiresAt: v.expiresAt.toISOString() })),
  };
}
