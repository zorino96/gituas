// The team of a workspace: invite, accept, revoke, change a role, remove, leave, hand over ownership. Pure database logic with the
// caller's identity passed in (the server actions read the session; nothing here trusts a request body). Everything that grants
// access checks `can(role, "members")` / `can(role, "team")` HERE, not only in the UI.
//
// Invites: the raw token is shown once in the link /join/<token> and only its SHA-256 is stored. 7 days, single use, revocable.
// An invite with an e-mail is bound to that VERIFIED address; an invite without one is a link any signed-in person may use once.
// Removing a member deletes the Membership row (the role is re-read from it on every request, in the app, the chat and /mcp) and
// also kills the tokens, pending codes, pending chat approvals and push devices that person had for THAT workspace only.
import { db } from "@/lib/db";
import { takeCall } from "@/lib/mcp/rate";
import { randomToken, sha256hex } from "@/lib/mcp/tokens";
import { can, INVITABLE_ROLES, type Role } from "./roles";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Pending (open) invites one workspace may hold, and invites it may create in an hour: brakes, not billing (there is no seat limit). */
export const MAX_PENDING_INVITES = 100;
export const INVITES_PER_HOUR = 30;
/** Accept attempts one person may make a minute. */
export const ACCEPTS_PER_MINUTE = 10;

export type TeamError = "forbidden" | "bad_email" | "bad_role" | "already_member" | "too_many" | "not_found" | "self" | "owner" | "last_owner" | "rate";
export type Who = { userId: string; role: Role };
export type Fail<E extends string = TeamError> = { ok: false; error: E };

const RANK: Record<Role, number> = { MEMBER: 1, ADMIN: 2, OWNER: 3 };
const EMAIL_RE = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,255}\.[^\s@<>"]{2,24}$/;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export const isInvitableRole = (r: unknown): r is "ADMIN" | "MEMBER" => typeof r === "string" && (INVITABLE_ROLES as readonly string[]).includes(r);
export const inviteTokenHash = (token: string): string => sha256hex(token);
export const inviteLinkPath = (token: string): string => `/join/${token}`;

async function audit(tenantId: string, userId: string, action: string, reasoning: string, metadata: Record<string, string | null> = {}) {
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, userId, metadata: { userId, ...metadata } } });
}

// ---------------------------------------------------------------- invites

export type CreatedInvite = { id: string; token: string; email: string | null; role: "ADMIN" | "MEMBER"; expiresAt: Date; workspaceName: string; inviterName: string };

/** Makes an invite. `email` null/empty = a link anyone signed in may use once. The raw token is returned here and never again. */
export async function createInvite(i: { tenantId: string; by: Who; email?: unknown; role: unknown }): Promise<{ ok: true; invite: CreatedInvite } | Fail> {
  if (!can(i.by.role, "members")) return { ok: false, error: "forbidden" };
  if (!isInvitableRole(i.role)) return { ok: false, error: "bad_role" };
  const wantsEmail = typeof i.email === "string" && i.email.trim() !== "";
  const email = wantsEmail ? normalizeEmail(i.email) : null;
  if (wantsEmail && !email) return { ok: false, error: "bad_email" };

  if (email) {
    const user = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (user && (await db.membership.findUnique({ where: { tenantId_userId: { tenantId: i.tenantId, userId: user.id } }, select: { id: true } }))) return { ok: false, error: "already_member" };
  }
  const now = new Date();
  const [pending, lastHour] = await Promise.all([
    db.teamInvite.count({ where: { tenantId: i.tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } } }),
    db.teamInvite.count({ where: { tenantId: i.tenantId, createdAt: { gt: new Date(now.getTime() - 3_600_000) } } }),
  ]);
  if (pending >= MAX_PENDING_INVITES || lastHour >= INVITES_PER_HOUR) return { ok: false, error: "too_many" };

  const token = randomToken("gi_");
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  const [row, tenant, inviter] = await Promise.all([
    db.teamInvite.create({ data: { tenantId: i.tenantId, email, role: i.role, tokenHash: inviteTokenHash(token), invitedById: i.by.userId, expiresAt }, select: { id: true } }),
    db.tenant.findUnique({ where: { id: i.tenantId }, select: { name: true } }),
    db.user.findUnique({ where: { id: i.by.userId }, select: { name: true, email: true } }),
  ]);
  await audit(i.tenantId, i.by.userId, "team.invite", `Invited ${email ?? "a link"} as ${i.role}`, { inviteId: row.id, role: i.role, email });
  return { ok: true, invite: { id: row.id, token, email, role: i.role, expiresAt, workspaceName: tenant?.name ?? "", inviterName: inviter?.name?.trim() || inviter?.email || "" } };
}

