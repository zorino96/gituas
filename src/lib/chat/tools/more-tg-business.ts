// Telegram Business mode in the owner chat (TP38). Offered only to a workspace that has Telegram on AND TELEGRAM_BUSINESS=1 (more-tg-index.ts adds
// this list only then), and each tool checks both switches again when it runs.
//
//   telegram_business_status   is the bot connected to the owner's own Telegram account, what it may do, is it answering (read)
//   post_telegram_story        posts a picture or video story from the owner's account; needs the stories right on the connection (write, public)
//
// No tool takes a bot token. The libraries load when a tool runs, so listing the tools stays light and nothing happens at import time.
import { z } from "zod";
import type { Lang } from "@/lib/i18n/lang";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { defineRead, defineWrite, ToolRefusal, type Card, type ChatTool, type ReadResult, type ToolCtx, type ViewBlock, type WriteResult } from "../types";

const words = (ckb: string, ar: string, en: string): Record<Lang, string> => ({ ckb, ar, en });
const T = {
  reading: words("پەیوەندی Business دەخوێنمەوە…", "أقرأ ربط Business…", "Reading Business mode…"),
  working: words("ستۆری ئامادە دەکەم…", "أجهّز القصة…", "Preparing the story…"),
  off: words("دۆخی Business بۆ ئەم شوێنکارییە بەردەست نییە.", "وضع Business غير متاح لمساحة العمل هذه.", "Business mode is not available for this workspace."),
  openPage: words("کردنەوەی لاپەڕەی تێلیگرام", "فتح صفحة تيليغرام", "Open the Telegram page"),
  storyTitle: words("بڵاوکردنەوەی ستۆری لە هەژماری تێلێگرامەکەتەوە", "نشر قصة من حسابك في تيليغرام", "Post a story from your Telegram account"),
  file: words("فایل", "الملف", "File"),
  text: words("دەق", "النص", "Text"),
  stays: words("ماوە", "المدة", "Stays up"),
  hours: words("کاتژمێر", "ساعة", "hours"),
  note: words("تێبینی", "ملاحظة", "Note"),
  storyNote: words("هەموو ئەوانەی دەتوانن ستۆرییەکانت ببینن، دەیبینن. لە هەژماری خۆتەوە بڵاو دەبێتەوە.", "يراها كل من يرى قصصك. تُنشر من حسابك أنت.", "Everyone who can see your stories sees it. It is posted from your own account."),
} as const;

const PAGE = "/app/telegram";
const OFF = "Telegram Business is not available for this workspace.";
const NO_BOT = `No Telegram bot is connected. The person connects it on the Telegram page (${PAGE}); the token is never typed in the chat.`;
const NO_RIGHT =
  "The Business connection does not allow the bot to post stories. The owner opens Telegram, Settings, Telegram Business, Chatbots, and gives the bot the right to manage stories.";

const refuse = (message: string): never => {
  throw new ToolRefusal(message);
};
const fail = (text: string): WriteResult => ({ ok: false, text });
const card = (title: string, lines: [string, string][]): Card => ({ title, lines: lines.map(([label, value]) => ({ label, value })) });
// Read at call time; the same switch as businessEnabled() in business-send.ts, kept inline so listing the tools loads no database module.
const on = (ctx: ToolCtx): boolean => process.env.TELEGRAM_BUSINESS === "1" && telegramEnabledFor(ctx.tenantId);

// --- telegram_business_status ---------------------------------------------------------------------------------------------------------------

const telegram_business_status = defineRead({
  name: "telegram_business_status",
  description:
    "Reads whether the shop's Telegram bot is connected to the owner's own Telegram account (Telegram Business, Chatbots): whether it is answering the owner's chats with buyers, the rights it was given (reply, read, delete, stories) and whether it may post stories. " +
    "Business mode can need Telegram Premium on the owner's account. The owner switches the chatbot on and off in Telegram. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    if (!on(ctx)) return { data: { available: false, reason: "business_off" }, note: OFF, view: [{ kind: "note", text: T.off[ctx.lang], tone: "info" }] satisfies ViewBlock[] };
    const { businessState } = await import("@/lib/telegram/business-state");
    const s = await businessState(ctx.tenantId);
    if (!s.ok) {
      if (s.reason === "no_bot" || s.reason === "no_store") return { data: { available: false, connected: false, reason: "no_bot", page: PAGE }, note: NO_BOT };
      return { data: { available: false, reason: s.reason }, note: s.reason === "off" ? OFF : "The Business connection could not be read right now. Try again in a moment." };
    }
    const connected = s.connections.length > 0;
    const note = !connected
      ? "The bot is not connected to the owner's Telegram account yet. The steps: Telegram, Settings, Telegram Business, Chatbots, add the bot, choose the chats, give it the right to reply. The Telegram page shows them too."
      : s.answering
        ? "The bot answers the owner's business chats. When the owner types an answer in Telegram, the bot rests in that chat for 30 minutes."
        : !s.automationOn
          ? "The bot is connected but automatic answers are switched off for the shop."
          : "The bot is connected but does not answer: the chatbot is switched off in Telegram or the bot has no right to reply.";
    return {
      data: {
        available: true,
        connected,
        answering: s.answering,
        automatic_answers_on: s.automationOn,
        can_post_stories: s.canStories,
        bot: s.botUsername ? `@${s.botUsername.replace(/^@/, "")}` : null,
        connections: s.connections.map((c) => ({ id: c.id, enabled: c.enabled, can_reply: c.canReply, can_post_stories: c.canStories, rights: c.rights })),
        page: PAGE,
      },
      note,
      view: [{ kind: "stats", items: [], cta: { label: T.openPage[ctx.lang], href: PAGE } }],
    };
  },
});

