// A store's Telegram channels (and groups the bot may post in): add, verify, discover, sample member counts.
// Every function is flag-guarded, never throws on Telegram errors, and never returns or logs the bot token.
import { db } from "@/lib/db";
import { tgTokenFor } from "./account";
import type { TgErr } from "./api";
import { getChat, getChatMember, getChatMemberCount } from "./api-more";
import { telegramEnabled, telegramEnabledFor } from "./flag";
import { MAX_TG_CHANNELS, parseChannelRef } from "./rules";

export type ChannelCode =
  | "bad_ref"
  | "invite_link"
  | "not_found"
  | "not_admin"
  | "no_post_right"
  | "limit"
  | "token"
  | "other";

export type ChannelRow = {
  id: string;
  chatId: string;
  kind: string;
  title: string | null;
  username: string | null;
  canPost: boolean;
  autopost: boolean;
  members: number | null;
  membersAt: Date | null;
};

export type ChannelResult = { ok: true; channel: ChannelRow } | { ok: false; code: ChannelCode };
export type ChannelTrend = {
  id: string;
  chatId: string;
  title: string | null;
  points: Array<{ day: string; members: number }>;
};

const SELECT = {
  id: true,
  chatId: true,
  kind: true,
  title: true,
  username: true,
  canPost: true,
  autopost: true,
  members: true,
  membersAt: true,
} as const;

const POSTABLE_TYPES = new Set(["channel", "supergroup", "group"]);
const fail = (code: ChannelCode): { ok: false; code: ChannelCode } => ({ ok: false, code });
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

// 401 = token revoked. A 400/403 on a chat lookup means the chat does not exist or the bot cannot see it.
function codeOf(e: TgErr, whenChat: ChannelCode): ChannelCode {
  if (e.status === 401 || e.code === 401) return "token";
  if (e.status === 400 || e.status === 403 || e.code === 400 || e.code === 403) return whenChat;
  return "other";
}

async function botOf(storeId: string, tenantId: string) {
  const store = await db.store.findFirst({ where: { id: storeId, tenantId }, select: { tenantId: true, tgBotId: true } });
  if (!store?.tgBotId) return null;
  const token = await tgTokenFor({ tenantId: store.tenantId, tgBotId: store.tgBotId });
  return token ? { token, botId: store.tgBotId } : null;
}

export async function addChannel(storeId: string, tenantId: string, ref: string): Promise<ChannelResult> {
  if (!telegramEnabledFor(tenantId)) return fail("other");
  const parsed = parseChannelRef(ref);
  if ("error" in parsed) return fail(parsed.error === "invite_link" ? "invite_link" : "bad_ref");
  const bot = await botOf(storeId, tenantId);
  if (!bot) return fail("token");

  const chat = await getChat(bot.token, parsed.kind === "username" ? `@${parsed.value}` : parsed.value);
  if (!chat.ok) return fail(codeOf(chat, "not_found"));
  if (!POSTABLE_TYPES.has(chat.result.type)) return fail("bad_ref");

  // Proving the bot is an admin here also proves no other shop can claim this chat without its own bot being admin.
  const me = await getChatMember(bot.token, chat.result.id, bot.botId);
  if (!me.ok) return fail(codeOf(me, "not_admin"));
  if (me.result.status !== "administrator" && me.result.status !== "creator") return fail("not_admin");
  if (!me.result.canPost) return fail("no_post_right");

  const known = await db.telegramChat.findFirst({ where: { storeId, chatId: chat.result.id }, select: { id: true } });
  if (!known) {
    const count = await db.telegramChat.count({ where: { storeId } });
    if (count >= MAX_TG_CHANNELS) return fail("limit");
  }

  const n = await getChatMemberCount(bot.token, chat.result.id);
  const data = {
    kind: chat.result.type,
    title: chat.result.title,
    username: chat.result.username,
    canPost: true,
    ...(n.ok ? { members: n.result, membersAt: new Date() } : {}),
  };
  const row = await db.telegramChat.upsert({
    where: { storeId_chatId: { storeId, chatId: chat.result.id } },
    create: { storeId, tenantId, chatId: chat.result.id, ...data },
    update: data,
    select: SELECT,
  });
  return { ok: true, channel: row };
}

type MemberUpdate = {
  my_chat_member?: {
    chat?: { id?: number | string; type?: string; title?: string; username?: string };
    new_chat_member?: { status?: string; can_post_messages?: boolean };
  };
};

// Called by the webhook for a my_chat_member update. A removal keeps the row (posts and scheduled items still refer to it).
export async function recordMyChatMember(
  storeId: string,
  tenantId: string,
  update: unknown,
): Promise<"added" | "removed" | "ignored"> {
  if (!telegramEnabledFor(tenantId)) return "ignored";
  const m = (update as MemberUpdate | null)?.my_chat_member;
  const chat = m?.chat;
  const type = chat?.type ?? "";
  if (!chat || chat.id == null || !POSTABLE_TYPES.has(type)) return "ignored";
  const chatId = String(chat.id);
  const status = m?.new_chat_member?.status ?? "";
  const rights = m?.new_chat_member?.can_post_messages;
  const canPost =
    status === "creator" || (status === "administrator" && (type === "channel" ? rights === true : rights !== false));

  if (!canPost) {
    const r = await db.telegramChat.updateMany({ where: { storeId, chatId }, data: { canPost: false, autopost: false } });
    return r.count > 0 ? "removed" : "ignored";
  }
  const known = await db.telegramChat.findFirst({ where: { storeId, chatId }, select: { id: true } });
  if (!known && (await db.telegramChat.count({ where: { storeId } })) >= MAX_TG_CHANNELS) return "ignored";
  const data = { kind: type, title: chat.title ?? null, username: chat.username ?? null, canPost: true };
  await db.telegramChat.upsert({
    where: { storeId_chatId: { storeId, chatId } },
    create: { storeId, tenantId, chatId, ...data },
    update: data,
  });
  return "added";
}

