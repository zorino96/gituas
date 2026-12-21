"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { telegramWords } from "@/lib/i18n/telegram";
import { pauseThread } from "@/lib/shop/pause";
import { tgTokenFor } from "@/lib/telegram/account";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { sendTgOwnerText } from "@/lib/telegram/send";
import { inboxMedia } from "@/lib/whatsapp/media";
import { auditUserId } from "@/lib/workspace/audit-user";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type TgThread = { chatId: string; name: string | null; lastText: string; lastAt: string; needsYou: boolean };
export type TgLine = { id: string; from: "them" | "you" | "bot"; text: string; at: string; media?: { type: string; url: string } };
export type TgSendResult = { ok: true } | { ok: false; error: string; code?: "blocked" };

const SINCE_DAYS = 30;
const MAX_ROWS = 3000;
const MAX_TEXT = 4096;
const NEEDS_YOU = new Set(["needs_you", "unclear", "ai_limit"]);
// A private chat id is the buyer's numeric Telegram id.
const CHAT_ID = /^-?\d{1,20}$/;

async function audit(tenantId: string, action: string, reasoning: string, metadata: Prisma.InputJsonObject = {}) {
  const userId = await auditUserId();
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata: userId ? { ...metadata, userId } : metadata, ...(userId ? { userId } : {}) } });
}

// These are server actions, so anyone can call them with any store id: the workspace, flag and role are checked here, never trusted from the caller.
async function session() {
  const [w, ws] = await Promise.all([getLang().then(telegramWords), currentWorkspace()]);
  if (!ws) return { ok: false as const, error: w.errors.signIn };
  if (!telegramEnabledFor(ws.id)) return { ok: false as const, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false as const, error: w.errors.shopOnly };
  if (!can(ws.role, "engage")) return { ok: false as const, error: w.errors.notAllowed };
  return { ok: true as const, ws, w };
}

/** The Telegram threads of a store, newest first. Empty when the flag is off, the caller is not allowed or the store is not theirs. */
export async function loadTelegramThreads(storeId: string): Promise<TgThread[]> {
  const s = await session();
  if (!s.ok) return [];
  const store = await db.store.findFirst({ where: { id: storeId, tenantId: s.ws.id }, select: { id: true } });
  if (!store) return [];
  const since = new Date(Date.now() - SINCE_DAYS * 86_400_000);
  const rows = await db.conversationMessage.findMany({
    where: { storeId: store.id, platform: "TELEGRAM", createdAt: { gt: since } },
    orderBy: { createdAt: "desc" },
    take: MAX_ROWS,
    select: { direction: true, content: true, authorId: true, authorName: true, createdAt: true, outcomeReason: true },
  });
  // Newest first: the first row met for a chat is its last message. It needs the owner only while it is the buyer's own
  // message that the bot sent to the pile; an answer after it (the owner's, or the bot's) clears it.
  const byChat = new Map<string, TgThread>();
  for (const r of rows) {
    if (!r.authorId) continue;
    let t = byChat.get(r.authorId);
    if (!t) {
      const waiting = r.direction === "INBOUND" && !!r.outcomeReason && NEEDS_YOU.has(r.outcomeReason);
      t = { chatId: r.authorId, name: null, lastText: r.content ?? "", lastAt: r.createdAt.toISOString(), needsYou: waiting };
      byChat.set(r.authorId, t);
    }
    if (r.direction === "INBOUND") t.name ??= r.authorName ?? null;
  }
  return [...byChat.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, 100);
}

/** One thread in time order: the buyer, the owner's replies and the bot's own answers. */
export async function loadTelegramThread(storeId: string, chatId: string): Promise<TgLine[]> {
  const s = await session();
  if (!s.ok || !CHAT_ID.test(chatId)) return [];
  const store = await db.store.findFirst({ where: { id: storeId, tenantId: s.ws.id }, select: { id: true } });
  if (!store) return [];
  const since = new Date(Date.now() - SINCE_DAYS * 86_400_000);
  const [rows, jobs] = await Promise.all([
    db.conversationMessage.findMany({
      where: { storeId: store.id, platform: "TELEGRAM", authorId: chatId, createdAt: { gt: since } },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, direction: true, content: true, audioUrl: true, createdAt: true },
    }),
    db.outboxJob.findMany({
      where: { storeId: store.id, status: "SENT", kind: "DM_ANSWER", recipientId: chatId, message: { platform: "TELEGRAM" }, updatedAt: { gt: since } },
      select: { id: true, payload: true, updatedAt: true },
    }),
  ]);
  const lines: TgLine[] = rows.map((r) => {
    // A voice note is shown as its transcript ("[audio] words"); a file only when it sits on our own storage.
    const media = inboxMedia(r.content, r.audioUrl);
    return { id: r.id, from: r.direction === "INBOUND" ? "them" : "you", text: r.content ?? "", at: r.createdAt.toISOString(), ...(media ? { media } : {}) };
  });
  for (const j of jobs) {
    const text = (j.payload as { message?: { text?: string } } | null)?.message?.text;
    if (text) lines.push({ id: j.id, from: "bot", text, at: j.updatedAt.toISOString() });
  }
  return lines.sort((a, b) => a.at.localeCompare(b.at));
}

/** The owner answers a buyer from the inbox. The bot then rests 30 minutes in this chat (it cannot see the owner typing in Telegram itself). */
export async function sendTelegramReplyAction(chatId: string, text: string): Promise<TgSendResult> {
  const s = await session();
  if (!s.ok) return s;
  const { ws, w } = s;
  const id = String(chatId ?? "");
  const body = String(text ?? "").trim();
  if (!CHAT_ID.test(id) || !body) return { ok: false, error: w.sendFailed };
  // Never cut the owner's words: too long is refused.
  if (body.length > MAX_TEXT) return { ok: false, error: w.sendFailed };
  const store = await db.store.findFirst({ where: { tenantId: ws.id, tgBotId: { not: null } }, select: { id: true, tenantId: true, tgBotId: true } });
  if (!store) return { ok: false, error: w.errors.no_store };
  // Only a buyer who wrote to this bot can be answered.
  const known = await db.conversationMessage.findFirst({ where: { storeId: store.id, platform: "TELEGRAM", authorId: id, direction: "INBOUND" }, select: { id: true } });
  if (!known) return { ok: false, error: w.sendFailed };
  const token = await tgTokenFor(store);
  if (!token) return { ok: false, error: w.sendFailed };
  const r = await sendTgOwnerText(token, id, body);
  if (!r.ok) return r.failure === "gone" ? { ok: false, error: w.blockedByBuyer, code: "blocked" } : { ok: false, error: w.sendFailed };
  await db.conversationMessage.create({
    data: { storeId: store.id, platform: "TELEGRAM", channelType: "DM", direction: "OUTBOUND", status: "SENT", content: body, externalMessageId: `${id}:${r.id}`, externalThreadId: id, authorId: id },
  });
  await pauseThread(ws.id, "TELEGRAM", id);
  await audit(ws.id, "app.telegram_reply", "Answered a Telegram buyer from the inbox.", { chatId: id });
  revalidatePath("/app/telegram");
  return { ok: true };
}
