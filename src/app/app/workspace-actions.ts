"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { isTimeZone, wantsTimeZone } from "@/lib/time-zone";
import { can } from "@/lib/workspace/roles";
import { mayEnter } from "@/lib/workspace/team";
import { currentWorkspace, rememberWorkspace } from "./data";

/**
 * Switch the workspace this browser is working in. The target must still be one of the signed-in person's workspaces (checked in the
 * database, not from the cookie); the choice is a cookie that currentWorkspace() re-validates against Membership on every request.
 */
export async function switchWorkspaceAction(tenantId: string): Promise<{ ok: boolean }> {
  const userId = (await auth())?.user?.id;
  if (!userId || !(await mayEnter(userId, tenantId))) return { ok: false };
  await rememberWorkspace(tenantId);
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** The owner's browser names the zone of a new workspace opened outside Iraq. Saved once; an Iraqi workspace stays on Baghdad time. */
export async function saveTimeZoneAction(zone: string): Promise<{ ok: boolean }> {
  const ws = await currentWorkspace();
  if (!ws || ws.role !== "OWNER" || !wantsTimeZone(ws) || !isTimeZone(zone)) return { ok: false };
  const { count } = await db.tenant.updateMany({ where: { id: ws.id, timeZone: null }, data: { timeZone: zone } });
  return { ok: count === 1 };
}

/** The time zone chosen in Settings. Posts already scheduled keep their instant. A workspace opened in Iraq has no such choice: it is on Baghdad time (zoneOf). */
export async function setTimeZoneAction(zone: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "configure") || ws.region === "iraq") return { ok: false, error: t.common.notAllowed };
  if (!isTimeZone(zone)) return { ok: false, error: t.settings.zone.invalid };
  await db.tenant.update({ where: { id: ws.id }, data: { timeZone: zone }, select: { id: true } });
  revalidatePath("/app", "layout");
  return { ok: true };
}
