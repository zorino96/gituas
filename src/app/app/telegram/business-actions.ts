"use server";

// Server action of the Telegram Business card: reads the connection state. Reading only, so the `engage` right is enough.
// Flag off (Telegram for the workspace, or Business) answers "off" and reads nothing.
import { getLang } from "@/lib/i18n";
import { telegramBusinessWords } from "@/lib/i18n/telegram-business";
import { businessOn, businessState, type BusinessState } from "@/lib/telegram/business-state";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type BusinessStateResult = { ok: true; state: Extract<BusinessState, { ok: true }> } | { ok: false; error: string; reason: "off" | "no_bot" | "error" | "denied" };

export async function loadBusinessStateAction(): Promise<BusinessStateResult> {
  const [w, ws] = await Promise.all([getLang().then(telegramBusinessWords), currentWorkspace()]);
  if (!ws) return { ok: false, reason: "denied", error: w.errors.signIn };
  if (!businessOn(ws.id)) return { ok: false, reason: "off", error: w.errors.off };
  if (ws.kind !== "MERCHANT") return { ok: false, reason: "denied", error: w.errors.shopOnly };
  if (!can(ws.role, "engage")) return { ok: false, reason: "denied", error: w.errors.notAllowed };
  const s = await businessState(ws.id);
  if (s.ok) return { ok: true, state: s };
  if (s.reason === "no_bot" || s.reason === "no_store") return { ok: false, reason: "no_bot", error: w.noBot };
  return { ok: false, reason: s.reason === "off" ? "off" : "error", error: s.reason === "off" ? w.errors.off : w.unavailable };
}
