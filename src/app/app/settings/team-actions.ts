"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { auth } from "@/auth";
import { isAppOrigin, SHOP_ORIGIN } from "@/lib/hosts";
import { getLang } from "@/lib/i18n";
import { isLang, type Lang } from "@/lib/i18n/lang";
import { emailEnabled, inviteEmail, sendEmail } from "@/lib/mailer";
import { createInvite, changeRole, inviteLinkPath, leaveWorkspace, removeMember, revokeInvite, transferOwnership, type TeamError } from "@/lib/workspace/team";
import { teamView, type TeamView } from "@/lib/workspace/team-view";
import { currentWorkspace } from "../data";

// Every action here answers with a CODE (never a sentence): the Team card turns it into the person's language.
export type TeamCode = TeamError | "signin";
type Out<T = object> = ({ ok: true } & T) | { ok: false; error: TeamCode };

async function who(): Promise<{ tenantId: string; userId: string; role: "OWNER" | "ADMIN" | "MEMBER"; kind: string } | null> {
  const [session, ws] = await Promise.all([auth(), currentWorkspace()]);
  const userId = session?.user?.id;
  return userId && ws ? { tenantId: ws.id, userId, role: ws.role, kind: ws.kind } : null;
}

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const o = host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}` : SHOP_ORIGIN;
  return isAppOrigin(o) ? o : SHOP_ORIGIN;
}

const done = () => revalidatePath("/app", "layout");

/** The members and open invites of the current workspace, for the Team card (any member sees the members; only managers see the invites). */
export async function teamAction(): Promise<{ ok: true; team: TeamView } | { ok: false; error: TeamCode }> {
  const me = await who();
  if (!me) return { ok: false, error: "signin" };
  return { ok: true, team: await teamView(me.tenantId, me) };
}

/**
 * Invites someone. With an e-mail the invite is bound to that address and an e-mail goes out (`emailSent` says honestly whether it did:
 * false when e-mail is off or failed). Without an e-mail it is a link any signed-in person may use once. Either way the answer carries the
 * link to copy (WhatsApp, Messenger); it is shown this once. `lang` is the language of the e-mail (default: the owner's).
 */
export async function inviteMemberAction(input: { email?: string; role: string; lang?: string }): Promise<Out<{ link: string; inviteId: string; emailSent: boolean; expiresAt: string }>> {
  const me = await who();
  if (!me) return { ok: false, error: "signin" };
  const r = await createInvite({ tenantId: me.tenantId, by: me, email: input?.email, role: input?.role });
  if (!r.ok) return r;
  const link = `${await origin()}${inviteLinkPath(r.invite.token)}`;
  let emailSent = false;
  if (r.invite.email && emailEnabled) {
    const lang: Lang = typeof input.lang === "string" && isLang(input.lang) ? input.lang : await getLang();
    const mail = inviteEmail({ workspace: r.invite.workspaceName, inviter: r.invite.inviterName, role: r.invite.role, link, lang });
    emailSent = (await sendEmail({ to: r.invite.email, ...mail })).ok;
  }
  done();
  return { ok: true, link, inviteId: r.invite.id, emailSent, expiresAt: r.invite.expiresAt.toISOString() };
}

export async function revokeInviteAction(inviteId: string): Promise<Out> {
  const me = await who();
  if (!me) return { ok: false, error: "signin" };
  const r = await revokeInvite({ tenantId: me.tenantId, by: me, inviteId });
  if (r.ok) done();
  return r;
}

export async function changeRoleAction(userId: string, role: string): Promise<Out> {
  const me = await who();
  if (!me) return { ok: false, error: "signin" };
  const r = await changeRole({ tenantId: me.tenantId, by: me, userId, role });
  if (r.ok) done();
  return r;
}

export async function removeMemberAction(userId: string): Promise<Out> {
  const me = await who();
  if (!me) return { ok: false, error: "signin" };
  const r = await removeMember({ tenantId: me.tenantId, by: me, userId });
  if (r.ok) done();
  return r;
}

/** The signed-in person leaves the current workspace (not allowed for the last owner). The page then opens another workspace of theirs. */
export async function leaveWorkspaceAction(): Promise<Out> {
  const me = await who();
  if (!me) return { ok: false, error: "signin" };
  const r = await leaveWorkspace({ tenantId: me.tenantId, userId: me.userId });
  if (r.ok) done();
  return r;
}

/** The owner hands the workspace to another member (who becomes OWNER; the owner becomes ADMIN). */
export async function transferOwnershipAction(userId: string): Promise<Out> {
  const me = await who();
  if (!me) return { ok: false, error: "signin" };
  const r = await transferOwnership({ tenantId: me.tenantId, by: me, userId });
  if (r.ok) done();
  return r;
}
