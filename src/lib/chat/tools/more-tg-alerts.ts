// Telegram owner alerts in the owner chat and on /mcp (PLAN-3). Offered only while TELEGRAM_OWNER_ALERTS=1 was set at start (more-tg-index.ts adds this
// list only then), and every tool checks the switch for the workspace again when it runs.
//
//   get_telegram_owner_alerts  is the owner's own Telegram linked to the bot, and which alerts are on (read; never the chat id)
//   set_telegram_owner_alerts  switch one alert kind on or off, or unlink the chat (write, low risk)
//   get_telegram_owner_link    a one-time link that links the owner's Telegram to the bot (read for the owner or an admin: it only makes a code)
//
// The link is safe to show: the code only links, works once and ends after 15 minutes. It is returned in this result only: the database keeps its hash.
// A bot token is never an argument or a result. Libraries load when a tool runs: listing the tools stays light and nothing happens at import time.
import { z } from "zod";
import type { Lang } from "@/lib/i18n/lang";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { OWNER_ALERT_KINDS } from "@/lib/telegram/owner-flag";
import { defineRead, defineWrite, ToolRefusal, type Card, type ChatTool, type ReadResult, type ToolCtx, type WriteResult } from "../types";

const words = (ckb: string, ar: string, en: string): Record<Lang, string> => ({ ckb, ar, en });
const T = {
  reading: words("ئاگادارییەکانی تێلێگرام دەخوێنمەوە…", "أقرأ تنبيهات تيليغرام…", "Reading the Telegram alerts…"),
  making: words("لینکی بەستنەوە دروست دەکەم…", "أجهّز رابط الربط…", "Making the link…"),
  working: words("ئاگادارییەکان دەگۆڕم…", "أغيّر التنبيهات…", "Changing the alerts…"),
  title: words("گۆڕینی ئاگادارییەکانی تێلێگرام", "تغيير تنبيهات تيليغرام", "Change the Telegram alerts"),
  titleUnlink: words("کوژاندنەوەی ئاگادارییەکانی تێلێگرام", "إيقاف تنبيهات تيليغرام", "Switch off the Telegram alerts"),
  note: words("تێبینی", "ملاحظة", "Note"),
  on: words("داگیرساو", "مفعّل", "On"),
  off: words("کوژاوە", "متوقف", "Off"),
  kinds: {
    needs_you: words("نامەیەک چاوەڕێی خاوەنەکەیە", "رسالة بانتظار صاحب المتجر", "A message waits for the owner"),
    order: words("داواکارییەکی نوێ", "طلب جديد", "A new order"),
    fault: words("هەژمارێکی بەستراو وەستا", "حساب مرتبط توقف", "A connected account stopped"),
    plan: words("پلان نزیکە لە کۆتایی یان تەواو بوو", "الخطة قاربت على الانتهاء أو انتهت", "A plan is about to end or ended"),
  },
  unlinkNote: words(
    "ئەم چاتەی تێلێگرام چیتر ئاگاداری وەرناگرێت. دەتوانیت لە هەر کاتێکدا دووبارە بیبەستیتەوە.",
    "لن تستلم محادثة تيليغرام هذه تنبيهات بعد الآن. يمكنك ربطها من جديد في أي وقت.",
    "That Telegram chat gets no more alerts. You can link it again at any time.",
  ),
} as const;

const PAGE = "/app/telegram#owner-alerts";
const OFF = "Telegram owner alerts are not available for this workspace.";
const NO_BOT = "No Telegram bot is connected. The person connects it on the Telegram page (/app/telegram); the token is never typed in the chat.";

const card = (title: string, lines: [string, string][]): Card => ({ title, lines: lines.map(([label, value]) => ({ label, value })) });
const refuse = (message: string): never => {
  throw new ToolRefusal(message);
};
const on = (ctx: ToolCtx): boolean => telegramEnabledFor(ctx.tenantId) && process.env.TELEGRAM_OWNER_ALERTS === "1";
const atName = (u: string | null | undefined): string | null => (u ? `@${u.replace(/^@/, "")}` : null);

