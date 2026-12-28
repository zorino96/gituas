// Whether the quiet card about AI apps (ai-app-note.tsx) is shown here: a shop that keeps its own first screen, has no AI app
// connected, may set one up, and has no billing notice above the page already. A failure only hides the card.

import { cookies } from "next/headers";

import { noticesFor } from "@/lib/billing/reminders";
import { aiAppNoteKey, parseDismissed, RENEW_DISMISS_COOKIE } from "@/lib/billing/renew-dismiss";
import { db } from "@/lib/db";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { landsOnAiApp, reviewWorkspace } from "@/lib/workspace/ai-app-landing";
import { can, type Role } from "@/lib/workspace/roles";
import { aiRoomNote, renewalItems } from "./ai-room-banner";
import { trialView } from "./trial-note";

export { AiAppNote } from "./ai-app-note";

export async function aiAppNoteFor(ws: { id: string; kind: string; role: Role }): Promise<{ tenantId: string; dismissed: string } | null> {
  if (ws.kind !== "MERCHANT" || !can(ws.role, "configure") || !mcpEnabled() || !mcpTenantAllowed(ws.id) || reviewWorkspace(ws.id)) return null;
  try {
    const dismissed = (await cookies()).get(RENEW_DISMISS_COOKIE)?.value ?? "";
    if (parseDismissed(dismissed).has(aiAppNoteKey(ws.id))) return null;
    const now = new Date();
    const [tenant, grant, key, keeps] = await Promise.all([
      db.tenant.findUnique({ where: { id: ws.id }, select: { unlimited: true } }),
      db.mcpGrant.findFirst({ where: { tenantId: ws.id, revokedAt: null, refreshExpiresAt: { gt: now } }, select: { id: true } }),
      db.mcpApiKey.findFirst({ where: { tenantId: ws.id, revokedAt: null }, select: { id: true } }),
      landsOnAiApp(ws).then((lands) => !lands),
    ]);
    // An unlimited workspace (the owner's tests, the directory's demo shop) keeps its screens as they are.
    if (!tenant || tenant.unlimited || grant || key || !keeps) return null;
    // Never two cards: a renewal note, the AI-credit notice or the end of the trial comes first.
    if (can(ws.role, "billing") && (noticesFor(await renewalItems(ws.id), ws.id, now, parseDismissed(dismissed)).length || (await aiRoomNote(ws.id)))) return null;
    const trial = await trialView(ws.id).catch(() => null);
    if (trial && trial.kind !== "active") return null;
    return { tenantId: ws.id, dismissed };
  } catch {
    return null;
  }
}
