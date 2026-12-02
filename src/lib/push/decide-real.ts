// The real wiring of decideWithToken: the run's person and workspace become an Actor (their role comes from Membership, as in a
// session), and decideRun does the work exactly as it does for the Confirm button.

import { withChatAccounts } from "@/lib/chat/accounts";
import { decideRun, type Actor } from "@/lib/chat/confirm";
import { chatEnabled, newsChatEnabled } from "@/lib/chat/enabled";
import { indexTools, toolsFor } from "@/lib/chat/registry";
import { ALL_TOOLS } from "@/lib/chat/tools";
import type { RunStatus } from "@/lib/chat/types";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { can } from "@/lib/newsroom/roles";
import type { DecideDeps } from "./decide";

/** The person of a run as the chat's Actor, or null when they may no longer use the chat in that workspace. */
async function actorOfRun(run: { tenantId: string; userId: string }): Promise<Actor | null> {
  if (!chatEnabled()) return null;
  const m = await db.membership.findUnique({ where: { tenantId_userId: { tenantId: run.tenantId, userId: run.userId } }, select: { role: true, tenant: { select: { kind: true } } } });
  if (!m || !can(m.role, "configure")) return null;
  const lang = await getLang();
  if (m.tenant.kind === "MERCHANT") return { tenantId: run.tenantId, userId: run.userId, role: m.role, kind: "shop", lang };
  if (m.tenant.kind === "NEWS" && newsChatEnabled(run.tenantId)) return { tenantId: run.tenantId, userId: run.userId, role: m.role, kind: "news", lang };
  return null;
}

export const realDecideDeps: DecideDeps = {
  now: Date.now,
  loadRun: (id) => db.chatRun.findUnique({ where: { id }, select: { id: true, tenantId: true, userId: true, risk: true, status: true, expiresAt: true } }),
  async decide(run, action) {
    const actor = await actorOfRun(run);
    if (!actor) return null;
    const result = await withChatAccounts(actor.tenantId, actor.kind, () =>
      decideRun({ runId: run.id, action, actor, tools: indexTools(toolsFor(ALL_TOOLS, actor.kind, actor.role)), review: true, deadline: Date.now() + 57_000 }),
    );
    const status: RunStatus | undefined = result.run?.status;
    return status ? { status } : null;
  },
};