export type InviteProblem = "invalid" | "expired" | "used" | "revoked";
export type InviteView = { id: string; tenantId: string; workspaceName: string; role: "ADMIN" | "MEMBER"; email: string | null; inviterName: string };

/** Looks at an invite without using it up (a plain page view). Never says more than the reason. */
export async function peekInvite(token: unknown): Promise<{ ok: true; invite: InviteView } | { ok: false; reason: InviteProblem }> {
  if (typeof token !== "string" || !/^gi_[\w-]{43}$/.test(token)) return { ok: false, reason: "invalid" };
  const row = await db.teamInvite.findUnique({
    where: { tokenHash: inviteTokenHash(token) },
    select: { id: true, tenantId: true, email: true, role: true, invitedById: true, expiresAt: true, acceptedAt: true, revokedAt: true, tenant: { select: { name: true } } },
  });
  if (!row) return { ok: false, reason: "invalid" };
  if (row.revokedAt) return { ok: false, reason: "revoked" };
  if (row.acceptedAt) return { ok: false, reason: "used" };
  if (row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "expired" };
  const inviter = await db.user.findUnique({ where: { id: row.invitedById }, select: { name: true, email: true } });
  return {
    ok: true,
    invite: { id: row.id, tenantId: row.tenantId, workspaceName: row.tenant.name, role: row.role === "ADMIN" ? "ADMIN" : "MEMBER", email: row.email, inviterName: inviter?.name?.trim() || inviter?.email || "" },
  };
}

export type AcceptResult = { ok: true; tenantId: string; role: Role; already: boolean } | { ok: false; reason: InviteProblem | "wrong_email" | "rate" };

/**
 * Accepts an invite as the signed-in person. An e-mail invite needs that person's VERIFIED e-mail to match (case-folded). The claim is one
 * compare-and-set (acceptedAt still null), so two taps or two people can never both use it. An existing role is never lowered; an owner stays owner.
 */