export async function listChannels(storeId: string): Promise<ChannelRow[]> {
  if (!telegramEnabled()) return [];
  return db.telegramChat.findMany({ where: { storeId }, orderBy: { createdAt: "asc" }, select: SELECT });
}

export async function getChannel(storeId: string, id: string): Promise<ChannelRow | null> {
  if (!telegramEnabled()) return null;
  return db.telegramChat.findFirst({ where: { id, storeId }, select: SELECT });
}

// Removes our row only. The bot stays in the chat: leaving it is the owner's choice in Telegram.
export async function removeChannel(storeId: string, id: string): Promise<boolean> {
  if (!telegramEnabled()) return false;
  const row = await db.telegramChat.findFirst({ where: { id, storeId }, select: { id: true } });
  if (!row) return false;
  await db.telegramChatStat.deleteMany({ where: { chatRowId: id } });
  await db.telegramChat.deleteMany({ where: { id, storeId } });
  return true;
}

export async function setAutopost(
  storeId: string,
  id: string,
  on: boolean,
): Promise<{ ok: true } | { ok: false; code: "not_found" | "no_post_right" }> {
  if (!telegramEnabled()) return { ok: false, code: "not_found" };
  const row = await db.telegramChat.findFirst({ where: { id, storeId }, select: { canPost: true } });
  if (!row) return { ok: false, code: "not_found" };
  if (on && !row.canPost) return { ok: false, code: "no_post_right" };
  await db.telegramChat.updateMany({ where: { id, storeId }, data: { autopost: on } });
  return { ok: true };
}

// Re-checks rights and member count. A chat the bot can no longer see keeps its row with canPost=false.
export async function refreshChannel(storeId: string, tenantId: string, id: string): Promise<ChannelResult> {
  if (!telegramEnabledFor(tenantId)) return fail("other");
  const row = await db.telegramChat.findFirst({ where: { id, storeId }, select: { chatId: true } });
  if (!row) return fail("not_found");
  const bot = await botOf(storeId, tenantId);
  if (!bot) return fail("token");

  const me = await getChatMember(bot.token, row.chatId, bot.botId);
  if (!me.ok && codeOf(me, "other") === "token") return fail("token");
  const canPost = me.ok && me.result.canPost && (me.result.status === "administrator" || me.result.status === "creator");
  const chat = await getChat(bot.token, row.chatId);
  const n = await getChatMemberCount(bot.token, row.chatId);
  const channel = await db.telegramChat.update({
    where: { id },
    data: {
      canPost,
      ...(canPost ? {} : { autopost: false }),
      ...(chat.ok ? { title: chat.result.title, username: chat.result.username } : {}),
      ...(n.ok ? { members: n.result, membersAt: new Date() } : {}),
    },
    select: SELECT,
  });
  return { ok: true, channel };
}

// One stat row per channel per day (a second call the same day updates it). Returns the last 30 days per channel.
export async function sampleMembers(storeId: string): Promise<ChannelTrend[]> {
  if (!telegramEnabled()) return [];
  const store = await db.store.findFirst({ where: { id: storeId }, select: { tenantId: true } });
  if (!store || !telegramEnabledFor(store.tenantId)) return [];
  const bot = await botOf(storeId, store.tenantId);
  const rows = await db.telegramChat.findMany({
    where: { storeId },
    orderBy: { createdAt: "asc" },
    select: { id: true, chatId: true, title: true, canPost: true },
  });
  if (rows.length === 0) return [];

  const now = new Date();
  const today = dayOf(now);
  if (bot) {
    for (const r of rows) {
      if (!r.canPost) continue;
      const n = await getChatMemberCount(bot.token, r.chatId);
      if (!n.ok) continue;
      await db.telegramChatStat.upsert({
        where: { chatRowId_day: { chatRowId: r.id, day: today } },
        create: { chatRowId: r.id, day: today, members: n.result },
        update: { members: n.result },
      });
      await db.telegramChat.update({ where: { id: r.id }, data: { members: n.result, membersAt: now } });
    }
  }
  const from = dayOf(new Date(now.getTime() - 29 * 24 * 3600 * 1000));
  const stats = await db.telegramChatStat.findMany({
    where: { chatRowId: { in: rows.map((r) => r.id) }, day: { gte: from } },
    orderBy: { day: "asc" },
    select: { chatRowId: true, day: true, members: true },
  });
  return rows.map((r) => ({
    id: r.id,
    chatId: r.chatId,
    title: r.title,
    points: stats.filter((s) => s.chatRowId === r.id).map((s) => ({ day: s.day, members: s.members })),
  }));
}
