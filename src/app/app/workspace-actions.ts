"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { mayEnter } from "@/lib/workspace/team";
import { rememberWorkspace } from "./data";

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