export async function acceptInvite(i: { token: unknown; userId: string }): Promise<AcceptResult> {
  if (takeCall(`join:${i.userId}`, Date.now(), ACCEPTS_PER_MINUTE) > 0) return { ok: false, reason: "rate" };
  const seen = await peekInvite(i.token);
  if (!seen.ok) return { ok: false, reason: seen.reason };
  const invite = seen.invite;
  if (invite.email) {
    const user = await db.user.findUnique({ where: { id: i.userId }, select: { email: true, emailVerified: true } });
    if (!user?.email || !user.emailVerified || user.email.trim().toLowerCase() !== invite.email) return { ok: false, reason: "wrong_email" };
  }
  const now = new Date();
  return db.$transaction(async (tx) => {
    const claimed = await tx.teamInvite.updateMany({ where: { id: invite.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { acceptedAt: now, acceptedById: i.userId } });
    if (claimed.count !== 1) return { ok: false as const, reason: "used" as const };
    const existing = await tx.membership.findUnique({ where: { tenantId_userId: { tenantId: invite.tenantId, userId: i.userId } }, select: { id: true, role: true } });
    let role: Role = invite.role;
    if (existing) {
      if (RANK[existing.role] >= RANK[invite.role]) role = existing.role;
      else await tx.membership.update({ where: { id: existing.id }, data: { role } });
    } else {
      await tx.membership.create({ data: { tenantId: invite.tenantId, userId: i.userId, role, invitedById: await invitedBy(tx, invite.id) } });
    }
    await tx.auditLog.create({
      data: { tenantId: invite.tenantId, actor: "USER", action: "team.join", reasoning: `Joined as ${role}`, userId: i.userId, metadata: { userId: i.userId, inviteId: invite.id, role } },
    });
    return { ok: true as const, tenantId: invite.tenantId, role, already: !!existing };
  });
}

async function invitedBy(tx: Pick<typeof db, "teamInvite">, inviteId: string): Promise<string | null> {
  const r = await tx.teamInvite.findUnique({ where: { id: inviteId }, select: { invitedById: true } });
  return r?.invitedById ?? null;
}

/** Revokes an open invite of this workspace. A used, revoked or other workspace's invite is "not_found" (no hint). */
export async function revokeInvite(i: { tenantId: string; by: Who; inviteId: unknown }): Promise<{ ok: true } | Fail> {
  if (!can(i.by.role, "members")) return { ok: false, error: "forbidden" };
  if (typeof i.inviteId !== "string" || !i.inviteId) return { ok: false, error: "not_found" };
  const r = await db.teamInvite.updateMany({ where: { id: i.inviteId, tenantId: i.tenantId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count !== 1) return { ok: false, error: "not_found" };
  await audit(i.tenantId, i.by.userId, "team.invite_revoke", "Revoked an invite", { inviteId: i.inviteId });
  return { ok: true };
}

/** Housekeeping (the daily cron): invites that ended (expired, used or revoked) more than 30 days ago are deleted. Open invites are never touched. */
export async function pruneInvites(now = Date.now()): Promise<number> {
  const old = new Date(now - 30 * 24 * 3_600_000);
  return (await db.teamInvite.deleteMany({ where: { OR: [{ expiresAt: { lt: old } }, { acceptedAt: { lt: old } }, { revokedAt: { lt: old } }] } })).count;
}

// ---------------------------------------------------------------- the list

export type MemberRow = { userId: string; name: string | null; email: string | null; image: string | null; role: Role; joinedAt: Date; lastActiveAt: Date | null; invitedById: string | null };
export type InviteRow = { id: string; email: string | null; role: Role; createdAt: Date; expiresAt: Date; invitedById: string };

/** Members and open invites. Any member may see the members; the open invites are shown only to those who may manage (the caller passes who). */
export async function listTeam(tenantId: string, viewer: Who): Promise<{ members: MemberRow[]; invites: InviteRow[]; canManage: boolean }> {
  const canManage = can(viewer.role, "members");
  const [rows, invites] = await Promise.all([
    db.membership.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
      select: { userId: true, role: true, createdAt: true, lastActiveAt: true, invitedById: true, user: { select: { name: true, email: true, image: true } } },
      take: 500,
    }),
    canManage
      ? db.teamInvite.findMany({
          where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: "desc" },
          select: { id: true, email: true, role: true, createdAt: true, expiresAt: true, invitedById: true },
          take: MAX_PENDING_INVITES,
        })
      : Promise.resolve([] as InviteRow[]),
  ]);
  return {
    canManage,
    members: rows.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email, image: m.user.image, role: m.role, joinedAt: m.createdAt, lastActiveAt: m.lastActiveAt, invitedById: m.invitedById })),
    invites,
  };
}

// ---------------------------------------------------------------- access ends

/**
 * Ends everything this person holds for THIS workspace (their other workspaces are untouched, so their login is NOT reset): AI-app
 * tokens and API keys are revoked, one-time codes and links deleted, chat cards waiting for a tap cancelled, push devices dropped.
 * The Membership row itself is what stops the app, the chat and /mcp (the role is re-read on every request).
 */
export async function endAccess(tenantId: string, userId: string): Promise<void> {
  const now = new Date();
  await Promise.all([
    db.mcpGrant.updateMany({ where: { tenantId, userId, revokedAt: null }, data: { revokedAt: now } }),
    db.mcpApiKey.updateMany({ where: { tenantId, userId, revokedAt: null }, data: { revokedAt: now } }),
    db.mcpAuthCode.deleteMany({ where: { tenantId, userId } }),
    db.mcpLink.deleteMany({ where: { tenantId, userId } }),
    db.chatRun.updateMany({ where: { tenantId, userId, status: "PROPOSED" }, data: { status: "CANCELLED", decidedAt: now } }),
    db.pushSubscription.deleteMany({ where: { tenantId, userId } }),
  ]);
}

// ---------------------------------------------------------------- roles and removal

async function targetOf(tenantId: string, userId: unknown): Promise<{ id: string; userId: string; role: Role } | null> {
  if (typeof userId !== "string" || !userId) return null;
  return db.membership.findUnique({ where: { tenantId_userId: { tenantId, userId } }, select: { id: true, userId: true, role: true } });
}