type Bot = { id: string; tgBotUsername: string | null };
async function botStore(ctx: ToolCtx): Promise<Bot | null> {
  const { db } = await import("@/lib/db");
  const s = await db.store.findFirst({ where: { tenantId: ctx.tenantId, tgBotId: { not: null } }, orderBy: { createdAt: "asc" }, select: { id: true, tgBotUsername: true } });
  return s ?? null;
}
async function audit(ctx: ToolCtx, action: string, reasoning: string, metadata: Record<string, string | boolean | number> = {}): Promise<void> {
  const { db } = await import("@/lib/db");
  await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action, reasoning, metadata } }).catch(() => undefined);
}

// --- get_telegram_owner_alerts ----------------------------------------------------------------------------------------------------------------

const get_telegram_owner_alerts = defineRead({
  name: "get_telegram_owner_alerts",
  description:
    "Reads whether the shop owner's own Telegram is linked to the shop's bot for alerts, since when, and which alerts are on: a message waiting for the owner, a new order, a connected account that stopped working, a plan that ends or ended. " +
    "The owner's chat id is never shown. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    if (!on(ctx)) return { data: { available: false, reason: "owner_alerts_off" }, note: OFF };
    const store = await botStore(ctx);
    if (!store) return { data: { available: false, connected: false, reason: "no_bot", page: "/app/telegram" }, note: NO_BOT };
    const { ownerAlertState } = await import("@/lib/telegram/owner-link");
    const s = await ownerAlertState(store.id);
    if (!s) return { data: { available: false, reason: "unreadable" }, note: "The alerts could not be read right now. Try again in a moment." };
    const next = s.linked
      ? "The owner's Telegram is linked. Alerts can be switched on or off one by one, or the chat can be unlinked."
      : `Not linked yet. The owner links their own Telegram on the Telegram page (${PAGE}), or asks for a one-time link and opens it in Telegram.`;
    return {
      data: {
        available: true,
        connected: true,
        bot: atName(s.botUsername),
        linked: s.linked,
        ...(s.linkedAt ? { linked_since: s.linkedAt.toISOString().slice(0, 10) } : {}),
        switches: s.kinds,
        next_step: next,
        page: PAGE,
      },
      note: next,
    };
  },
});

// --- set_telegram_owner_alerts ----------------------------------------------------------------------------------------------------------------

const SetSchema = z
  .object({
    needs_you: z.boolean().optional(),
    order: z.boolean().optional(),
    fault: z.boolean().optional(),
    plan: z.boolean().optional(),
    unlink: z.literal(true).optional(),
  })
  .strict();

function changeOf(args: z.output<typeof SetSchema>): { patch: Partial<Record<(typeof OWNER_ALERT_KINDS)[number], boolean>>; unlink: boolean } {
  const patch: Partial<Record<(typeof OWNER_ALERT_KINDS)[number], boolean>> = {};
  for (const k of OWNER_ALERT_KINDS) if (typeof args[k] === "boolean") patch[k] = args[k];
  const unlink = args.unlink === true;
  if (!unlink && Object.keys(patch).length === 0) refuse("Name at least one alert to switch (needs_you, order, fault, plan) or set unlink to true.");
  if (unlink && Object.keys(patch).length > 0) refuse("Unlinking cannot be combined with switching single alerts. Do one, then the other.");
  return { patch, unlink };
}

