"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { waitsForOwner } from "@/lib/chat/needs-you";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramInboxWords } from "@/lib/i18n/telegram-inbox";
import { answerMissed } from "@/lib/shop/missed";
import { activePause, pauseThread, resumeThread } from "@/lib/shop/pause";
import { tgTokenFor } from "@/lib/telegram/account";
import { deleteMessage, setReaction } from "@/lib/telegram/api-more";
import { sendChatAction, tgErrorText, tgFailure } from "@/lib/telegram/api";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { sendTgOwnerText } from "@/lib/telegram/send";
import { inboxMedia } from "@/lib/whatsapp/media";
import { auditUserId } from "@/lib/workspace/audit-user";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type TgBotState = "on" | "resting" | "off";
export type TgThread = {
  chatId: string;
  name: string | null;
  handle: string | null;
  lastText: string;
  lastAt: string;
  needsYou: boolean;
  /** Buyer messages after the newest message we sent in this chat (no schema change: derived from the rows). */
  unread: number;
  blockedBot: boolean;
  ownerBlocked: boolean;
  botState: TgBotState;
  /** When a resting bot answers again. */
  restUntil: string | null;
  orderId: string | null;
};
export type TgLine = {
  id: string;
  from: "them" | "you" | "bot";
  text: string;
  at: string;
  media?: { type: string; url: string };
  /** A message we sent from Gituas: only these can be deleted. */
  own?: boolean;
};
export type TgSendResult = { ok: true } | { ok: false; error: string; code?: "blocked" };
export type TgControlResult = { ok: true; message: string } | { ok: false; error: string; code?: "blocked" };
export type TgBotMode = "on" | "off" | "rest";

const SINCE_DAYS = 30;
const MAX_ROWS = 3000;
const MAX_CHATS = 100;
/** How many times "older chats" can widen the list. */
const MAX_OLDER = 50;
const MAX_TEXT = 4096;
const MAX_SEARCH = 80;
const MAX_UNREAD = 99;
// A private chat id is the buyer's numeric Telegram id.
const CHAT_ID = /^-?\d{1,20}$/;

async function audit(tenantId: string, action: string, reasoning: string, metadata: Prisma.InputJsonObject = {}) {
  const userId = await auditUserId();
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata: userId ? { ...metadata, userId } : metadata, ...(userId ? { userId } : {}) } });
}

// These are server actions, so anyone can call them with any store id: the workspace, flag and role are checked here, never trusted from the caller.
async function session() {
  const [lang, ws] = await Promise.all([getLang(), currentWorkspace()]);
  const w = telegramWords(lang);
  if (!ws) return { ok: false as const, error: w.errors.signIn };
  if (!telegramEnabledFor(ws.id)) return { ok: false as const, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false as const, error: w.errors.shopOnly };
  if (!can(ws.role, "engage")) return { ok: false as const, error: w.errors.notAllowed };
  return { ok: true as const, ws, w, iw: telegramInboxWords(lang) };
}

/** The store that has the bot, and the chat when it is one a buyer started (only a buyer who wrote to this bot has a chat). */
async function chatOf(ws: { id: string }, chatId: unknown) {
  const id = String(chatId ?? "");
  if (!CHAT_ID.test(id)) return null;
  const store = await db.store.findFirst({ where: { tenantId: ws.id, tgBotId: { not: null } }, select: { id: true, tenantId: true, tgBotId: true } });
  if (!store) return null;
  const known = await db.conversationMessage.findFirst({ where: { storeId: store.id, platform: "TELEGRAM", authorId: id, direction: "INBOUND" }, select: { id: true } });
  return known ? { store, chatId: id } : null;
}

const numberPart = (externalMessageId: string | null, chatId: string): string | null => {
  const m = externalMessageId?.startsWith(`${chatId}:`) ? externalMessageId.slice(chatId.length + 1) : null;
  return m && /^\d{1,15}$/.test(m) ? m : null;
};

/**
 * The Telegram threads of a store, newest first. Empty when the flag is off, the caller is not allowed or the store is not theirs.
 * `search` filters on the buyer's words, name and @username on the server, over the whole history.
 * The list itself is the last 30 days and 100 chats; each `older` step drops the 30 days and adds another 100.
 */
