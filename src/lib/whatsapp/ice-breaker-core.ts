// The ice breakers and commands of a workspace's WhatsApp number (G-28). The app screen and the MCP tool both call these, so the rules
// are the same everywhere. Nothing is stored in our database: WhatsApp keeps the list, so the screen always shows what Meta has.

import { db } from "@/lib/db";
import { accountFor } from "@/lib/shop/meta-client";
import { getConversationalAutomation, setConversationalAutomation } from "@/lib/whatsapp/cloud";
import { cleanIceBreakers, type IceBreakerProblem, type IceBreakers } from "@/lib/whatsapp/ice-breakers";

export type IceBreakerRead = { ok: true; value: IceBreakers } | { ok: false; reason: "not_connected" | "failed"; error?: string };
export type IceBreakerSave =
  | { ok: true; value: IceBreakers }
  | { ok: false; reason: "not_connected" | "failed" | IceBreakerProblem; error?: string };

async function connectedAccount(tenantId: string) {
  const store = await db.store.findFirst({
    where: { tenantId, waPhoneNumberId: { not: null } },
    select: { tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true },
  });
  if (!store) return null;
  return accountFor(store, "WHATSAPP");
}

/** What WhatsApp has saved for this workspace's number. */
export async function iceBreakersOf(tenantId: string): Promise<IceBreakerRead> {
  const acc = await connectedAccount(tenantId);
  if (!acc) return { ok: false, reason: "not_connected" };
  const r = await getConversationalAutomation(acc.accountId, acc.token);
  return r.ok ? { ok: true, value: r.value } : { ok: false, reason: "failed", error: r.error };
}

/**
 * Replace the ice breakers and commands on the number. The input is checked first (see cleanIceBreakers); WhatsApp is only called
 * with a clean list. The change is written to the audit log.
 */
export async function saveIceBreakers(tenantId: string, input: { prompts?: unknown; commands?: unknown }): Promise<IceBreakerSave> {
  const cleaned = cleanIceBreakers(input ?? {});
  if (!cleaned.ok) return { ok: false, reason: cleaned.reason };
  const acc = await connectedAccount(tenantId);
  if (!acc) return { ok: false, reason: "not_connected" };
  const r = await setConversationalAutomation(acc.accountId, acc.token, cleaned.value);
  if (!r.ok) return { ok: false, reason: "failed", error: r.error };
  await db.auditLog.create({
    data: {
      tenantId,
      actor: "USER",
      action: "app.whatsapp_ice_breakers",
      reasoning: "Saved the WhatsApp ice breakers and slash commands.",
      metadata: { prompts: cleaned.value.prompts.length, commands: cleaned.value.commands.length },
    },
  });
  return { ok: true, value: cleaned.value };
}