const set_telegram_owner_alerts = defineWrite({
  name: "set_telegram_owner_alerts",
  description:
    "Switches single Telegram alerts of the shop owner on or off (needs_you: a message waits for the owner; order: a new order; fault: a connected account stopped working; plan: a plan ends or ended), or unlinks the owner's Telegram chat (unlink true) so no alert is sent. " +
    "Name at least one key. Linking itself happens in Telegram, with the one-time link.",
  schema: SetSchema,
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (lang) => T.working[lang],
  async card(ctx, args) {
    if (!on(ctx)) refuse(OFF);
    const { patch, unlink } = changeOf(args);
    if (!(await botStore(ctx))) refuse(NO_BOT);
    if (unlink) return card(T.titleUnlink[ctx.lang], [[T.note[ctx.lang], T.unlinkNote[ctx.lang]]]);
    return card(
      T.title[ctx.lang],
      OWNER_ALERT_KINDS.filter((k) => typeof patch[k] === "boolean").map((k): [string, string] => [T.kinds[k][ctx.lang], patch[k] ? T.on[ctx.lang] : T.off[ctx.lang]]),
    );
  },
  async execute(ctx, args): Promise<WriteResult> {
    if (!on(ctx)) return { ok: false, text: OFF };
    let change;
    try {
      change = changeOf(args);
    } catch (e) {
      if (e instanceof ToolRefusal) return { ok: false, text: e.message };
      throw e;
    }
    const store = await botStore(ctx);
    if (!store) return { ok: false, text: NO_BOT };
    const lib = await import("@/lib/telegram/owner-link");
    if (change.unlink) {
      await lib.unlinkOwner(store.id);
      await audit(ctx, "chat.telegram_owner_unlink", "Unlinked the owner's Telegram chat from the alerts.");
      return { ok: true, text: "The owner's Telegram is unlinked. No alerts are sent.", data: { platform: "telegram", linked: false } };
    }
    const kinds = await lib.setOwnerKinds(store.id, change.patch);
    if (!kinds) return { ok: false, text: "The switches could not be saved. Try again in a moment." };
    await audit(ctx, "chat.telegram_owner_alerts", "Changed the Telegram owner alert switches.", change.patch as Record<string, boolean>);
    return { ok: true, text: "Saved.", data: { platform: "telegram", switches: kinds } };
  },
});

// --- get_telegram_owner_link ------------------------------------------------------------------------------------------------------------------

const get_telegram_owner_link = defineRead({
  name: "get_telegram_owner_link",
  description:
    "Makes a one-time link that links the shop owner's own Telegram to the shop's bot for alerts: the owner opens it in Telegram and presses Start. " +
    "The link works once and for 15 minutes, a new call replaces the old link, and it is shown only in this answer. The owner opens it themselves; it is not shared with anyone else.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "configure",
  risk: "read",
  label: (lang) => T.making[lang],
  async run(ctx): Promise<ReadResult> {
    if (!on(ctx)) return { data: { available: false, reason: "owner_alerts_off" }, note: OFF };
    const store = await botStore(ctx);
    if (!store) return { data: { available: false, connected: false, reason: "no_bot", page: "/app/telegram" }, note: NO_BOT };
    const { createOwnerLink, LINK_MINUTES } = await import("@/lib/telegram/owner-link");
    const r = await createOwnerLink(store.id, ctx.tenantId);
    if (!r.ok) {
      const note = r.reason === "no_bot" ? NO_BOT : r.reason === "off" ? OFF : "The link could not be made right now. Try again in a moment.";
      return { data: { available: false, reason: r.reason }, note };
    }
    // The audit line never holds the link or the code.
    await audit(ctx, "chat.telegram_owner_link", "Made a one-time link for the owner's Telegram alerts.");
    return {
      data: { available: true, link: r.link, expires_in_minutes: LINK_MINUTES, single_use: true, page: PAGE },
      note: "Give the link to the owner. The owner opens it themselves in Telegram and presses Start; it works once and for 15 minutes. Do not repeat it in later messages.",
    };
  },
});

export const TELEGRAM_ALERT_TOOL_NAMES = ["get_telegram_owner_alerts", "set_telegram_owner_alerts", "get_telegram_owner_link"] as const;

export const telegramAlertTools: ChatTool[] = [get_telegram_owner_alerts, set_telegram_owner_alerts, get_telegram_owner_link];
