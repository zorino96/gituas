"use server";

// Server actions of the Channels card. Every one answers "off" when the flag is off for the workspace and needs
// the `publish` right. Errors come back as words in the person's language, never as raw Telegram text,
// and the bot token never leaves the library.
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { telegramChannelsWords, type ChannelsWords } from "@/lib/i18n/telegram-channels";
import { tgTokenFor } from "@/lib/telegram/account";
import type { TgErr } from "@/lib/telegram/api";
import { sendPoll, sendText } from "@/lib/telegram/api-more";
import {
  addChannel,
  getChannel,
  listChannels,
  refreshChannel,
  removeChannel,
  setAutopost,
  type ChannelRow,
  type ChannelResult,
} from "@/lib/telegram/channels";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { permalinkOf } from "@/lib/telegram/rules";
import { auditUserId } from "@/lib/workspace/audit-user";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type Fail = { ok: false; error: string };
export type ChannelView = {
  id: string;
  chatId: string;
  kind: string;
  title: string | null;
  username: string | null;
  canPost: boolean;
  autopost: boolean;
  members: number | null;
  membersAt: string | null;
  /** Daily member counts of the last 30 days, oldest first. */
  trend: Array<{ day: string; members: number }>;
};
export type ChannelsData = { ok: true; channels: ChannelView[] } | Fail;
export type ChannelOne = { ok: true; channel: ChannelView } | Fail;
export type PollInput = { question: string; options: string[] };

const POLL_QUESTION_MAX = 300;
const POLL_OPTION_MAX = 100;
const POLL_OPTIONS_MIN = 2;
const POLL_OPTIONS_MAX = 12;
const DAY_MS = 24 * 3600 * 1000;

async function audit(tenantId: string, action: string, reasoning: string, metadata: Prisma.InputJsonObject = {}) {
  const userId = await auditUserId();
  await db.auditLog.create({
    data: { tenantId, actor: "USER", action, reasoning, metadata: userId ? { ...metadata, userId } : metadata, ...(userId ? { userId } : {}) },
  });
}

async function session() {
  const [w, ws] = await Promise.all([getLang().then(telegramChannelsWords), currentWorkspace()]);
  if (!ws) return { ok: false as const, error: w.errors.signIn };
  if (!telegramEnabledFor(ws.id)) return { ok: false as const, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false as const, error: w.errors.shopOnly };
  if (!can(ws.role, "publish")) return { ok: false as const, error: w.errors.notAllowed };
  return { ok: true as const, ws, w };
}

/** The store that holds this workspace's bot. */
async function botStore(tenantId: string) {
  return db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true, tenantId: true, tgBotId: true } });
}

function words(w: ChannelsWords, code: string): string {
  const e = w.errors as Record<string, string>;
  return e[code] ?? w.errors.failed;
}

function view(r: ChannelRow, trend: ChannelView["trend"] = []): ChannelView {
  return {
    id: r.id,
    chatId: r.chatId,
    kind: r.kind,
    title: r.title,
    username: r.username,
    canPost: r.canPost,
    autopost: r.autopost,
    members: r.members,
    membersAt: r.membersAt ? r.membersAt.toISOString() : null,
    trend,
  };
}

async function trendOf(ids: string[]): Promise<Map<string, ChannelView["trend"]>> {
  const out = new Map<string, ChannelView["trend"]>();
  if (ids.length === 0) return out;
  const from = new Date(Date.now() - 29 * DAY_MS).toISOString().slice(0, 10);
  const stats = await db.telegramChatStat.findMany({
    where: { chatRowId: { in: ids }, day: { gte: from } },
    orderBy: { day: "asc" },
    select: { chatRowId: true, day: true, members: true },
  });
  for (const s of stats) {
    const list = out.get(s.chatRowId) ?? [];
    list.push({ day: s.day, members: s.members });
    out.set(s.chatRowId, list);
  }
  return out;
}

async function oneView(r: ChannelRow): Promise<ChannelView> {
  return view(r, (await trendOf([r.id])).get(r.id) ?? []);
}

/** Maps a Telegram refusal to words. A local refusal (status 0) is a size problem caught before sending. */
function sendFailure(w: ChannelsWords, e: TgErr): string {
  if (e.status === 0) return /too long/i.test(e.description) ? w.errors.poll_too_long : w.errors.failed;
  if (e.status === 401 || e.code === 401) return w.errors.token;
  if (e.status === 429 || e.code === 429) return w.errors.rate;
  if (e.status === 403 || e.code === 403) return w.errors.not_admin;
  if (e.status === 400 && /chat not found/i.test(e.description)) return w.errors.not_found;
  return w.errors.failed;
}

/** The channels of this shop with the member trend of the last 30 days. Reads our own tables only. */
export async function listChannelsAction(): Promise<ChannelsData> {
  const s = await session();
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const rows = await listChannels(store.id);
  const trend = await trendOf(rows.map((r) => r.id));
  return { ok: true, channels: rows.map((r) => view(r, trend.get(r.id) ?? [])) };
}

