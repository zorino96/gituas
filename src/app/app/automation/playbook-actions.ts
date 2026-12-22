"use server";

import { revalidatePath } from "next/cache";

import { dict, getLang } from "@/lib/i18n";
import { playbookEnabled } from "@/lib/shop/playbook/flag";
import { resetPlaybook } from "@/lib/shop/playbook/store";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "@/app/app/data";

import type { ActionResult } from "./actions";

/** Forget what was learned about one of the workspace's own shops. Same check as the other automation actions. */
export async function resetPlaybookAction(storeId: string): Promise<ActionResult> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "configure") || !playbookEnabled()) return { ok: false, error: t.common.notAllowed };
  // resetPlaybook also checks that the store belongs to this workspace.
  if (!(await resetPlaybook(ws.id, storeId))) return { ok: false, error: t.actions.automation.storeNotFound };
  revalidatePath("/app/automation");
  return { ok: true };
}
