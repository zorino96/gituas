// Telegram, read tools for the owner chat (Phase 2, TP26): everything the person can look at on the Telegram page, as chat tools.
// Reads only. The registry (TP30) offers them; this file registers nothing and does nothing at load.
//
//   telegram_status            bot, link, health, channels, order notices, what is missing, the next step
//   get_telegram_guide         the tutorial (create the bot, dress it, share it, test it, channel, help) in the caller's language
//   list_telegram_chats        the buyers' private chats: name, handle, last text, needs-you, bot state
//   get_telegram_chat          the messages of one chat (with the ids of files)
//   list_telegram_channels     channels and groups the bot posts in: members, canPost, autopost, 30-day change
//   get_telegram_channel_stats members now, 30-day trend and post count of the channels
//   list_telegram_posts        what the bot posted, with the ids edit and delete take
//   get_telegram_profile       the bot's name, about text, description, commands and menu button
//   get_telegram_links         the bot link, one link per product, the number of starts
//   list_telegram_scheduled    channel posts waiting for their time
//
// Rules: every tool answers "not available" when the Telegram switch is off for the workspace and touches nothing; a workspace with no bot gets
// the plain way to connect one. A bot token is never read, returned, or accepted here: it is pasted on the Telegram page only. The two tools
// that return buyers' words are `untrusted`. Heavy modules load when a tool runs, so listing the tools stays light.
import { z } from "zod";
import { waitsForOwner } from "@/lib/chat/needs-you";
import type { Lang } from "@/lib/i18n/lang";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { whole } from "../wrap";
import { defineRead, type ChatTool, type ReadResult, type ToolCtx, type ViewBlock } from "../types";
import { clip, MODEL_ITEMS_MAX, MODEL_TEXT_MAX, withinDeadline } from "./reads-shared";

/** What the registry offers a workspace that has no bot yet: only these two (TP30). */
export const TELEGRAM_BASE_READ_NAMES = ["telegram_status", "get_telegram_guide"] as const;

const PAGE = "/app/telegram";
const DAY = 86_400_000;
const CHAT_ID = /^-?\d{1,20}$/;
const FLAG_DAYS = 3;
const SINCE_DAYS = 30;

const words = (ckb: string, ar: string, en: string): Record<Lang, string> => ({ ckb, ar, en });
const T = {
  reading: words("زانیاری تێلیگرام دەخوێنمەوە…", "أقرأ بيانات تيليغرام…", "Reading Telegram…"),
  openPage: words("کردنەوەی لاپەڕەی تێلیگرام", "فتح صفحة تيليغرام", "Open the Telegram page"),
  guide: words("ڕێنمایی تێلیگرام", "دليل تيليغرام", "Telegram guide"),
  off: words("تێلیگرام بۆ ئەم شوێنکارییە چالاک نییە.", "تيليغرام غير متاح لمساحة العمل هذه.", "Telegram is not available for this workspace."),
  noBot: words("هێشتا بۆتی تێلیگرام پەیوەست نەکراوە.", "لم يُربط بوت تيليغرام بعد.", "No Telegram bot is connected yet."),
} as const;

const res = (data: unknown, note: string, view?: ViewBlock[]): ReadResult => ({ data, note, ...(view ? { view } : {}) });

/** The standard "not available" answer: the switch is off for this workspace. Nothing was read. */
const offResult = (ctx: ToolCtx): ReadResult => res({ available: false, reason: "telegram_off" }, "Telegram is not available for this workspace.", [{ kind: "note", text: T.off[ctx.lang], tone: "info" }]);

const noBotResult = (ctx: ToolCtx): ReadResult =>
  res(
    { available: false, connected: false, reason: "no_bot", page: PAGE },
    `No Telegram bot is connected. The person makes the bot in @BotFather and pastes its token on the Telegram page (${PAGE}); the token is never typed in this chat. The Telegram guide has the steps.`,
    [{ kind: "stats", items: [], cta: { label: T.openPage[ctx.lang], href: PAGE } }, { kind: "note", text: T.noBot[ctx.lang], tone: "info" }],
  );

type StoreRow = { id: string; tenantId: string; tgBotId: string | null; tgBotUsername: string | null; tgWelcome: string | null; tgOrderNotices: boolean | null };

async function storeOf(ctx: ToolCtx): Promise<StoreRow | null> {
  const { db } = await import("@/lib/db");
  const select = { id: true, tenantId: true, tgBotId: true, tgBotUsername: true, tgWelcome: true, tgOrderNotices: true } as const;
  const withBot = await db.store.findFirst({ where: { tenantId: ctx.tenantId, tgBotId: { not: null } }, select });
  return withBot ?? (await db.store.findFirst({ where: { tenantId: ctx.tenantId }, select }));
}