export async function loadTelegramThreads(storeId: string, opts: { search?: string; older?: number } = {}): Promise<TgThread[]> {
  const s = await session();
  if (!s.ok) return [];
  const store = await db.store.findFirst({ where: { id: storeId, tenantId: s.ws.id }, select: { id: true } });
  if (!store) return [];
  const now = new Date();
  const since = new Date(now.getTime() - SINCE_DAYS * 86_400_000);
  const q = String(opts?.search ?? "").trim().replace(/^@/, "").slice(0, MAX_SEARCH);
  const steps = 1 + Math.min(MAX_OLDER, Math.max(0, Math.trunc(Number(opts?.older) || 0)));
  const window = q || steps > 1 ? {} : { createdAt: { gt: since } };
  let only: string[] | null = null;
  if (q) {
    const [byWords, byPerson] = await Promise.all([
      db.conversationMessage.findMany({ where: { storeId: store.id, platform: "TELEGRAM", OR: [{ content: { contains: q, mode: "insensitive" } }, { authorName: { contains: q, mode: "insensitive" } }] }, orderBy: { createdAt: "desc" }, select: { authorId: true }, take: MAX_ROWS }),
      db.telegramContact.findMany({ where: { storeId: store.id, OR: [{ name: { contains: q, mode: "insensitive" } }, { handle: { contains: q, mode: "insensitive" } }] }, select: { chatId: true }, take: 200 }),
    ]);
    only = [...new Set([...byWords.map((r) => r.authorId), ...byPerson.map((c) => c.chatId)].filter((x): x is string => !!x))];
    if (!only.length) return [];
  }
  const rows = await db.conversationMessage.findMany({
    where: { storeId: store.id, platform: "TELEGRAM", ...window, ...(only ? { authorId: { in: only } } : {}) },
    orderBy: { createdAt: "desc" },
    take: MAX_ROWS * steps,
    select: { id: true, direction: true, content: true, authorId: true, authorName: true, createdAt: true, outcomeReason: true },
  });
  // Newest first: the first row met for a chat is its last message. It needs the owner only while it is the buyer's own
  // message that the bot sent to the pile; an answer after it (the owner's, or the bot's) clears it.
  // Unread: the buyer's rows met before the first row we sent (they are the newer ones).
  const blank = (chatId: string, r: (typeof rows)[number], waiting: boolean): TgThread => ({
    chatId, name: null, handle: null, lastText: r.content ?? "", lastAt: r.createdAt.toISOString(), needsYou: waiting,
    unread: 0, blockedBot: false, ownerBlocked: false, botState: "on", restUntil: null, orderId: null,
  });
  const byChat = new Map<string, TgThread>();
  const sentSeen = new Set<string>();
  const rowChat = new Map<string, string>();
  for (const r of rows) {
    if (!r.authorId) continue;
    rowChat.set(r.id, r.authorId);
    let t = byChat.get(r.authorId);
    if (!t) {
      t = blank(r.authorId, r, r.direction === "INBOUND" && waitsForOwner(r.outcomeReason));
      byChat.set(r.authorId, t);
    }
    if (r.direction === "INBOUND") {
      t.name ??= r.authorName ?? null;
      if (!sentSeen.has(r.authorId) && t.unread < MAX_UNREAD) t.unread += 1;
    } else sentSeen.add(r.authorId);
  }
  const chatIds = [...byChat.keys()];
  if (chatIds.length) {
    const [contacts, pauses, orders] = await Promise.all([
      db.telegramContact.findMany({ where: { storeId: store.id, chatId: { in: chatIds } }, select: { chatId: true, name: true, handle: true, blockedBot: true, ownerBlocked: true } }),
      db.threadPause.findMany({ where: { tenantId: s.ws.id, platform: "TELEGRAM", threadKey: { in: chatIds }, ...activePause(now) }, select: { threadKey: true, until: true } }),
      // An order's source is one of the chat's own rows: the buyer key alone is shared by every platform (a WhatsApp number could equal a chat id).
      db.order.findMany({ where: { storeId: store.id, sourceMessageId: { in: [...rowChat.keys()] } }, orderBy: { createdAt: "desc" }, select: { id: true, sourceMessageId: true } }),
    ]);
    for (const c of contacts) {
      const t = byChat.get(c.chatId);
      if (!t) continue;
      t.name ??= c.name;
      t.handle = c.handle;
      t.blockedBot = c.blockedBot;
      t.ownerBlocked = c.ownerBlocked;
    }
    for (const p of pauses) {
      const t = byChat.get(p.threadKey);
      if (!t) continue;
      t.botState = p.until ? "resting" : "off";
      t.restUntil = p.until ? p.until.toISOString() : null;
    }
    for (const o of orders) {
      const t = byChat.get(rowChat.get(o.sourceMessageId ?? "") ?? "");
      if (t && !t.orderId) t.orderId = o.id;
    }
  }
  return [...byChat.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, MAX_CHATS * steps);
}

