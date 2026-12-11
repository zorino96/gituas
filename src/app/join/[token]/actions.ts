"use server";

import { redirect } from "next/navigation";

import { rememberWorkspace } from "@/app/app/data";
import { auth } from "@/auth";
import { acceptInvite, type InviteProblem } from "@/lib/workspace/team";

export type JoinFailure = InviteProblem | "wrong_email" | "rate" | "signin";

/**
 * Accepts the invite in the link as the signed-in person. On success the new workspace becomes the one this browser opens and the
 * person is sent to /app (this call does not return). A failure comes back as a reason code for the page to word.
 */
export async function acceptInviteAction(token: string): Promise<{ ok: false; reason: JoinFailure }> {
  const userId = (await auth())?.user?.id;
  if (!userId) return { ok: false, reason: "signin" };
  const r = await acceptInvite({ token, userId });
  if (!r.ok) return { ok: false, reason: r.reason };
  await rememberWorkspace(r.tenantId);
  redirect("/app");
}