/** Changes a staff or admin member's role. Never the owner's, never your own, never to OWNER (ownership is handed over). */
export async function changeRole(i: { tenantId: string; by: Who; userId: unknown; role: unknown }): Promise<{ ok: true } | Fail> {
  if (!can(i.by.role, "members")) return { ok: false, error: "forbidden" };
  if (!isInvitableRole(i.role)) return { ok: false, error: "bad_role" };
  const t = await targetOf(i.tenantId, i.userId);
  if (!t) return { ok: false, error: "not_found" };
  if (t.userId === i.by.userId) return { ok: false, error: "self" };
  if (t.role === "OWNER") return { ok: false, error: "owner" };
  if (t.role === i.role) return { ok: true };
  await db.membership.update({ where: { id: t.id }, data: { role: i.role } });
  await audit(i.tenantId, i.by.userId, "team.role", `Changed a role to ${i.role}`, { target: t.userId, from: t.role, to: i.role });
  return { ok: true };
}

/** Removes a staff or admin member. The owner cannot be removed (hand the workspace over first); to remove yourself use leaveWorkspace. */
export async function removeMember(i: { tenantId: string; by: Who; userId: unknown }): Promise<{ ok: true } | Fail> {
  if (!can(i.by.role, "members")) return { ok: false, error: "forbidden" };
  const t = await targetOf(i.tenantId, i.userId);
  if (!t) return { ok: false, error: "not_found" };
  if (t.userId === i.by.userId) return { ok: false, error: "self" };
  if (t.role === "OWNER") return { ok: false, error: "owner" };
  await db.membership.delete({ where: { id: t.id } });
  await endAccess(i.tenantId, t.userId);
  await audit(i.tenantId, i.by.userId, "team.remove", "Removed a member", { target: t.userId, role: t.role });
  return { ok: true };
}

/** A member leaves. The last owner cannot: hand the workspace over first. */
export async function leaveWorkspace(i: { tenantId: string; userId: string }): Promise<{ ok: true } | Fail> {
  const me = await targetOf(i.tenantId, i.userId);
  if (!me) return { ok: false, error: "not_found" };
  if (me.role === "OWNER") {
    const owners = await db.membership.count({ where: { tenantId: i.tenantId, role: "OWNER" } });
    if (owners < 2) return { ok: false, error: "last_owner" };
  }
  await db.membership.delete({ where: { id: me.id } });
  await endAccess(i.tenantId, i.userId);
  await audit(i.tenantId, i.userId, "team.leave", "Left the workspace", { role: me.role });
  return { ok: true };
}

/**
 * Hands the workspace to another member: they become OWNER, the giver becomes ADMIN, and Tenant.ownerId follows, in one transaction.
 * Only the owner may. The new owner must already be a member.
 */
export async function transferOwnership(i: { tenantId: string; by: Who; userId: unknown }): Promise<{ ok: true } | Fail> {
  if (!can(i.by.role, "team")) return { ok: false, error: "forbidden" };
  const to = await targetOf(i.tenantId, i.userId);
  if (!to) return { ok: false, error: "not_found" };
  if (to.userId === i.by.userId || to.role === "OWNER") return { ok: false, error: "self" };
  await db.$transaction(async (tx) => {
    await tx.membership.update({ where: { id: to.id }, data: { role: "OWNER" } });
    await tx.membership.updateMany({ where: { tenantId: i.tenantId, userId: i.by.userId }, data: { role: "ADMIN" } });
    await tx.tenant.update({ where: { id: i.tenantId }, data: { ownerId: to.userId } });
    await tx.auditLog.create({
      data: { tenantId: i.tenantId, actor: "USER", action: "team.transfer", reasoning: "Handed the workspace to another member", userId: i.by.userId, metadata: { userId: i.by.userId, to: to.userId } },
    });
  });
  return { ok: true };
}

// ---------------------------------------------------------------- switching

/** The workspaces this person may switch to: only ones they still belong to. Used by the switch action. */
export async function mayEnter(userId: string, tenantId: unknown): Promise<boolean> {
  if (typeof tenantId !== "string" || !tenantId) return false;
  return !!(await db.membership.findUnique({ where: { tenantId_userId: { tenantId, userId } }, select: { id: true } }));
}