// --- post_telegram_story --------------------------------------------------------------------------------------------------------------------

const PERIODS = { 6: 21600, 12: 43200, 24: 86400, 48: 172800 } as const;
const args = z
  .object({
    media: z.string().trim().min(1).max(20).describe("Id of ONE picture or video attached in this chat, for example \"a1\". A story is one file."),
    text: z.string().trim().max(2048).optional().describe("Optional text under the story (up to 2048 characters)."),
    hours: z.union([z.literal(6), z.literal(12), z.literal(24), z.literal(48)]).optional().describe("How long the story stays up: 6, 12, 24 or 48 hours. Default 24."),
  })
  .strict();

async function prepare(ctx: ToolCtx, a: z.output<typeof args>) {
  if (!on(ctx)) refuse(OFF);
  const { businessState } = await import("@/lib/telegram/business-state");
  const s = await businessState(ctx.tenantId);
  if (!s.ok) refuse(s.reason === "no_bot" || s.reason === "no_store" ? NO_BOT : s.reason === "off" ? OFF : "The Business connection could not be read right now. Try again in a moment.");
  if (s.ok && !s.canStories) refuse(NO_RIGHT);
  const att = ctx.attachments.find((x) => x.id === a.media);
  if (!att || att.kind === "document") refuse(`"${a.media}" is not a picture or video attached in this chat. Ask the owner to attach the file (the ids are in the attachment list).`);
  return att!;
}

const post_telegram_story = defineWrite({
  name: "post_telegram_story",
  description:
    "Posts a story from the owner's own Telegram account through the bot's Business connection: one picture or video attached in this chat (media), an optional text (up to 2048 characters) and how long it stays (hours: 6, 12, 24 or 48; default 24). " +
    "Works only when the connection gave the bot the right to manage stories (telegram_business_status says). A story is public to everyone who can see the owner's stories. Telegram wants a vertical picture, 1080 by 1920.",
  schema: args,
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  countsAsPost: true,
  textFields: ["text"],
  label: (lang) => T.working[lang],
  async card(ctx, a) {
    const att = await prepare(ctx, a);
    const lines: [string, string][] = [[T.file[ctx.lang], att.name || att.id]];
    if (a.text) lines.push([T.text[ctx.lang], a.text.length > 300 ? `${a.text.slice(0, 300)}…` : a.text]);
    lines.push([T.stays[ctx.lang], `${a.hours ?? 24} ${T.hours[ctx.lang]}`], [T.note[ctx.lang], T.storyNote[ctx.lang]]);
    return card(T.storyTitle[ctx.lang], lines);
  },
  async execute(ctx, a) {
    let att;
    try {
      att = await prepare(ctx, a);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const { postBusinessStory } = await import("@/lib/telegram/business-state");
    const r = await postBusinessStory(ctx.tenantId, { url: att.url, kind: att.kind === "video" ? "video" : "photo", period: PERIODS[a.hours ?? 24], caption: a.text });
    if (!r.ok) return fail(r.code === "no_right" ? NO_RIGHT : `The story was not posted. ${r.message}`);
    // Only the fact is logged, never the text.
    const { db } = await import("@/lib/db");
    await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action: "app.telegram_story", reasoning: "Posted a Telegram story from the owner's account.", metadata: { kind: att.kind, hours: a.hours ?? 24 } } }).catch(() => undefined);
    return { ok: true, text: `The story is posted for ${a.hours ?? 24} hours.` };
  },
});

export const telegramBusinessTools: ChatTool[] = [telegram_business_status, post_telegram_story] as ChatTool[];
