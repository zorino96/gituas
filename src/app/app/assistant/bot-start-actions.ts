"use server";

import { revalidatePath } from "next/cache";

import { currentWorkspace } from "@/app/app/data";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { startBot } from "@/lib/shop/bot-start";
import { can } from "@/lib/workspace/roles";

/** The one tap of the "Shall I turn your bot on?" card. `workspaceId`: the workspace the card was drawn for, so a tab left open on another one changes nothing. */
export async function startBotAction(workspaceId: string): Promise<{ ok: boolean }> {
  const ws = await currentWorkspace();
  if (!ws || ws.id !== workspaceId || ws.kind !== "MERCHANT" || !can(ws.role, "configure")) return { ok: false };
  try {
    const n = await startBot(ws.id, await getLang());
    if (n) {
      await db.auditLog
        .create({ data: { tenantId: ws.id, actor: "USER", action: "app.bot_start", reasoning: `Turned the bot on (${n} shop).`, metadata: { stores: n } } })
        .catch(() => undefined);
    }
    // Outside Iraq the page is not drawn again: that would take the card away before the person reads how to see the first answer.
    if (ws.region !== "outside") revalidatePath("/app/automation");
    return { ok: true };
  } catch (e) {
    console.error("[bot-start] failed:", e instanceof Error ? e.message.slice(0, 120) : "unknown error");
    return { ok: false };
  }
}
