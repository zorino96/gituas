// Telegram Business mode (TELEGRAM_BUSINESS=1, on top of TELEGRAM_ENABLED): the shop's bot is connected to the owner's own
// Telegram account (Settings, Business, Chatbots) and answers inside the owner's chats with buyers.
//
//   business_connection          -> TelegramBusinessConnection row (rights, on/off)
//   business_message             -> a buyer message becomes an INBOUND row and goes through the shop pipeline;
//                                   a message the OWNER typed in the Telegram app becomes an OUTBOUND row and rests the bot
//                                   for that chat (same 30 minute rule as WhatsApp coexistence)
//   edited_business_message      -> the stored words change while nothing has answered yet
//   deleted_business_messages    -> an unanswered buyer message is dropped
//
// A business thread id is "<connectionId>|<chatId>" (business-send.ts): it keeps these chats apart from the bot's own
// private chat with the same person, and tells sendDm to answer through the connection. Nothing here sends.
import { after } from "next/server";

import { db } from "@/lib/db";
import { pauseThread } from "@/lib/shop/pause";
import { processMessage } from "@/lib/shop/pipeline";
import { transcribeVoiceNote } from "@/lib/shop/voice-note";
import { businessEnabled, businessThreadId } from "./business-send";
import { telegramEnabledFor } from "./flag";
import { storeTgMedia } from "./media";
import { parseTgUpdate, type TgDmEvent } from "./parse";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const idStr = (v: unknown): string | null =>
  typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" && /^-?\d+$/.test(v) ? v : null;

export type BusinessStore = { id: string; tenantId: string; automationEnabled: boolean };

const KINDS = ["business_connection", "business_message", "edited_business_message", "deleted_business_messages"] as const;

/** True for the four Business update kinds (pure; the caller checks the flag). */
export function isBusinessUpdate(update: unknown): boolean {
  const u = rec(update);
  return !!u && KINDS.some((k) => rec(u[k]) !== null);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : "unknown error");

async function onConnection(store: BusinessStore, c: Rec): Promise<void> {
  const connectionId = str(c.id);
  const userChatId = idStr(c.user_chat_id) ?? idStr(rec(c.user)?.id);
  if (!connectionId || !userChatId) return;
  const rights = rec(c.rights);
  // New API versions send `rights.can_reply`; older ones a plain `can_reply`.
  const canReply = rights?.can_reply === true || c.can_reply === true;
  const data = { userChatId, canReply, rights: (rights ?? undefined) as never, isEnabled: c.is_enabled !== false };
  await db.telegramBusinessConnection.upsert({
    where: { connectionId },
    create: { storeId: store.id, connectionId, ...data },
    update: data,
  });
}

/** The connection of this store for a business update, or null (an unknown or foreign connection is ignored). */
async function connectionOf(store: BusinessStore, id: string | null) {
  if (!id) return null;
  const row = await db.telegramBusinessConnection.findUnique({ where: { connectionId: id }, select: { storeId: true, connectionId: true, userChatId: true, canReply: true, isEnabled: true } });
  return row && row.storeId === store.id ? row : null;
}

function eventOf(update: Rec, m: Rec): TgDmEvent | null {
  const ev = parseTgUpdate({ update_id: update.update_id, message: m });
  return ev && ev.kind === "dm" ? ev : null;
}

async function onMessage(store: BusinessStore, update: Rec, m: Rec): Promise<void> {
  // What our own bot sent for the owner comes back too: it is already recorded by the outbox and must not rest the bot.
  if (rec(m.sender_business_bot)) return;
  const conn = await connectionOf(store, str(m.business_connection_id));
  if (!conn) return;
  const ev = eventOf(update, m);
  if (!ev) return;
  const threadId = businessThreadId(conn.connectionId, ev.chatId);
  const fromOwner = idStr(rec(m.from)?.id) === conn.userChatId;
  const externalMessageId = `${conn.connectionId}|${ev.messageId}`;

  let row: { id: string };
  try {
    row = await db.conversationMessage.create({
      data: {
        storeId: store.id,
        platform: "TELEGRAM",
        channelType: "DM",
        direction: fromOwner ? "OUTBOUND" : "INBOUND",
        status: fromOwner ? "SENT" : "RECEIVED",
        content: ev.text,
        audioUrl: ev.audioRef,
        externalMessageId,
        externalThreadId: threadId,
        authorId: threadId,
        ...(fromOwner ? {} : { authorHandle: ev.handle ?? ev.senderName ?? ev.chatId, authorName: ev.senderName }),
      },
      select: { id: true },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return; // redelivered
    throw e;
  }

  if (fromOwner) {
    // The owner is answering by hand in the Telegram app: the bot rests in this chat.
    await pauseThread(store.tenantId, "TELEGRAM", threadId);
    return;
  }
  const media = ev.media;
  if (!store.automationEnabled || !conn.isEnabled || !conn.canReply) {
    // Kept for the inbox; nothing answers it.
    if (media) after(() => storeTgMedia(row.id, store.id, media));
    return;
  }
  after(async () => {
    const kept = media ? storeTgMedia(row.id, store.id, media) : null;
    if (ev.audioRef) {
      await transcribeVoiceNote(row.id, store.id, { kind: "tg", fileId: ev.audioRef.replace(/^tg-file:/, "") }).catch((e) => console.error("[telegram] business voice failed:", errText(e)));
    }
    await processMessage(row.id, { delay: false }).catch((e) => console.error("[telegram] business processing failed:", errText(e)));
    await kept;
  });
}

async function onEdit(store: BusinessStore, update: Rec, m: Rec): Promise<void> {
  const conn = await connectionOf(store, str(m.business_connection_id));
  if (!conn) return;
  const ev = eventOf(update, m);
  if (!ev) return;
  await db.conversationMessage.updateMany({
    where: { storeId: store.id, platform: "TELEGRAM", externalMessageId: `${conn.connectionId}|${ev.messageId}`, direction: "INBOUND", status: "RECEIVED", outcome: null, outcomeReason: null },
    data: { content: ev.text },
  });
}

async function onDeleted(store: BusinessStore, d: Rec): Promise<void> {
  const conn = await connectionOf(store, str(d.business_connection_id));
  const chatId = idStr(rec(d.chat)?.id);
  const ids = Array.isArray(d.message_ids) ? d.message_ids.map(idStr).filter((x): x is string => !!x) : [];
  if (!conn || !chatId || !ids.length) return;
  // Only a message nothing has answered yet is dropped; an answered one stays as history.
  await db.conversationMessage.deleteMany({
    where: {
      storeId: store.id,
      platform: "TELEGRAM",
      direction: "INBOUND",
      status: "RECEIVED",
      outcome: null,
      outcomeReason: null,
      externalMessageId: { in: ids.map((id) => `${conn.connectionId}|${chatId}:${id}`) },
    },
  });
}

/** Handles one Business update. A no-op unless both flags are on. Never throws: the webhook answers 200 anyway. */
export async function handleBusinessUpdate(store: BusinessStore, update: unknown): Promise<void> {
  if (!businessEnabled() || !telegramEnabledFor(store.tenantId)) return;
  const u = rec(update);
  if (!u) return;
  try {
    const c = rec(u.business_connection);
    if (c) return await onConnection(store, c);
    const m = rec(u.business_message);
    if (m) return await onMessage(store, u, m);
    const e = rec(u.edited_business_message);
    if (e) return await onEdit(store, u, e);
    const d = rec(u.deleted_business_messages);
    if (d) return await onDeleted(store, d);
  } catch (e) {
    console.error("[telegram] business update failed:", errText(e));
  }
}
