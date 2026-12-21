"use server";

// Server actions of the Telegram owner alerts card (PLAN-3): make the one-time link, poll while it is open, switch kinds, unlink.
// Flag off answers "off" and touches nothing. Every action needs a shop workspace and the `configure` right, and the store must be
// one of this workspace's bot stores. The one-time code and the link are never written to the audit log.
import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { telegramAlertsWords } from "@/lib/i18n/telegram-alerts";
import { createOwnerLink, ownerAlertState, setOwnerKinds, unlinkOwner } from "@/lib/telegram/owner-link";
import { kindsOf, OWNER_ALERT_KINDS, ownerAlertsEnabledFor, type OwnerAlertKind } from "@/lib/telegram/owner-flag";
import { auditUserId } from "@/lib/workspace/audit-user";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type OwnerAlertView = { linked: boolean; kinds: Record<OwnerAlertKind, boolean> };
export type OwnerLinkActionResult =
  | { ok: true; link: string; qr: { path: string; size: number }; expiresAt: number }
  | { ok: false; error: string };
export type OwnerStateActionResult = ({ ok: true } & OwnerAlertView) | { ok: false; error: string };

type Gate = { ok: true; tenantId: string; storeId: string; userId: string | null } | { ok: false; error: string };

// Same guards as the order notice switch, plus: the store is a bot store of this workspace.
async function gate(storeId: string): Promise<Gate> {
  const [w, ws] = await Promise.all([getLang().then(telegramAlertsWords), currentWorkspace()]);
  if (!ws) return { ok: false, error: w.errors.signIn };
  if (!ownerAlertsEnabledFor(ws.id)) return { ok: false, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false, error: w.errors.shopOnly };
  if (!can(ws.role, "configure")) return { ok: false, error: w.errors.notAllowed };
  try {
    const store = await db.store.findFirst({ where: { id: String(storeId), tenantId: ws.id, tgBotId: { not: null } }, select: { id: true } });
    if (!store) return { ok: false, error: w.errors.noBot };
    return { ok: true, tenantId: ws.id, storeId: store.id, userId: await auditUserId() };
  } catch {
    return { ok: false, error: w.errors.failed };
  }
}

async function audit(g: Extract<Gate, { ok: true }>, action: string, reasoning: string, metadata: Record<string, unknown> = {}): Promise<void> {
  try {
    await db.auditLog.create({
      data: { tenantId: g.tenantId, actor: "USER", action, reasoning, metadata: { ...metadata, ...(g.userId ? { userId: g.userId } : {}) }, ...(g.userId ? { userId: g.userId } : {}) },
    });
  } catch {
    // an audit failure never blocks the owner
  }
}

export async function createOwnerLinkAction(storeId: string): Promise<OwnerLinkActionResult> {
  const g = await gate(storeId);
  if (!g.ok) return g;
  const w = telegramAlertsWords(await getLang());
  const r = await createOwnerLink(g.storeId, g.tenantId);
  if (!r.ok) return { ok: false, error: r.reason === "off" ? "off" : r.reason === "no_bot" ? w.errors.noBot : w.errors.failed };
  await audit(g, "app.telegram_owner_link", "Made a one-time Telegram alerts link.");
  return { ok: true, link: r.link, qr: r.qr, expiresAt: r.expiresAt.getTime() };
}

export async function ownerAlertStateAction(storeId: string): Promise<OwnerStateActionResult> {
  const g = await gate(storeId);
  if (!g.ok) return g;
  const w = telegramAlertsWords(await getLang());
  const s = await ownerAlertState(g.storeId);
  if (!s) return { ok: false, error: w.errors.failed };
  return { ok: true, linked: s.linked, kinds: s.kinds };
}

export async function setOwnerAlertKindsAction(storeId: string, patch: Partial<Record<OwnerAlertKind, boolean>>): Promise<OwnerStateActionResult> {
  const g = await gate(storeId);
  if (!g.ok) return g;
  const w = telegramAlertsWords(await getLang());
  const clean: Partial<Record<OwnerAlertKind, boolean>> = {};
  for (const k of OWNER_ALERT_KINDS) if (typeof patch?.[k] === "boolean") clean[k] = patch[k];
  if (Object.keys(clean).length === 0) return { ok: false, error: w.errors.failed };
  const kinds = await setOwnerKinds(g.storeId, clean);
  if (!kinds) return { ok: false, error: w.errors.failed };
  await audit(g, "app.telegram_owner_alerts_switch", "Changed which Telegram alerts the owner gets.", { kinds: clean });
  revalidatePath("/app/telegram");
  const s = await ownerAlertState(g.storeId);
  return { ok: true, linked: !!s?.linked, kinds };
}

export async function unlinkOwnerAction(storeId: string): Promise<OwnerStateActionResult> {
  const g = await gate(storeId);
  if (!g.ok) return g;
  const w = telegramAlertsWords(await getLang());
  const done = await unlinkOwner(g.storeId);
  if (!done) {
    // Nothing to remove is not a failure of the person: report the real state.
    const s = await ownerAlertState(g.storeId);
    if (!s) return { ok: false, error: w.errors.failed };
    return { ok: true, linked: s.linked, kinds: s.kinds };
  }
  await audit(g, "app.telegram_owner_unlink", "Switched off the owner's Telegram alerts.");
  revalidatePath("/app/telegram");
  const s = await ownerAlertState(g.storeId);
  return { ok: true, linked: false, kinds: s?.kinds ?? kindsOf(null) };
}