/** The store that has a bot, or the answer to give. */
async function botStoreOf(ctx: ToolCtx): Promise<{ store: StoreRow } | { answer: ReadResult }> {
  if (!telegramEnabledFor(ctx.tenantId)) return { answer: offResult(ctx) };
  const store = await storeOf(ctx);
  if (!store?.tgBotId) return { answer: noBotResult(ctx) };
  return { store };
}

const atName = (u: string | null | undefined): string | null => (u ? `@${u.replace(/^@/, "")}` : null);
const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
const fileKind = (content: string | null): string | undefined => {
  const m = /^\[(photo|document|audio|sticker|video|location|contact)\b/.exec(content ?? "");
  return m ? m[1] : undefined;
};

// --- telegram_status ------------------------------------------------------------------------------------------------------------------------

const telegram_status = defineRead({
  name: "telegram_status",
  description:
    "Reads the state of the shop's Telegram: whether a bot is connected, its @username and link, the bot's health (token alive, webhook set), the channels and groups it can post in, whether order notices are on, what is missing and the next step. " +
    "A bot token is never shown, and it is added only on the Telegram page of the app. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    if (!telegramEnabledFor(ctx.tenantId)) return offResult(ctx);
    const store = await storeOf(ctx);
    if (!store?.tgBotId) return noBotResult(ctx);
    const [{ checkBot }, { listChannels }, { botLink }, { MAX_TG_CHANNELS }] = await Promise.all([
      import("@/lib/telegram/health"),
      import("@/lib/telegram/channels"),
      import("@/lib/telegram/links"),
      import("@/lib/telegram/rules"),
    ]);
    const live = await withinDeadline(ctx.deadline, () => checkBot(store.id));
    const channels = await listChannels(store.id).catch(() => []);
    const health = live.ok
      ? {
          state: live.value.state,
          pending_updates: live.value.pendingUpdates,
          webhook_up_to_date: live.value.allowedUpdatesOk,
          ...(live.value.lastError ? { last_error: clip(live.value.lastError, 200) } : {}),
        }
      : { state: "unknown", reason: live.reason };
    const username = store.tgBotUsername ?? (live.ok ? live.value.username : null);
    const link = username ? botLink(username) : null;

    const missing: string[] = [];
    let next = "Everything is set. Share the bot link with buyers or post to a channel.";
    if (live.ok && live.value.state === "token_revoked") {
      missing.push("a working token");
      next = `The token no longer works (it was revoked). The person gets a new token from @BotFather (/mybots, API Token) and pastes it on the Telegram page (${PAGE}).`;
    } else if (live.ok && (live.value.state === "webhook_missing" || live.value.state === "webhook_other" || !live.value.allowedUpdatesOk)) {
      missing.push("a repaired webhook");
      next = "The bot is not receiving messages correctly. A repair of the webhook fixes it.";
    } else if (channels.length === 0) {
      missing.push("a channel (only needed for posting)");
      next = "Add a channel: make the bot an admin with the right to post, then add the channel. The guide's channel part has the steps.";
    }
    const noPost = channels.filter((c) => !c.canPost);
    if (noPost.length) missing.push(`post right in ${noPost.length} channel(s)`);

    const data = {
      available: true,
      connected: true,
      bot: atName(username),
      link,
      health,
      channels: channels.slice(0, MODEL_ITEMS_MAX).map((c) => ({ id: c.id, title: clip(c.title, 80) || c.username || c.chatId, kind: c.kind, can_post: c.canPost, autopost: c.autopost, members: c.members })),
      channel_count: channels.length,
      channel_limit: MAX_TG_CHANNELS,
      order_notices: store.tgOrderNotices === true,
      custom_welcome: !!store.tgWelcome,
      missing,
      next_step: next,
      page: PAGE,
    };
    // Owner alerts (PLAN-3): only with the flag on; off, the data and the note are exactly what they were.
    const alerts = process.env.TELEGRAM_OWNER_ALERTS === "1" ? await import("@/lib/mcp/telegram-hints").then((m) => m.ownerAlertsStatus(ctx.tenantId)).catch(() => null) : null;
    const view: ViewBlock[] = [
      {
        kind: "stats",
        items: [
          { label: "Bot", value: atName(username) ?? "-" },
          { label: "Health", value: String(health.state) },
          { label: "Channels", value: String(channels.length) },
        ],
        cta: { label: T.openPage[ctx.lang], href: PAGE },
      },
    ];
    if (alerts) return res({ ...data, owner_alerts: { linked: alerts.linked, switches: alerts.switches } }, alerts.sentence ? `${next} ${alerts.sentence}` : next, view);
    return res(data, next, view);
  },
});