/** `ref` is what the person pasted: @name, a name, a t.me link or a chat id. */
export async function addChannelAction(ref: string): Promise<ChannelOne> {
  const s = await session();
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const r: ChannelResult = await addChannel(store.id, s.ws.id, String(ref ?? "").slice(0, 200));
  if (!r.ok) return { ok: false, error: words(s.w, r.code) };
  await audit(s.ws.id, "app.telegram_channel_add", "Added a Telegram channel.", { channel: r.channel.id });
  return { ok: true, channel: await oneView(r.channel) };
}

export async function refreshChannelAction(id: string): Promise<ChannelOne> {
  const s = await session();
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const r = await refreshChannel(store.id, s.ws.id, String(id ?? ""));
  if (!r.ok) return { ok: false, error: words(s.w, r.code) };
  return { ok: true, channel: await oneView(r.channel) };
}

export async function removeChannelAction(id: string): Promise<{ ok: true } | Fail> {
  const s = await session();
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const done = await removeChannel(store.id, String(id ?? ""));
  if (!done) return { ok: false, error: s.w.errors.not_found };
  await audit(s.ws.id, "app.telegram_channel_remove", "Removed a Telegram channel.", { channel: String(id) });
  return { ok: true };
}

export async function setChannelAutopostAction(id: string, on: boolean): Promise<{ ok: true } | Fail> {
  const s = await session();
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const r = await setAutopost(store.id, String(id ?? ""), on === true);
  if (!r.ok) return { ok: false, error: words(s.w, r.code) };
  await audit(s.ws.id, "app.telegram_channel_autopost", on === true ? "Turned autopilot posts on for a channel." : "Turned autopilot posts off for a channel.", { channel: String(id) });
  return { ok: true };
}

/** Checks the poll before any call: 1 question up to 300 characters, 2 to 12 options up to 100 each. */
function cleanPoll(w: ChannelsWords, raw: unknown): { ok: true; question: string; options: string[] } | Fail {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const question = typeof r.question === "string" ? r.question.trim() : "";
  if (!question) return { ok: false, error: w.errors.poll_question };
  const options = Array.isArray(r.options) ? r.options.map((o) => (typeof o === "string" ? o.trim() : "")) : [];
  // Blank rows of the form are dropped; a poll needs real options only.
  const kept = options.filter((o) => o.length > 0);
  if (kept.length < POLL_OPTIONS_MIN || kept.length > POLL_OPTIONS_MAX) return { ok: false, error: w.errors.poll_options };
  if (question.length > POLL_QUESTION_MAX || kept.some((o) => o.length > POLL_OPTION_MAX)) return { ok: false, error: w.errors.poll_too_long };
  return { ok: true, question, options: kept };
}

async function postable(id: string, tenantId: string, w: ChannelsWords) {
  const store = await botStore(tenantId);
  if (!store) return { ok: false as const, error: w.errors.no_bot };
  const row = await getChannel(store.id, String(id ?? ""));
  if (!row) return { ok: false as const, error: w.errors.not_found };
  if (!row.canPost) return { ok: false as const, error: w.errors.not_admin };
  const token = await tgTokenFor({ tenantId: store.tenantId, tgBotId: store.tgBotId });
  if (!token) return { ok: false as const, error: w.errors.token };
  return { ok: true as const, row, token };
}

export async function sendPollAction(id: string, poll: PollInput): Promise<{ ok: true; link: string | null } | Fail> {
  const s = await session();
  if (!s.ok) return s;
  const clean = cleanPoll(s.w, poll);
  if (!clean.ok) return clean;
  const t = await postable(id, s.ws.id, s.w);
  if (!t.ok) return t;
  const sent = await sendPoll(t.token, t.row.chatId, { question: clean.question, options: clean.options, chatType: t.row.kind });
  if (!sent.ok) return { ok: false, error: sendFailure(s.w, sent) };
  // Only that a poll went out is logged, never its words.
  await audit(s.ws.id, "app.telegram_poll", "Sent a poll to a Telegram channel.", { channel: t.row.id });
  return { ok: true, link: permalinkOf({ username: t.row.username, chatId: t.row.chatId, messageId: sent.result.messageId }) };
}

/** A short silent text, so the person sees the bot can really post before the first real post. */
export async function testPostAction(id: string): Promise<{ ok: true; link: string | null } | Fail> {
  const s = await session();
  if (!s.ok) return s;
  const t = await postable(id, s.ws.id, s.w);
  if (!t.ok) return t;
  const sent = await sendText(t.token, t.row.chatId, s.w.test.text, { silent: true });
  if (!sent.ok) return { ok: false, error: sendFailure(s.w, sent) };
  await audit(s.ws.id, "app.telegram_channel_test", "Sent a test post to a Telegram channel.", { channel: t.row.id });
  return { ok: true, link: permalinkOf({ username: t.row.username, chatId: t.row.chatId, messageId: sent.result.messageId }) };
}
