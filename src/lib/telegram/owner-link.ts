// Owner alerts on Telegram (PLAN-3): linking the shop owner's own Telegram chat to the shop's bot.
// The one-time code exists only in the return value of createOwnerLink: the database keeps its sha256 and nothing else.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import qrcode from "qrcode-generator";

import { db } from "@/lib/db";
import { botLink } from "./links";
import { kindsOf, ownerAlertsEnabledFor, OWNER_ALERT_KINDS, type OwnerAlertKind } from "./owner-flag";

export const LINK_MINUTES = 15;
const EDGE = 4;
const CODE_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");

export type CreateLinkResult =
  | { ok: true; link: string; expiresAt: Date; qr: { path: string; size: number } }
  | { ok: false; reason: "off" | "no_bot" | "failed" };

function qrOf(link: string): { path: string; size: number } {
  try {
    const code = qrcode(0, "M");
    code.addData(link);
    code.make();
    const n = code.getModuleCount();
    let path = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) path += `M${x + EDGE} ${y + EDGE}h1v1h-1z`;
    return { path, size: n + EDGE * 2 };
  } catch {
    return { path: "", size: 0 };
  }
}

/** Makes (and stores the hash of) a fresh one-time code for a store of this workspace. A new press replaces the old code. */
export async function createOwnerLink(storeId: string, tenantId: string, now = new Date()): Promise<CreateLinkResult> {
  try {
    if (!ownerAlertsEnabledFor(tenantId)) return { ok: false, reason: "off" };
    const store = await db.store.findFirst({ where: { id: storeId, tenantId }, select: { id: true, tgBotId: true, tgBotUsername: true } });
    if (!store || !store.tgBotId || !store.tgBotUsername) return { ok: false, reason: "no_bot" };
    const code = randomBytes(24).toString("base64url");
    const expiresAt = new Date(now.getTime() + LINK_MINUTES * 60_000);
    await db.store.update({ where: { id: store.id }, data: { tgOwnerLinkHash: sha256hex(code), tgOwnerLinkExp: expiresAt } });
    const link = botLink(store.tgBotUsername, `own_${code}`);
    return { ok: true, link, expiresAt, qr: qrOf(link) };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export type ConsumeResult =
  | { status: "linked"; previousChatId: string | null; botUsername: string | null }
  | { status: "invalid" | "expired" | "no_code" };

/**
 * A /start own_<code> arrived from `chatId`. Wrong code: "invalid". Right code but too late: "expired". Right and in time: the chat
 * is saved with ONE atomic update that also clears the code, so a second use (or a second chat racing for the same code) finds
 * nothing to claim.
 */
export async function consumeOwnerLink(storeId: string, code: string, chatId: string, now = new Date()): Promise<ConsumeResult> {
  const row = await db.store.findUnique({
    where: { id: storeId },
    select: { tgOwnerLinkHash: true, tgOwnerLinkExp: true, tgOwnerChatId: true, tgBotUsername: true },
  });
  if (!row?.tgOwnerLinkHash || !row.tgOwnerLinkExp) return { status: "no_code" };
  if (!CODE_SHAPE.test(code)) return { status: "invalid" };
  const given = Buffer.from(sha256hex(code), "hex");
  const stored = Buffer.from(row.tgOwnerLinkHash, "hex");
  if (given.length !== stored.length || !timingSafeEqual(given, stored)) return { status: "invalid" };
  if (row.tgOwnerLinkExp.getTime() <= now.getTime()) return { status: "expired" };
  const claim = await db.store.updateMany({
    where: { id: storeId, tgOwnerLinkHash: row.tgOwnerLinkHash, tgOwnerLinkExp: { gt: now } },
    data: { tgOwnerChatId: chatId, tgOwnerLinkedAt: now, tgOwnerLinkHash: null, tgOwnerLinkExp: null },
  });
  if (claim.count !== 1) return { status: "invalid" };
  return {
    status: "linked",
    previousChatId: row.tgOwnerChatId && row.tgOwnerChatId !== chatId ? row.tgOwnerChatId : null,
    botUsername: row.tgBotUsername,
  };
}

/** Removes the owner chat (and any waiting code). With `onlyChatId` only when that chat is still the linked one. */
export async function unlinkOwner(storeId: string, onlyChatId?: string): Promise<boolean> {
  try {
    const r = await db.store.updateMany({
      where: { id: storeId, ...(onlyChatId ? { tgOwnerChatId: onlyChatId } : {}) },
      data: { tgOwnerChatId: null, tgOwnerLinkedAt: null, tgOwnerLinkHash: null, tgOwnerLinkExp: null },
    });
    return r.count > 0;
  } catch {
    return false;
  }
}

export type OwnerAlertState = {
  linked: boolean;
  linkedAt: Date | null;
  kinds: Record<OwnerAlertKind, boolean>;
  botUsername: string | null;
};

/** What the card and the tools show. Never returns the chat id. */
export async function ownerAlertState(storeId: string): Promise<OwnerAlertState | null> {
  try {
    const s = await db.store.findUnique({
      where: { id: storeId },
      select: { tgOwnerChatId: true, tgOwnerAlerts: true, tgOwnerLinkedAt: true, tgBotUsername: true },
    });
    if (!s) return null;
    return { linked: !!s.tgOwnerChatId, linkedAt: s.tgOwnerLinkedAt ?? null, kinds: kindsOf(s.tgOwnerAlerts), botUsername: s.tgBotUsername ?? null };
  } catch {
    return null;
  }
}

/** Switches single kinds on or off; the kinds not named keep their state. */
export async function setOwnerKinds(storeId: string, patch: Partial<Record<OwnerAlertKind, boolean>>): Promise<Record<OwnerAlertKind, boolean> | null> {
  try {
    const s = await db.store.findUnique({ where: { id: storeId }, select: { tgOwnerAlerts: true } });
    if (!s) return null;
    const next = kindsOf(s.tgOwnerAlerts);
    for (const k of OWNER_ALERT_KINDS) if (typeof patch[k] === "boolean") next[k] = patch[k] as boolean;
    await db.store.update({ where: { id: storeId }, data: { tgOwnerAlerts: next } });
    return next;
  } catch {
    return null;
  }
}
