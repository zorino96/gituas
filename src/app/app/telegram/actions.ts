"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { telegramWords } from "@/lib/i18n/telegram";
import { forgetStoredMessages } from "@/lib/shop/forget";
import { connectBot, disconnectBot } from "@/lib/telegram/account";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { auditUserId } from "@/lib/workspace/audit-user";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type Result = { ok: true; username?: string | null } | { ok: false; error: string };

const PATH = "/app/telegram";

// The audit text never carries the token: only the bot's public username.
async function audit(tenantId: string, action: string, reasoning: string, metadata: Prisma.InputJsonObject = {}) {
  const userId = await auditUserId();
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata: userId ? { ...metadata, userId } : metadata, ...(userId ? { userId } : {}) } });
}

async function session() {
  const [w, ws] = await Promise.all([getLang().then(telegramWords), currentWorkspace()]);
  if (!ws) return { ok: false as const, error: w.errors.signIn };
  if (!telegramEnabledFor(ws.id)) return { ok: false as const, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false as const, error: w.errors.shopOnly };
  if (!can(ws.role, "configure")) return { ok: false as const, error: w.errors.notAllowed };
  return { ok: true as const, ws, w };
}

/** The shop store that holds (or will hold) the bot: the one with a bot, else the oldest. */
async function tgStore(tenantId: string) {
  return (
    (await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true } })) ??
    (await db.store.findFirst({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: { id: true } }))
  );
}

export async function connectTelegramAction(token: string): Promise<Result> {
  const s = await session();
  if (!s.ok) return s;
  const { ws, w } = s;
  const clean = String(token ?? "").trim();
  if (!clean) return { ok: false, error: w.errors.empty };
  const store = await tgStore(ws.id);
  if (!store) return { ok: false, error: w.errors.no_store };
  const r = await connectBot(store.id, ws.id, clean);
  if (!r.ok) return { ok: false, error: w.errors[r.code] };
  await audit(ws.id, "app.telegram_connect", "Connected a Telegram bot.", { bot: r.username ?? r.botId });
  revalidatePath(PATH);
  return { ok: true, username: r.username };
}

export async function disconnectTelegramAction(): Promise<Result> {
  const s = await session();
  if (!s.ok) return s;
  const { ws, w } = s;
  const store = await tgStore(ws.id);
  if (!store) return { ok: false, error: w.errors.no_store };
  const r = await disconnectBot(store.id, ws.id);
  if (!r.ok) return { ok: false, error: w.errors[r.code] };
  if (r.oldBotId) {
    // The conversations go with the bot, as the privacy policy promises.
    await forgetStoredMessages(ws.id, "TELEGRAM", r.oldBotId);
    await audit(ws.id, "app.telegram_disconnect", "Disconnected the Telegram bot.", {});
  }
  revalidatePath(PATH);
  return { ok: true };
}