// --- get_telegram_guide ---------------------------------------------------------------------------------------------------------------------

const GUIDE_PARTS = ["create", "dress", "share", "test", "channel", "help", "know"] as const;

const get_telegram_guide = defineRead({
  name: "get_telegram_guide",
  description:
    "Gives the Telegram tutorial in the person's language: create the bot in @BotFather, copy the token, dress the bot (name, about text, picture), share the link, test it, add a channel, fix problems, and what Telegram can and cannot do. " +
    `part: create, dress, share, test, channel, help or know for the steps of one part; leave it out for the list of parts. The token is pasted only on the Telegram page (${PAGE}), never in a chat. Read only.`,
  schema: z.object({ part: z.enum(GUIDE_PARTS).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.guide[lang],
  // The guide is words only and shows no private data, but Telegram stays hidden from a workspace the switch is off for.
  async run(ctx, args): Promise<ReadResult> {
    if (!telegramEnabledFor(ctx.tenantId)) return offResult(ctx);
    const { telegramGuideWords, stepsOf, BOTFATHER_URL } = await import("@/lib/i18n/telegram-guide");
    const g = telegramGuideWords(ctx.lang);
    // Owner alerts (PLAN-3): one more step at the end of the test part, only while the flag is on for this workspace.
    const ownerAlerts = process.env.TELEGRAM_OWNER_ALERTS === "1";
    const cta = { label: T.openPage[ctx.lang], href: PAGE };
    const safe = { token: `Never type or paste the bot token in this chat: it is pasted only on the Telegram page (${PAGE}).` };
    if (!args.part) {
      const parts = GUIDE_PARTS.map((id) => ({ part: id, title: g.parts[id].title, intro: g.parts[id].intro, steps: stepsOf(g, id, ownerAlerts).length }));
      return {
        data: { title: g.title, intro: g.intro, botfather: BOTFATHER_URL, page: PAGE, parts, token_warning: g.tokenWarning.body, rule: safe.token },
        view: [{ kind: "list", title: g.title, items: parts.map((p) => ({ title: p.title, sub: p.intro })) }, { kind: "stats", items: [], cta }],
        note: "These are the parts of the guide; fetch one part for its steps.",
        document: true,
      };
    }
    const part = g.parts[args.part];
    const steps = stepsOf(g, args.part, ownerAlerts).map((s, i) => ({ n: i + 1, title: s.title, body: s.body, ...(s.tip ? { tip: s.tip } : {}), ...(s.warn ? { warning: s.warn } : {}), ...(s.copy ? { copy: s.copy } : {}) }));
    // Owner alerts (PLAN-3): after the test part, one hint while the owner's Telegram is not linked. Flag off: nothing is read or added.
    const alertsHint =
      args.part === "test" && process.env.TELEGRAM_OWNER_ALERTS === "1"
        ? await import("@/lib/mcp/telegram-hints").then((m) => m.ownerAlertsStatus(ctx.tenantId)).catch(() => null)
        : null;
    return {
      data: {
        part: args.part,
        title: part.title,
        intro: part.intro,
        steps,
        ...(args.part === "create" || args.part === "help" ? { token_warning: `${g.tokenWarning.title}. ${g.tokenWarning.body} ${g.tokenWarning.leak}` } : {}),
        botfather: BOTFATHER_URL,
        page: PAGE,
        rule: safe.token,
        ...(alertsHint?.sentence ? { owner_alerts: alertsHint.sentence } : {}),
      },
      view: [
        { kind: "list", title: part.title, items: steps.map((s) => ({ title: `${s.n}. ${s.title}`, sub: s.body })) },
        { kind: "stats", items: [], cta },
      ],
      note: "The steps of this part of the guide, in the person's language.",
      document: true,
    };
  },
});

// --- list_telegram_chats --------------------------------------------------------------------------------------------------------------------

const list_telegram_chats = defineRead({
  name: "list_telegram_chats",
  description:
    "Lists the private chats buyers started with the shop's Telegram bot in the last 30 days, newest first: name, @handle, the last message, whether the last message is the buyer's and waits for an answer, whether the assistant left it for the owner, and whether the bot answers in that chat. " +
    "chat_id identifies the chat for reading it and for sending to it. The texts are written by buyers. needs_you_only: only chats left for the owner. Read only.",
  schema: z.object({ needs_you_only: z.boolean().optional(), limit: z.number().int().min(1).max(MODEL_ITEMS_MAX).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  untrusted: true,
  label: (lang) => T.reading[lang],
  async run(ctx, args): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const { store } = gate;
    const { db } = await import("@/lib/db");
    const { activePause } = await import("@/lib/shop/pause");
    const now = new Date();
    const since = new Date(now.getTime() - SINCE_DAYS * DAY);
    const [rows, contacts, pauses] = await Promise.all([
      db.conversationMessage.findMany({
        where: { storeId: store.id, platform: "TELEGRAM", createdAt: { gt: since } },
        orderBy: { createdAt: "desc" },
        take: 3000,
        select: { id: true, direction: true, content: true, authorId: true, authorName: true, createdAt: true, outcomeReason: true },
      }),
      db.telegramContact.findMany({ where: { storeId: store.id }, select: { chatId: true, handle: true, blockedBot: true, ownerBlocked: true } }),
      db.threadPause.findMany({ where: { tenantId: ctx.tenantId, platform: "TELEGRAM", ...activePause(now) }, select: { threadKey: true, until: true } }),
    ]);
    const contactOf = new Map(contacts.map((c) => [c.chatId, c]));
    const pauseOf = new Map(pauses.map((p) => [p.threadKey, p]));
    type Chat = { chat_id: string; name: string | null; handle: string | null; last_text: string; last_at: string; awaiting_answer: boolean; needs_you: boolean; bot: string; blocked_bot?: boolean; blocked_by_shop?: boolean };
    const byChat = new Map<string, Chat>();
    const lastInbound = new Map<string, string>(); // chat id -> its newest message id, when that one is the buyer's
    for (const r of rows) {
      if (!r.authorId) continue;
      let c = byChat.get(r.authorId);
      if (!c) {
        const inbound = r.direction === "INBOUND";
        const fresh = now.getTime() - r.createdAt.getTime() < FLAG_DAYS * DAY;
        const k = contactOf.get(r.authorId);
        const p = pauseOf.get(r.authorId);
        c = {
          chat_id: r.authorId,
          name: null,
          handle: atName(k?.handle),
          last_text: clip(r.content, MODEL_TEXT_MAX),
          last_at: r.createdAt.toISOString(),
          awaiting_answer: inbound,
          needs_you: inbound && fresh && waitsForOwner(r.outcomeReason),
          bot: !p ? "on" : p.until ? "resting" : "off",
          ...(k?.blockedBot ? { blocked_bot: true } : {}),
          ...(k?.ownerBlocked ? { blocked_by_shop: true } : {}),
        };
        byChat.set(r.authorId, c);
        if (inbound) lastInbound.set(r.authorId, r.id);
      }
      if (r.direction === "INBOUND") c.name ??= r.authorName ? clip(r.authorName, 80) : null;
    }
    // The bot's own answers are send jobs, not message rows: a buyer message the bot already answered is not waiting.
    if (lastInbound.size) {
      const answered = await db.outboxJob.findMany({ where: { messageId: { in: [...lastInbound.values()] }, status: "SENT" }, select: { messageId: true } });
      const done = new Set(answered.map((j) => j.messageId));
      for (const [chatId, msgId] of lastInbound) if (done.has(msgId)) byChat.get(chatId)!.awaiting_answer = false;
    }
    let chats = [...byChat.values()].sort((a, b) => b.last_at.localeCompare(a.last_at));
    if (args.needs_you_only) chats = chats.filter((c) => c.needs_you);
    const total = chats.length;
    const shown = chats.slice(0, args.limit ?? MODEL_ITEMS_MAX);
    const view: ViewBlock[] = [
      {
        kind: "list",
        title: "Telegram",
        items: shown.map((c) => ({ title: c.name ?? c.handle ?? c.chat_id, sub: clip(c.last_text, 120), ...(c.needs_you ? { badge: "!" } : {}) })),
        ...(total > shown.length ? { more: total - shown.length } : {}),
        href: PAGE,
      },
    ];
    return res(
      { count: total, chats: shown },
      total ? `Chats of the last 30 days. needs_you means the assistant left the buyer's last message for the owner; bot is on, resting (30 minutes after an answer by hand) or off.${total > shown.length ? ` Only the newest ${shown.length} of ${total} are listed; the Telegram page of the app shows the others.` : ""}` : "No Telegram chats in the last 30 days.",
      view,
    );
  },
});

// --- get_telegram_chat ----------------------------------------------------------------------------------------------------------------------

const get_telegram_chat = defineRead({
  name: "get_telegram_chat",
  description:
    "Reads the messages of one Telegram chat with a buyer, oldest first: who wrote (buyer, shop, or the bot's automatic answer), the text, the time, and for a buyer's voice note, picture, file or sticker its type and the message id. " +
    "A voice note shows its words once they were heard. chat_id is exactly as the list of Telegram chats gives it. The texts are written by the buyer. limit: 1 to 50, default 30. Read only.",
  schema: z.object({ chat_id: z.string().trim().regex(CHAT_ID).describe("The Telegram chat id exactly as the list of Telegram chats returned it."), limit: z.number().int().min(1).max(50).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  untrusted: true,
  label: (lang) => T.reading[lang],
  async run(ctx, args): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const { store } = gate;
    const { db } = await import("@/lib/db");
    const since = new Date(Date.now() - SINCE_DAYS * DAY);
    const limit = args.limit ?? 30;
    const [rows, jobs, contact] = await Promise.all([
      db.conversationMessage.findMany({
        where: { storeId: store.id, platform: "TELEGRAM", authorId: args.chat_id, createdAt: { gt: since } },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: { id: true, direction: true, content: true, authorName: true, audioUrl: true, createdAt: true },
      }),
      db.outboxJob.findMany({
        where: { storeId: store.id, status: "SENT", kind: "DM_ANSWER", recipientId: args.chat_id, message: { platform: "TELEGRAM" }, updatedAt: { gt: since } },
        orderBy: { updatedAt: "desc" },
        take: limit,
        select: { id: true, payload: true, updatedAt: true },
      }),
      db.telegramContact.findFirst({ where: { storeId: store.id, chatId: args.chat_id }, select: { name: true, handle: true, blockedBot: true, ownerBlocked: true } }),
    ]);
    if (!rows.length && !contact) return res({ found: false }, "This workspace has no Telegram chat with that id. Use a chat_id exactly as the list of Telegram chats returned it.");
    type Line = { id: string; from: "buyer" | "shop" | "bot"; text: string; at: string; file?: string; voice?: boolean };
    const lines: Line[] = rows.map((r) => {
      const kind = r.direction === "INBOUND" ? fileKind(r.content) : undefined;
      const voice = r.direction === "INBOUND" && (kind === "audio" || !!r.audioUrl?.startsWith("tg-file:"));
      return { id: r.id, from: r.direction === "INBOUND" ? "buyer" : "shop", text: clip(r.content, MODEL_TEXT_MAX), at: r.createdAt.toISOString(), ...(kind ? { file: kind } : {}), ...(voice ? { voice: true } : {}) };
    });
    for (const j of jobs) {
      const text = (j.payload as { message?: { text?: string } } | null)?.message?.text;
      if (text) lines.push({ id: j.id, from: "bot", text: clip(text, MODEL_TEXT_MAX), at: j.updatedAt.toISOString() });
    }
    lines.sort((a, b) => a.at.localeCompare(b.at));
    const name = rows.find((r) => r.direction === "INBOUND" && r.authorName)?.authorName ?? contact?.name ?? null;
    const data = {
      chat_id: args.chat_id,
      name: name ? clip(name, 80) : null,
      handle: atName(contact?.handle),
      ...(contact?.blockedBot ? { blocked_bot: true } : {}),
      ...(contact?.ownerBlocked ? { blocked_by_shop: true } : {}),
      messages: lines.slice(-limit),
    };
    const older = rows.length >= limit || lines.length > limit ? " These are the newest messages; older ones of this chat are not included (limit goes up to 50)." : "";
    return {
      ...res(data, `Oldest first. A line with file is a buyer's voice note, picture, document, sticker or other file; a voice note's text holds its words once they were heard.${older}`, [
        { kind: "list", title: data.name ?? data.handle ?? args.chat_id, items: data.messages.map((m) => ({ title: `${m.from}: ${clip(m.text, 160)}`, sub: m.at })), href: PAGE },
      ]),
      // A conversation gets the larger room of the chat, so that it is not cut down.
      document: true,
    };
  },
});

// --- channels ---------------------------------------------------------------------------------------------------------------------------------

type Point = { day: string; members: number };

/** The last 30 days of member counts per channel row, from the stored daily samples (no network call). */
async function trendsOf(chatRowIds: string[]): Promise<Map<string, Point[]>> {
  const out = new Map<string, Point[]>();
  if (!chatRowIds.length) return out;
  const { db } = await import("@/lib/db");
  const from = dayOf(new Date(Date.now() - 29 * DAY));
  const stats = await db.telegramChatStat.findMany({ where: { chatRowId: { in: chatRowIds }, day: { gte: from } }, orderBy: { day: "asc" }, select: { chatRowId: true, day: true, members: true } });
  for (const s of stats) out.set(s.chatRowId, [...(out.get(s.chatRowId) ?? []), { day: s.day, members: s.members }]);
  return out;
}

const changeOf = (pts: Point[] | undefined): number | null => (pts && pts.length >= 2 ? pts[pts.length - 1].members - pts[0].members : null);

const list_telegram_channels = defineRead({
  name: "list_telegram_channels",
  description:
    "Lists the Telegram channels and groups the shop's bot is connected to: id, title, @name, kind, member count, whether the bot has the right to post, whether the autopilot posts there, and the change in members over the last 30 days. " +
    "id is the channel id the posting tools take. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const { listChannels } = await import("@/lib/telegram/channels");
    const rows = await listChannels(gate.store.id);
    const trends = await trendsOf(rows.map((r) => r.id));
    const channels = rows.slice(0, MODEL_ITEMS_MAX).map((r) => ({
      id: r.id,
      title: clip(r.title, 80) || r.username || r.chatId,
      username: atName(r.username),
      kind: r.kind,
      members: r.members,
      can_post: r.canPost,
      autopost: r.autopost,
      members_change_30d: changeOf(trends.get(r.id)),
    }));
    return res(
      { count: rows.length, channels },
      rows.length ? "can_post false means the bot lacks the right to post there. members_change_30d is null until two daily samples exist." : `No channel is connected. The guide's channel part has the steps (${PAGE}).`,
      [{ kind: "table", title: "Telegram", columns: ["Channel", "Members", "Post right", "Autopilot"], rows: channels.map((c) => [c.title, String(c.members ?? "-"), c.can_post ? "yes" : "no", c.autopost ? "on" : "off"]), href: PAGE }],
    );
  },
});

const get_telegram_channel_stats = defineRead({
  name: "get_telegram_channel_stats",
  description:
    "Reads how a Telegram channel is growing: members now, the daily member counts of the last 30 days, the change over those days and the number of posts the shop made there. Telegram gives bots no views or reactions per post, so none are returned. " +
    "channel: the id from the list of channels; left out, every channel. Read only.",
  schema: z.object({ channel: z.string().trim().min(1).max(60).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx, args): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const { listChannels } = await import("@/lib/telegram/channels");
    const { db } = await import("@/lib/db");
    let rows = await listChannels(gate.store.id);
    if (args.channel) {
      rows = rows.filter((r) => r.id === args.channel);
      if (!rows.length) return res({ found: false }, "This workspace has no Telegram channel with that id. Use an id exactly as the list of channels returned it.");
    }
    if (!rows.length) return res({ count: 0, channels: [] }, `No channel is connected (${PAGE}).`);
    const since = new Date(Date.now() - SINCE_DAYS * DAY);
    const [trends, total, recent] = await Promise.all([
      trendsOf(rows.map((r) => r.id)),
      db.telegramPost.groupBy({ by: ["chatId"], where: { storeId: gate.store.id, chatId: { in: rows.map((r) => r.chatId) }, deletedAt: null }, _count: { _all: true } }),
      db.telegramPost.groupBy({ by: ["chatId"], where: { storeId: gate.store.id, chatId: { in: rows.map((r) => r.chatId) }, deletedAt: null, publishedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    const totalOf = new Map(total.map((t) => [t.chatId, t._count._all]));
    const recentOf = new Map(recent.map((t) => [t.chatId, t._count._all]));
    const channels = rows.slice(0, MODEL_ITEMS_MAX).map((r) => {
      const pts = trends.get(r.id) ?? [];
      return {
        id: r.id,
        title: clip(r.title, 80) || r.username || r.chatId,
        members_now: r.members,
        members_change_30d: changeOf(pts),
        daily_members: pts,
        posts_30d: recentOf.get(r.chatId) ?? 0,
        posts_total: totalOf.get(r.chatId) ?? 0,
      };
    });
    return res({ count: rows.length, channels, per_post_views: "not available: Telegram gives bots no views or reactions per post" }, "Member counts are sampled once a day. Telegram gives bots no per-post views.", [
      { kind: "table", title: "Telegram", columns: ["Channel", "Members", "30 days", "Posts (30 days)"], rows: channels.map((c) => [c.title, String(c.members_now ?? "-"), c.members_change_30d === null ? "-" : String(c.members_change_30d), String(c.posts_30d)]), href: PAGE },
    ]);
  },
});

// --- list_telegram_posts ----------------------------------------------------------------------------------------------------------------------

const list_telegram_posts = defineRead({
  name: "list_telegram_posts",
  description:
    "Lists what the shop's bot posted to its Telegram channels and groups, newest first: the post id that editing, deleting and pinning take, the channel, the kind (text, photo, video, album, document, poll), the first words, the time and whether it is pinned. Deleted posts are left out. " +
    "channel: only one channel (its id from the list of channels). limit: 1 to 25, default 10. Read only.",
  schema: z.object({ channel: z.string().trim().min(1).max(60).optional(), limit: z.number().int().min(1).max(MODEL_ITEMS_MAX).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx, args): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const { db } = await import("@/lib/db");
    const chats = await db.telegramChat.findMany({ where: { storeId: gate.store.id }, select: { id: true, chatId: true, title: true, username: true } });
    let chatId: string | undefined;
    if (args.channel) {
      const c = chats.find((x) => x.id === args.channel);
      if (!c) return res({ found: false }, "This workspace has no Telegram channel with that id. Use an id exactly as the list of channels returned it.");
      chatId = c.chatId;
    }
    const rows = await db.telegramPost.findMany({
      where: { storeId: gate.store.id, deletedAt: null, ...(chatId ? { chatId } : {}) },
      orderBy: { publishedAt: "desc" },
      take: (args.limit ?? 10) + 1,
      select: { id: true, chatId: true, messageId: true, kind: true, preview: true, pinned: true, publishedAt: true },
    });
    const older = rows.length > (args.limit ?? 10);
    const nameOf = new Map(chats.map((c) => [c.chatId, clip(c.title, 80) || c.username || c.chatId]));
    const posts = rows.slice(0, args.limit ?? 10).map((r) => ({ id: r.id, channel: nameOf.get(r.chatId) ?? r.chatId, kind: r.kind, preview: clip(r.preview, 120), pinned: r.pinned, at: r.publishedAt.toISOString() }));
    return res({ count: posts.length, ...(older ? { older_posts_exist: true } : {}), posts }, posts.length ? `Newest first; id is what editing, deleting and pinning take.${older ? ` Only the newest ${posts.length} are listed and older ones exist; limit goes up to ${MODEL_ITEMS_MAX}.` : ""}` : "The shop has not posted to a Telegram channel yet.", [
      { kind: "list", title: "Telegram", items: posts.map((p) => ({ title: p.preview || p.kind, sub: `${p.channel} · ${p.at.slice(0, 10)}`, ...(p.pinned ? { badge: "pinned" } : {}) })), href: PAGE },
    ]);
  },
});

// --- get_telegram_profile -----------------------------------------------------------------------------------------------------------------------

const get_telegram_profile = defineRead({
  name: "get_telegram_profile",
  description:
    "Reads the public profile of the shop's Telegram bot as people see it: name, short about text, description, the list of commands and the chat menu button, for the default language and for Arabic and English where set. A field Telegram did not return says why. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  timeoutMs: 20_000,
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const { readProfile } = await import("@/lib/telegram/profile");
    const live = await withinDeadline(ctx.deadline, () => readProfile(gate.store.id), { minMs: 4_000 });
    if (!live.ok) return res({ available: false, reason: live.reason }, "Telegram did not answer in time. Try again in a moment.");
    const r = live.value;
    if (!r.ok) return res({ available: false, reason: r.code }, "The bot's profile could not be read.");
    const langs = ["", "ar", "en"] as const;
    const pick = <T,>(per: Record<"" | "ar" | "en", { ok: true; value: T } | { ok: false; code: string; message: string }>, cut: (v: T) => unknown) =>
      Object.fromEntries(langs.map((l) => [l || "default", per[l].ok ? cut(per[l].value) : { error: per[l].code }]));
    // Whole, with their line breaks: a change writes the complete text back.
    const text = (v: string | null | undefined) => whole(v);
    const p = r.profile;
    const data = {
      name: pick(p.name, (v) => text(String(v ?? ""))),
      about: pick(p.short, (v) => text(String(v ?? ""))),
      description: pick(p.description, (v) => text(String(v ?? ""))),
      commands: pick(p.commands, (v) => (v as { command: string; description: string }[]).slice(0, 20).map((c) => ({ command: c.command, description: whole(c.description) }))),
      menu_button: p.menu.ok ? p.menu.value : { error: p.menu.code },
      bot: atName(gate.store.tgBotUsername),
    };
    return res(data, "The default language is what most people see; a language entry is shown to people whose Telegram uses it.", [{ kind: "stats", items: [], cta: { label: T.openPage[ctx.lang], href: PAGE } }]);
  },
});

// --- get_telegram_links ---------------------------------------------------------------------------------------------------------------------

const get_telegram_links = defineRead({
  name: "get_telegram_links",
  description:
    "Gives the links that open the shop's Telegram bot: the bot link, one link per active product that opens the bot with that product, and how many people pressed Start through each link in the last 30 days. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const username = gate.store.tgBotUsername?.replace(/^@/, "") ?? "";
    if (!username) return res({ available: false, reason: "no_username" }, "The bot's @username is not known yet; the health check on the Telegram page fills it in.");
    const { botLink, productPayload } = await import("@/lib/telegram/links");
    const { db } = await import("@/lib/db");
    const since = new Date(Date.now() - SINCE_DAYS * DAY);
    const [products, counts] = await Promise.all([
      db.product.findMany({ where: { storeId: gate.store.id, active: true }, orderBy: { createdAt: "desc" }, take: MODEL_ITEMS_MAX, select: { id: true, name: true } }),
      db.telegramStart.groupBy({ by: ["payload"], where: { storeId: gate.store.id, createdAt: { gte: since } }, _count: { _all: true } }),
    ]);
    const byPayload = new Map(counts.map((c) => [c.payload, c._count._all]));
    const rows: { product: string; link: string; starts_30d: number }[] = [];
    for (const p of products) {
      const payload = productPayload(p.id);
      if (payload) rows.push({ product: clip(p.name, 80), link: botLink(username, payload), starts_30d: byPayload.get(payload) ?? 0 });
    }
    const link = botLink(username);
    const starts = counts.reduce((a, c) => a + c._count._all, 0);
    return res({ bot_link: link, starts_30d: starts, product_links: rows }, "Give links exactly as returned. A product link opens the bot already asking about that product.", [
      { kind: "list", title: "Telegram", items: [{ title: link, sub: `${starts}` }, ...rows.map((r) => ({ title: r.product, sub: r.link }))], href: PAGE },
    ]);
  },
});

// --- list_telegram_scheduled ----------------------------------------------------------------------------------------------------------------

const list_telegram_scheduled = defineRead({
  name: "list_telegram_scheduled",
  description:
    "Lists the posts that wait for their time and include a Telegram channel: the schedule id, the time, the first words of the caption, the channels and the platforms in the same post. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    const gate = await botStoreOf(ctx);
    if ("answer" in gate) return gate.answer;
    const { db } = await import("@/lib/db");
    const [rows, chats] = await Promise.all([
      db.scheduledPost.findMany({ where: { tenantId: ctx.tenantId, status: { in: ["PENDING", "RUNNING"] } }, orderBy: { runAt: "asc" }, take: 100, select: { id: true, runAt: true, status: true, input: true } }),
      db.telegramChat.findMany({ where: { storeId: gate.store.id }, select: { id: true, title: true, username: true } }),
    ]);
    const nameOf = new Map(chats.map((c) => [c.id, clip(c.title, 80) || c.username || c.id]));
    type Input = { caption?: string; targets?: string[]; accounts?: { TG?: string[] } };
    const posts = rows
      .map((r) => ({ r, input: (r.input ?? {}) as Input }))
      .filter(({ input }) => (input.targets ?? []).includes("TG"))
      .slice(0, MODEL_ITEMS_MAX)
      .map(({ r, input }) => ({
        id: r.id,
        at: r.runAt.toISOString(),
        status: r.status,
        caption: clip(input.caption, 120),
        channels: (input.accounts?.TG ?? []).map((id) => nameOf.get(id) ?? id),
        platforms: input.targets ?? [],
      }));
    return res({ count: posts.length, scheduled: posts }, posts.length ? "Soonest first; id is what the schedule tools take." : "No post for a Telegram channel is waiting for its time.", [
      { kind: "list", title: "Telegram", items: posts.map((p) => ({ title: p.caption || p.id, sub: `${p.at.slice(0, 16).replace("T", " ")} UTC · ${p.channels.join(", ")}` })), href: PAGE },
    ]);
  },
});

/** The Telegram read tools. Not registered here: TP30 adds them to the registry, behind the flag. */
export const telegramReadTools: ChatTool[] = [
  telegram_status,
  get_telegram_guide,
  list_telegram_chats,
  get_telegram_chat,
  list_telegram_channels,
  get_telegram_channel_stats,
  list_telegram_posts,
  get_telegram_profile,
  get_telegram_links,
  list_telegram_scheduled,
];
