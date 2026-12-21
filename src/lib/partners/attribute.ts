// Remember which partner's link brought a new workspace. Called once, right after a workspace was CREATED at sign-up.
// It must never cost a sign-up anything: it never throws, returns nothing, and with the flag off or no partner cookie it does no
// database work at all. The partner is set once (updateMany where it is still empty) and never changed afterwards.

import { cookies } from "next/headers";

import { db } from "@/lib/db";
import { cleanCode } from "@/lib/partners/code";
import { REF_COOKIE } from "@/lib/partners/cookies";
import { partnersEnabled } from "@/lib/partners/flag";

/** A person only counts as "new" for this long after their account was made, so the backstop paths can never tag an old account. */
const NEW_USER_WINDOW_MS = 60 * 60 * 1000;

export async function attributeNewWorkspace(tenantId: string, userId: string): Promise<void> {
  try {
    if (!partnersEnabled()) return;
    const jar = await cookies();
    const code = cleanCode(jar.get(REF_COOKIE)?.value);
    if (!code) return;

    const partner = await db.partner.findUnique({ where: { code }, select: { id: true, active: true, email: true } });
    if (!partner?.active) return;
    const user = await db.user.findUnique({ where: { id: userId }, select: { createdAt: true, email: true } });
    if (!user || Date.now() - user.createdAt.getTime() > NEW_USER_WINDOW_MS) return;
    if (user.email && user.email.trim().toLowerCase() === partner.email) return;

    const done = await db.tenant.updateMany({
      where: { id: tenantId, referredByPartnerId: null },
      data: { referredByPartnerId: partner.id, referredAt: new Date() },
    });
    if (done.count !== 1) return;
    try {
      // Only a route handler or a server action may delete a cookie; anywhere else this throws and is skipped.
      jar.delete(REF_COOKIE);
    } catch {
      // best effort
    }
  } catch {
    // never stop a sign-up
  }
}
