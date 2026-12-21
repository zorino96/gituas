"use server";

// Server action of the Telegram order notice switch. Flag off for the workspace answers "off"; the switch needs the `configure` right.
import { revalidatePath } from "next/cache";

import { getLang } from "@/lib/i18n";
import { telegramNoticeWords } from "@/lib/i18n/telegram-notice";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { setTelegramOrderNotices } from "@/lib/telegram/order-notice";
import { auditUserId } from "@/lib/workspace/audit-user";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type NoticeSwitchResult = { ok: true; on: boolean } | { ok: false; error: string };

export async function setTelegramOrderNoticesAction(on: boolean): Promise<NoticeSwitchResult> {
  const [w, ws] = await Promise.all([getLang().then(telegramNoticeWords), currentWorkspace()]);
  if (!ws) return { ok: false, error: w.errors.signIn };
  if (!telegramEnabledFor(ws.id)) return { ok: false, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false, error: w.errors.shopOnly };
  if (!can(ws.role, "configure")) return { ok: false, error: w.errors.notAllowed };
  const r = await setTelegramOrderNotices(ws.id, on === true, { userId: await auditUserId() });
  if (!r.ok) return { ok: false, error: r.reason === "no_store" ? w.errors.noBot : r.reason === "off" ? "off" : w.errors.failed };
  revalidatePath("/app/telegram");
  return { ok: true, on: r.on };
}