/** How many chats there ever were (as the list counts them), so it can say what it leaves out. 0 when it cannot be read. */
export async function telegramChatTotal(storeId: string): Promise<number> {
  const s = await session();
  if (!s.ok) return 0;
  const store = await db.store.findFirst({ where: { id: storeId, tenantId: s.ws.id }, select: { id: true } });
  if (!store) return 0;
  try {
    const rows = await db.conversationMessage.groupBy({ by: ["authorId"], where: { storeId: store.id, platform: "TELEGRAM" } });
    return rows.filter((r) => r.authorId).length;
  } catch {
    return 0;
  }
}

/** One thread in time order: the buyer, the owner's replies and the bot's own answers. */
export async function loadTelegramThread(storeId: string, chatId: string): Promise<TgLine[]> {
  const s = await session();
  if (!s.ok || !CHAT_ID.test(chatId)) return [];
  const store = await db.store.findFirst({ where: { id: storeId, tenantId: s.ws.id }, select: { id: true } });
  if (!store) return [];
  const since = new Date(Date.now() - SINCE_DAYS * 86_400_000);
  const read = (after: Date | null) =>
    Promise.all([
      db.conversationMessage.findMany({
        where: { storeId: store.id, platform: "TELEGRAM", authorId: chatId, ...(after ? { createdAt: { gt: after } } : {}) },
        orderBy: { createdAt: "desc" },
        take: 500,
        select: { id: true, direction: true, content: true, audioUrl: true, externalMessageId: true, createdAt: true },
      }),
      db.outboxJob.findMany({
        where: { storeId: store.id, status: "SENT", kind: "DM_ANSWER", recipientId: chatId, message: { platform: "TELEGRAM" }, ...(after ? { updatedAt: { gt: after } } : {}) },
        select: { id: true, payload: true, updatedAt: true },
      }),
    ]);
  let [rows, jobs] = await read(since);
  // An older chat (opened from "older chats" or a search) has nothing in the last 30 days: show what it has.
  if (!rows.length && !jobs.length) [rows, jobs] = await read(null);
  const lines: TgLine[] = rows.map((r) => {
    // A voice note is shown as its transcript ("[audio] words"); a file only when it sits on our own storage.
    const media = inboxMedia(r.content, r.audioUrl);
    return { id: r.id, from: r.direction === "INBOUND" ? "them" : "you", text: r.content ?? "", at: r.createdAt.toISOString(), ...(r.direction === "OUTBOUND" && r.externalMessageId ? { own: true } : {}), ...(media ? { media } : {}) };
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

// ---------- inbox controls (TP21) ----------

function done(message: string): TgControlResult {
  revalidatePath("/app/telegram");
  return { ok: true, message };
}

/** Per chat: the bot on, resting for 30 minutes, or out for good. A person blocked by the shop keeps the bot out until they are unblocked. */
export async function setChatBotAction(chatId: string, mode: TgBotMode): Promise<TgControlResult> {
  const s = await session();
  if (!s.ok) return s;
  const { ws, iw } = s;
  if (mode !== "on" && mode !== "off" && mode !== "rest") return { ok: false, error: iw.errors.failed };
  const chat = await chatOf(ws, chatId);
  if (!chat) return { ok: false, error: iw.errors.unknownChat };
  const contact = await db.telegramContact.findFirst({ where: { storeId: chat.store.id, chatId: chat.chatId }, select: { ownerBlocked: true } });
  if (mode === "on") {
    if (contact?.ownerBlocked) return { ok: false, error: iw.errors.unblockFirst };
    // The newest answer by hand: the buyer's message left because of the rest is taken up after it.
    const pause = await db.threadPause.findUnique({ where: { tenantId_platform_threadKey: { tenantId: ws.id, platform: "TELEGRAM", threadKey: chat.chatId } }, select: { createdAt: true } });
    await resumeThread(ws.id, "TELEGRAM", chat.chatId);
    const answered = pause ? await answerMissed(chat.store.id, chat.chatId, pause.createdAt, new Date(), "TELEGRAM").catch(() => false) : false;
    await audit(ws.id, "app.telegram_bot_on", "Turned the bot on in one Telegram chat.", { chatId: chat.chatId });
    return done(answered ? iw.doneBotOnAnswered : iw.doneBotOn);
  }
  // A pause with no end is never shortened by pauseThread, so a rest starts from a clean row.
  if (mode === "rest") {
    await resumeThread(ws.id, "TELEGRAM", chat.chatId);
    await pauseThread(ws.id, "TELEGRAM", chat.chatId);
    await audit(ws.id, "app.telegram_bot_rest", "Rested the bot in one Telegram chat.", { chatId: chat.chatId });
    return done(iw.doneBotRest);
  }
  await pauseThread(ws.id, "TELEGRAM", chat.chatId, { forGood: true });
  await audit(ws.id, "app.telegram_bot_off", "Turned the bot off in one Telegram chat.", { chatId: chat.chatId });
  return done(iw.doneBotOff);
}

/** A local blocklist: the webhook keeps storing what the person writes but the bot never answers. (banChatMember is for groups only.) */
export async function blockChatAction(chatId: string, on: boolean): Promise<TgControlResult> {
  const s = await session();
  if (!s.ok) return s;
  const { ws, iw } = s;
  const chat = await chatOf(ws, chatId);
  if (!chat) return { ok: false, error: iw.errors.unknownChat };
  const ownerBlocked = on === true;
  await db.telegramContact.upsert({
    where: { storeId_chatId: { storeId: chat.store.id, chatId: chat.chatId } },
    create: { storeId: chat.store.id, chatId: chat.chatId, ownerBlocked },
    update: { ownerBlocked },
  });
  if (ownerBlocked) await pauseThread(ws.id, "TELEGRAM", chat.chatId, { forGood: true });
  else await resumeThread(ws.id, "TELEGRAM", chat.chatId);
  await audit(ws.id, ownerBlocked ? "app.telegram_block" : "app.telegram_unblock", ownerBlocked ? "Blocked a Telegram person." : "Unblocked a Telegram person.", { chatId: chat.chatId });
  return done(ownerBlocked ? iw.doneBlocked : iw.doneUnblocked);
}

/** The bot reacts to one of the buyer's messages. `messageId` is our row id; emoji null takes the reaction away. The emoji list is checked by setReaction. */
export async function reactAction(chatId: string, messageId: string, emoji: string | null): Promise<TgControlResult> {
  const s = await session();
  if (!s.ok) return s;
  const { ws, w, iw } = s;
  const chat = await chatOf(ws, chatId);
  if (!chat) return { ok: false, error: iw.errors.unknownChat };
  const row = await db.conversationMessage.findFirst({ where: { id: String(messageId ?? ""), storeId: chat.store.id, platform: "TELEGRAM", authorId: chat.chatId, direction: "INBOUND" }, select: { externalMessageId: true } });
  const n = row ? numberPart(row.externalMessageId, chat.chatId) : null;
  if (!n) return { ok: false, error: iw.errors.noMessage };
  const token = await tgTokenFor(chat.store);
  if (!token) return { ok: false, error: iw.errors.failed };
  const r = await setReaction(token, chat.chatId, n, emoji);
  if (!r.ok) return tgFailure(r) === "gone" ? { ok: false, error: w.blockedByBuyer, code: "blocked" } : { ok: false, error: iw.errors.reactFailed };
  return done(emoji === null ? iw.doneReactionRemoved : iw.doneReacted);
}

/** Deletes a message we sent from Gituas. Telegram decides whether it may (a bot can delete its own private messages); its own words are shown when it refuses. */
export async function deleteOwnMessageAction(chatId: string, messageId: string): Promise<TgControlResult> {
  const s = await session();
  if (!s.ok) return s;
  const { ws, iw } = s;
  const chat = await chatOf(ws, chatId);
  if (!chat) return { ok: false, error: iw.errors.unknownChat };
  const row = await db.conversationMessage.findFirst({ where: { id: String(messageId ?? ""), storeId: chat.store.id, platform: "TELEGRAM", authorId: chat.chatId }, select: { id: true, direction: true, externalMessageId: true } });
  if (!row) return { ok: false, error: iw.errors.noMessage };
  // Only what we sent: a buyer's message is theirs.
  if (row.direction !== "OUTBOUND") return { ok: false, error: iw.errors.notYours };
  const n = numberPart(row.externalMessageId, chat.chatId);
  if (!n) return { ok: false, error: iw.errors.notYours };
  const token = await tgTokenFor(chat.store);
  if (!token) return { ok: false, error: iw.errors.failed };
  const r = await deleteMessage(token, chat.chatId, n);
  if (!r.ok) return { ok: false, error: iw.errors.deleteRefused(tgErrorText(r, token)) };
  await db.conversationMessage.deleteMany({ where: { id: row.id, storeId: chat.store.id, direction: "OUTBOUND" } });
  await audit(ws.id, "app.telegram_delete_message", "Deleted a message sent to a Telegram buyer.", { chatId: chat.chatId });
  return done(iw.doneDeleted);
}

/** "typing..." for 5 seconds while the owner writes. Best effort: a failure is not shown. */
export async function sendTypingAction(chatId: string): Promise<{ ok: boolean }> {
  const s = await session();
  if (!s.ok) return { ok: false };
  const chat = await chatOf(s.ws, chatId);
  if (!chat) return { ok: false };
  const token = await tgTokenFor(chat.store);
  if (!token) return { ok: false };
  const r = await sendChatAction(token, chat.chatId, "typing");
  return { ok: r.ok };
}
