// Telegram in the owner chat, messaging (TP27): what the owner does with a buyer's private chat with the shop's bot, as chat tools.
//
//   send_telegram_message     a text (and up to 13 buttons) to a buyer who wrote first; the bot then rests 30 minutes unless keep_bot is true
//   send_telegram_media       a picture, a video or a file already stored for the workspace (a chat attachment or a media-library id)
//   send_telegram_location    the shop's saved pin, or a pin the owner gives, as a map location
//   send_telegram_voice       a spoken message read by the AI voice (chat only: never on /mcp)
//   react_telegram_message    the bot's emoji reaction to one of the buyer's messages (or takes it away)
//   set_telegram_chat_bot     the automatic replies in ONE chat: on, resting for 30 minutes, or off
//   block_telegram_user       a local block (the shop's own list; Telegram has no block for a bot); destructive, a confirm_token over /mcp
//   send_telegram_typing      "typing..." for five seconds
//   set_telegram_order_notices  the shop's switch for order status notices on Telegram
//
// The work is done by the code the Telegram inbox uses (src/lib/telegram/owner-send.ts, order-notice.ts and the same rows and pauses as
// inbox-actions.ts), so the chat and the screen cannot differ. Every message card carries a "To" line with the buyer's name: guard.ts reads it
// (recipients.ts) so a message to a buyer the owner did not name still waits for Confirm in a turn that read customer text. Every tool checks the
// Telegram switch for the workspace first and refuses in plain words when it is off. A bot token is never an argument or a result. Libraries load
// when a tool runs: listing the tools stays light and nothing happens at import time.
import { z } from "zod";
import type { Lang } from "@/lib/i18n/lang";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { TG_CAPTION_MAX, TG_TEXT_MAX } from "@/lib/telegram/rules";
import { confirmTokenArg, requireConfirm } from "./confirm-token";
import { defineWrite, ToolRefusal, type Card, type ChatTool, type ToolCtx, type WriteResult } from "../types";

/** The longest text the AI voice reads in one note (the same limit as send_voice_note on WhatsApp). */
const VOICE_MAX = 600;
/** Buttons under a message: the same number as MAX_QUICK_REPLIES, the title as MAX_QUICK_REPLY_TITLE (a test pins both). */
const BUTTONS_MAX = 13;
const BUTTON_TITLE_MAX = 20;
const CHAT_ID = /^-?\d{1,20}$/;

const words = (ckb: string, ar: string, en: string): Record<Lang, string> => ({ ckb, ar, en });
const chars = (s: string): number => Array.from(s).length;
const clip = (text: string | null | undefined, max: number): string => {
  const list = Array.from((text ?? "").replace(/\s+/g, " ").trim());
  return list.length > max ? `${list.slice(0, max).join("")}…` : list.join("");
};
const refuse = (message: string): never => {
  throw new ToolRefusal(message);
};
const card = (title: string, lines: [string, string][]): Card => ({ title, lines: lines.map(([label, value]) => ({ label, value })) });
const ok = (text: string, data?: Record<string, unknown>): WriteResult => ({ ok: true, text, ...(data ? { data } : {}) });
const fail = (text: string): WriteResult => ({ ok: false, text });
/** Telegram counts characters, not UTF-16 units: an emoji is one. */
const upTo = (max: number) => z.string().trim().refine((s) => chars(s) <= max, `At most ${max} characters.`);

const T = {
  working: words("نامە بۆ تێلێگرام ئامادە دەکەم…", "أجهّز الرسالة لتيليجرام…", "Preparing the Telegram message…"),
  // Same words as NEW.field.to: recipients.ts reads the card's recipient only from a line with that label (a test pins it).
  to: words("بۆ", "إلى", "To"),
  buyer: words("کڕیار", "زبون", "Buyer"),
  message: words("نامە", "الرسالة", "Message"),
  buttons: words("دوگمەکان", "الأزرار", "Buttons"),
  note: words("تێبینی", "ملاحظة", "Note"),
  file: words("فایل", "الملف", "File"),
  caption: words("وەسف", "الوصف", "Caption"),
  place: words("شوێن", "الموقع", "Location"),
  language: words("زمان", "اللغة", "Language"),
  emoji: words("ئیمۆجی", "الإيموجي", "Emoji"),
  state: words("دۆخ", "الحالة", "Status"),
  botPaused: words("دوای ناردن، وەڵامە خۆکارەکان 30 خولەک لەم چاتە دوور دەکەونەوە.", "بعد الإرسال تبتعد الردود التلقائية عن هذه المحادثة 30 دقيقة.", "After it is sent the automatic replies stay out of this chat for 30 minutes."),
  botStays: words("وەڵامە خۆکارەکان لەم چاتەدا دەمێننەوە.", "تبقى الردود التلقائية تعمل في هذه المحادثة.", "The automatic replies keep working in this chat."),
  messageTitle: words("ناردنی نامە بۆ کڕیاری تێلێگرام", "إرسال رسالة إلى زبون على تيليجرام", "Send a Telegram message"),
  mediaTitle: words("ناردنی وێنە یان فایل بۆ کڕیاری تێلێگرام", "إرسال صورة أو ملف إلى زبون على تيليجرام", "Send a picture or file on Telegram"),
  locationTitle: words("ناردنی شوێن بۆ کڕیاری تێلێگرام", "إرسال موقع إلى زبون على تيليجرام", "Send a location on Telegram"),
  voiceTitle: words("نامەی دەنگی بۆ کڕیاری تێلێگرام", "رسالة صوتية إلى زبون على تيليجرام", "Send a voice note on Telegram"),
  voiceNote: words("دەنگەکە لەلایەن AI ەوە دروست دەکرێت و وەک نامەی دەنگی دەنێردرێت.", "يُولَّد الصوت بالذكاء الاصطناعي ويُرسل كرسالة صوتية.", "The voice is made by AI and sent as a voice note."),
  reactTitle: words("ئیمۆجی بۆ نامەی کڕیار", "تفاعل على رسالة الزبون", "React to the buyer's message"),
  reactNote: words("ئیمۆجییەکە بۆتی خۆکار ڕانایگرێت.", "التفاعل لا يوقف الرد التلقائي.", "A reaction does not stop the automatic replies."),
  typingTitle: words("نیشاندانی «دەنووسێت…» بۆ کڕیار", "إظهار «يكتب…» للزبون", "Show \"typing...\" to the buyer"),
  botOnTitle: words("داگیرساندنەوەی بۆت لەم چاتەدا", "تشغيل البوت في هذه المحادثة", "Turn the bot on in this chat"),
  botRestTitle: words("پشووی بۆت لەم چاتەدا", "إراحة البوت في هذه المحادثة", "Rest the bot in this chat"),
  botOffTitle: words("بێدەنگکردنی بۆت لەم چاتەدا", "إيقاف البوت في هذه المحادثة", "Keep the bot out of this chat"),
  botOnNote: words("ئەگەر دوایین پرسیاری کڕیار بێ وەڵام مابێت، بۆتەکە ئێستا وەڵامی دەداتەوە.", "إذا بقي آخر سؤال للزبون دون رد فسيرد البوت عليه الآن.", "If the buyer's last question is still unanswered, the bot answers it now."),
  botRestNote: words("بۆتەکە 30 خولەک وەڵام ناداتەوە، پاشان بە خۆی دەگەڕێتەوە.", "لا يرد البوت 30 دقيقة ثم يعود من تلقاء نفسه.", "The bot stays quiet for 30 minutes, then comes back by itself."),
  botOffNote: words("بۆتەکە لەم چاتەدا وەڵام ناداتەوە تا خۆت دایدەگیرسێنیتەوە.", "لن يرد البوت في هذه المحادثة حتى تعيد تشغيله.", "The bot does not answer in this chat until you turn it on again."),
  blockTitle: words("بلۆککردنی کەسێک لە تێلێگرام", "حظر شخص على تيليجرام", "Block a person on Telegram"),
  unblockTitle: words("لابردنی بلۆکی کەسێک لە تێلێگرام", "إلغاء حظر شخص على تيليجرام", "Unblock a person on Telegram"),
  blockNote: words("ئەو کەسە دەتوانێت بنووسێت و نامەکانی لە گیتواس دەمێننەوە، بەڵام بۆت و تۆ وەڵامی نادەنەوە تا بلۆکەکە لابەرێت.", "يستطيع الكتابة وتبقى رسائله في Gituas، لكن البوت لا يرد عليه حتى يُلغى الحظر.", "They can still write and their messages are kept in Gituas, but the bot does not answer them until you unblock."),
  noticesTitleOn: words("داگیرساندنی ئاگادارکردنەوەی داواکاری لە تێلێگرام", "تشغيل إشعارات الطلبات على تيليجرام", "Turn on order notices on Telegram"),
  noticesTitleOff: words("کوژاندنەوەی ئاگادارکردنەوەی داواکاری لە تێلێگرام", "إيقاف إشعارات الطلبات على تيليجرام", "Turn off order notices on Telegram"),
  noticesNote: words("کڕیار لە تێلێگرام ئاگادار دەکرێتەوە کاتێک دۆخی داواکارییەکەی دەگۆڕێت.", "يُبلَّغ الزبون على تيليجرام عند تغيّر حالة طلبه.", "The buyer is told on Telegram when the status of their order changes."),
  shopPin: words("شوێنی پاشەکەوتکراوی دوکانەکەت", "موقع المتجر المحفوظ", "The shop's saved location"),
} as const;
const t = (key: Exclude<keyof typeof T, "working">, ctx: ToolCtx): string => T[key][ctx.lang];
const LABEL = T.working;

// --- the bot and the chat ---------------------------------------------------------------------------------------------------------------------

const OFF = "Telegram is not available for this workspace.";
const NO_BOT =
  "No Telegram bot is connected. The person connects it on the Telegram page (/app/telegram): create a bot in @BotFather, then paste its token on that page. Never ask for the token in the chat and do not accept one.";
const NO_TOKEN = "The bot's token cannot be read. The person pastes a new token on the Telegram page (/app/telegram); never in the chat.";

type Store = { id: string; tenantId: string; tgBotId: string | null };
type Buyer = { store: Store; chatId: string; name: string; contact: { name: string | null; handle: string | null; blockedBot: boolean; ownerBlocked: boolean } | null };

async function botStore(ctx: ToolCtx): Promise<Store> {
  if (!telegramEnabledFor(ctx.tenantId)) refuse(OFF);
  const { db } = await import("@/lib/db");
  const store = await db.store.findFirst({ where: { tenantId: ctx.tenantId, tgBotId: { not: null } }, select: { id: true, tenantId: true, tgBotId: true } });
  if (!store) refuse(NO_BOT);
  return store as Store;
}

/** Runs the same checks again at execute time (the card may be old) and turns a refusal into a result. Anything else is a real fault and is thrown. */
async function attempt<V>(fn: () => Promise<V>): Promise<{ v: V } | { failure: WriteResult }> {
  try {
    return { v: await fn() };
  } catch (e) {
    if (e instanceof ToolRefusal) return { failure: fail(e.message) };
    throw e;
  }
}

/**
 * A buyer of THIS shop's bot: the chat must be one a buyer started (a bot cannot start a chat), and for a send the person must not have blocked the
 * bot or been blocked by the shop. The name is what the card's "To" line shows.
 */
async function buyerOf(ctx: ToolCtx, chatId: string, forSend: boolean): Promise<Buyer> {
  const store = await botStore(ctx);
  const { db } = await import("@/lib/db");
  const [inbound, contact] = await Promise.all([
    db.conversationMessage.findFirst({ where: { storeId: store.id, platform: "TELEGRAM", authorId: chatId, direction: "INBOUND" }, orderBy: { createdAt: "desc" }, select: { authorName: true } }),
    db.telegramContact.findFirst({ where: { storeId: store.id, chatId }, select: { name: true, handle: true, blockedBot: true, ownerBlocked: true } }),
  ]);
  if (!inbound) refuse(`There is no Telegram chat with the id "${chatId}" that a buyer started. A bot cannot start a chat: use a chat_id exactly as list_telegram_chats returns it.`);
  const handle = contact?.handle ? `@${contact.handle.replace(/^@/, "")}` : "";
  const name = clip(contact?.name || inbound?.authorName || handle, 60) || t("buyer", ctx);
  if (forSend && contact?.blockedBot) refuse(`${name} blocked the bot in Telegram, so nothing can be delivered to this chat. They have to press Start in the bot again.`);
  if (forSend && contact?.ownerBlocked) refuse(`${name} is blocked by the shop in Gituas. Unblock them first (block_telegram_user with action unblock) if the owner wants to write to them.`);
  return { store, chatId, name, contact: contact ?? null };
}

const chatArg = z.string().trim().regex(CHAT_ID).describe("The Telegram chat id exactly as list_telegram_chats returned it. Never a phone number or a name.");
const toLine = (ctx: ToolCtx, b: Buyer): [string, string] => [t("to", ctx), b.name];

async function audit(ctx: ToolCtx, action: string, reasoning: string, metadata: Record<string, string | boolean | number> = {}): Promise<void> {
  const { db } = await import("@/lib/db");
  await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action, reasoning, metadata } }).catch(() => undefined);
}

/** After a send with keep_bot: the rest the send started is lifted, unless the bot was already resting or off in this chat (that stays as it was). */
async function pausedBefore(ctx: ToolCtx, chatId: string): Promise<boolean> {
  const [{ db }, { activePause }] = await Promise.all([import("@/lib/db"), import("@/lib/shop/pause")]);
  const row = await db.threadPause.findFirst({ where: { tenantId: ctx.tenantId, platform: "TELEGRAM", threadKey: chatId, ...activePause() }, select: { id: true } });
  return !!row;
}
async function liftRest(ctx: ToolCtx, chatId: string): Promise<void> {
  const { resumeThread } = await import("@/lib/shop/pause");
  await resumeThread(ctx.tenantId, "TELEGRAM", chatId);
}

/** The words for a library answer that did not go through (the person's own words never carry Telegram's raw text, and never the token). */
function reasonText(reason: string, maxMb?: number): string {
  switch (reason) {
    case "blocked":
      return "This person blocked the bot in Telegram, so nothing can be delivered. They have to press Start in the bot again.";
    case "unknown_chat":
      return "This chat was not started by a buyer. A bot cannot start a chat.";
    case "no_store":
      return NO_BOT;
    case "not_connected":
      return NO_TOKEN;
    case "no_media":
    case "both":
    case "bad_url":
    case "missing":
      return "That file was not found in this workspace's files. Use a file attached in this chat or an id from the media library.";
    case "type":
      return "Telegram does not take that kind of file here: pictures are JPEG, PNG or WebP, videos MP4 or MOV, voice notes MP3, OGG or M4A.";
    case "too_big":
      return `The file is too big for Telegram (at most ${maxMb ?? 10} MB for this kind).`;
    case "caption_too_long":
      return `A caption is at most ${TG_CAPTION_MAX} characters and a voice note has none.`;
    case "text_too_long":
      return `A Telegram message is at most ${TG_TEXT_MAX} characters.`;
    case "empty_text":
      return "Write the message text.";
    case "bad_buttons":
      return `Buttons: at most ${BUTTONS_MAX}, each title at most ${BUTTON_TITLE_MAX} characters.`;
    case "no_pin":
      return "The shop has no saved location. The owner sets it first, or gives latitude and longitude.";
    case "bad_pin":
      return "That latitude or longitude is not a real place.";
    default:
      return "Telegram did not take the message. Try again in a moment.";
  }
}

// --- send_telegram_message --------------------------------------------------------------------------------------------------------------------

const send_telegram_message = defineWrite({
  name: "send_telegram_message",
  description:
    "Sends ONE Telegram buyer a text message from the shop's bot, optionally with up to 13 buttons (quick_replies: the titles, 20 characters each; a tap comes back as the buyer's own words). text: up to 4096 characters. " +
    "chat_id from list_telegram_chats. Only to a buyer who wrote to the bot first. Afterwards the automatic replies rest 30 minutes in that chat unless keep_bot is true. It cannot be unsent.",
  schema: z
    .object({
      chat_id: chatArg,
      text: upTo(TG_TEXT_MAX).refine((s) => s.length > 0, "Write the message text."),
      quick_replies: z.array(z.string().trim().min(1).max(BUTTON_TITLE_MAX)).min(1).max(BUTTONS_MAX).optional().describe("Button titles shown under the message."),
      keep_bot: z.boolean().optional().describe("true: the automatic replies keep working in this chat."),
    })
    .strict(),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text", "quick_replies.*"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, true);
    const lines: [string, string][] = [toLine(ctx, b), [t("message", ctx), clip(args.text, 400)]];
    if (args.quick_replies?.length) lines.push([t("buttons", ctx), args.quick_replies.join(" | ")]);
    lines.push([t("note", ctx), t(args.keep_bot ? "botStays" : "botPaused", ctx)]);
    return card(t("messageTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const got = await attempt(() => buyerOf(ctx, args.chat_id, true));
    if ("failure" in got) return got.failure;
    const b = got.v;
    const already = args.keep_bot ? await pausedBefore(ctx, b.chatId) : true;
    const body = args.text.trim();
    if (args.quick_replies?.length) {
      const { sendOwnerButtons } = await import("@/lib/telegram/owner-send");
      const r = await sendOwnerButtons(b.store.id, b.chatId, body, { quickReplies: args.quick_replies.map((title) => ({ title })) });
      if (!r.ok) return fail(reasonText(r.reason));
    } else {
      const [{ tgTokenFor }, { sendTgOwnerText }, { db }, { pauseThread }] = await Promise.all([
        import("@/lib/telegram/account"),
        import("@/lib/telegram/send"),
        import("@/lib/db"),
        import("@/lib/shop/pause"),
      ]);
      const token = await tgTokenFor(b.store);
      if (!token) return fail(NO_TOKEN);
      const r = await sendTgOwnerText(token, b.chatId, body);
      if (!r.ok) {
        if (r.failure === "gone") {
          await db.telegramContact.updateMany({ where: { storeId: b.store.id, chatId: b.chatId }, data: { blockedBot: true } }).catch(() => undefined);
          return fail(reasonText("blocked"));
        }
        return fail(reasonText("failed"));
      }
      await db.conversationMessage.create({
        data: { storeId: b.store.id, platform: "TELEGRAM", channelType: "DM", direction: "OUTBOUND", status: "SENT", content: body, externalMessageId: `${b.chatId}:${r.id}`, externalThreadId: b.chatId, authorId: b.chatId },
      });
      await pauseThread(ctx.tenantId, "TELEGRAM", b.chatId);
      await audit(ctx, "chat.telegram_message", "The owner answered a Telegram buyer from the chat.", { chatId: b.chatId });
    }
    if (args.keep_bot && !already) await liftRest(ctx, b.chatId);
    return ok("Sent.", { platform: "telegram", kind: "text", bot_rests: !args.keep_bot });
  },
});

// --- send_telegram_media ----------------------------------------------------------------------------------------------------------------------

type MediaPick = { mediaId?: string; url?: string; name: string; kind: "image" | "video" | "document" };

/** A file attached in this chat ("a1") or a media-library id (add_chat_files, get_upload_link). The library checks type, size and the workspace again. */
async function mediaPick(ctx: ToolCtx, id: string, kind: "image" | "video" | "document"): Promise<MediaPick> {
  const a = ctx.attachments.find((x) => x.id === id);
  if (a) {
    if (a.kind !== kind) refuse(`"${id}" is a ${a.kind}, not a ${kind}. Pass kind "${a.kind}" for it.`);
    return { url: a.url, name: a.name || id, kind };
  }
  const { db } = await import("@/lib/db");
  const row = await db.mcpMedia.findFirst({ where: { id, tenantId: ctx.tenantId }, select: { id: true, kind: true, pathname: true } });
  if (!row) return refuse(`"${id}" is not a file of this workspace. Attach the file in this chat, or use a media id from list_media or add_chat_files.`);
  const known = String(row.kind ?? "").toLowerCase();
  if ((known === "image" || known === "video") && known !== kind) refuse(`"${id}" is a ${known}, not a ${kind}. Pass kind "${known}" for it.`);
  return { mediaId: row.id, name: row.pathname.split("/").pop() || id, kind };
}

const send_telegram_media = defineWrite({
  name: "send_telegram_media",
  description:
    "Sends ONE Telegram buyer a picture, a video or a file (kind image, video or document) with an optional caption of up to 1024 characters. media: a file attached in this chat (for example a1) or a media id from list_media or add_chat_files. " +
    "Pictures are JPEG, PNG or WebP up to 10 MB; videos MP4 or MOV and files up to 50 MB. chat_id from list_telegram_chats; only to a buyer who wrote first. Afterwards the automatic replies rest 30 minutes in that chat. It cannot be unsent.",
  schema: z
    .object({
      chat_id: chatArg,
      media: z.string().trim().min(1).max(40).describe("The id of an attached file (a1) or of a media-library file."),
      kind: z.enum(["image", "video", "document"]),
      caption: upTo(TG_CAPTION_MAX).optional(),
    })
    .strict(),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["caption"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, true);
    const m = await mediaPick(ctx, args.media, args.kind);
    const lines: [string, string][] = [toLine(ctx, b), [t("file", ctx), `${m.kind}: ${clip(m.name, 80)}`]];
    if (args.caption) lines.push([t("caption", ctx), clip(args.caption, 300)]);
    lines.push([t("note", ctx), t("botPaused", ctx)]);
    return card(t("mediaTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const got = await attempt(async () => ({ b: await buyerOf(ctx, args.chat_id, true), m: await mediaPick(ctx, args.media, args.kind) }));
    if ("failure" in got) return got.failure;
    const { b, m } = got.v;
    const { sendOwnerMedia } = await import("@/lib/telegram/owner-send");
    const r = await sendOwnerMedia(b.store.id, b.chatId, { kind: m.kind, ...(m.mediaId ? { mediaId: m.mediaId } : { url: m.url }), caption: args.caption ?? "" });
    if (!r.ok) return fail(reasonText(r.reason, r.maxMb));
    return ok("Sent.", { platform: "telegram", kind: m.kind });
  },
});

// --- send_telegram_location -------------------------------------------------------------------------------------------------------------------

const send_telegram_location = defineWrite({
  name: "send_telegram_location",
  description:
    "Sends ONE Telegram buyer a map location. With no latitude and longitude it is the shop's saved location (get_shop_location shows it); otherwise the pin the owner gives, with an optional title and address. " +
    "chat_id from list_telegram_chats; only to a buyer who wrote first. Afterwards the automatic replies rest 30 minutes in that chat. It cannot be unsent.",
  schema: z
    .object({
      chat_id: chatArg,
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      title: z.string().trim().max(100).optional(),
      address: z.string().trim().max(200).optional(),
    })
    .strict()
    .refine((a) => (a.latitude === undefined) === (a.longitude === undefined), "Give both latitude and longitude, or neither for the shop's saved location."),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["title", "address"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, true);
    let place: string;
    if (args.latitude !== undefined && args.longitude !== undefined) place = `${clip(args.title, 80) ? `${clip(args.title, 80)} ` : ""}(${args.latitude.toFixed(6)}, ${args.longitude.toFixed(6)})`;
    else {
      const { db } = await import("@/lib/db");
      const s = await db.store.findFirst({ where: { id: b.store.id }, select: { shopLat: true, shopLng: true, shopPlace: true } });
      if (!s || s.shopLat == null || s.shopLng == null) return refuse(reasonText("no_pin"));
      place = `${t("shopPin", ctx)}${s.shopPlace ? `: ${clip(s.shopPlace, 80)}` : ""}`;
    }
    return card(t("locationTitle", ctx), [toLine(ctx, b), [t("place", ctx), place], [t("note", ctx), t("botPaused", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await attempt(() => buyerOf(ctx, args.chat_id, true));
    if ("failure" in got) return got.failure;
    const b = got.v;
    const { sendOwnerLocation } = await import("@/lib/telegram/owner-send");
    const pin = args.latitude !== undefined && args.longitude !== undefined ? { lat: args.latitude, lng: args.longitude, ...(args.title ? { title: args.title } : {}), ...(args.address ? { address: args.address } : {}) } : undefined;
    const r = await sendOwnerLocation(b.store.id, b.chatId, pin);
    if (!r.ok) return fail(reasonText(r.reason));
    return ok("Sent.", { platform: "telegram", kind: "location" });
  },
});

// --- send_telegram_voice (chat only) ----------------------------------------------------------------------------------------------------------

const send_telegram_voice = defineWrite({
  name: "send_telegram_voice",
  description:
    "Sends ONE Telegram buyer a spoken message: the text is read aloud by an AI voice and sent as a Telegram voice note (the buyer sees a voice note; the voice is AI-made, so never pass it off as the owner's own voice). " +
    "text: up to 600 characters, written the way it should be spoken. language: ckb (Sorani Kurdish, the default) works today; ar and en only when that voice comes as MP3. chat_id from list_telegram_chats; only to a buyer who wrote first. It comes out of the month's AI allowance. Afterwards the automatic replies rest 30 minutes in that chat. It cannot be unsent.",
  schema: z
    .object({
      chat_id: chatArg,
      text: z.string().trim().min(1).max(VOICE_MAX).describe("The words to speak, in the buyer's language."),
      language: z.enum(["ckb", "ar", "en"]).optional().describe("The language of the text. Default ckb."),
      gender: z.enum(["male", "female"]).optional().describe("The voice. Default male."),
    })
    .strict(),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, true);
    return card(t("voiceTitle", ctx), [toLine(ctx, b), [t("message", ctx), clip(args.text, 400)], [t("language", ctx), args.language ?? "ckb"], [t("note", ctx), `${t("voiceNote", ctx)} ${t("botPaused", ctx)}`]]);
  },
  async execute(ctx, args) {
    const got = await attempt(() => buyerOf(ctx, args.chat_id, true));
    if ("failure" in got) return got.failure;
    const b = got.v;
    const [{ speak, SpeechUnavailable }, { chargeAllowance, refundAllowance }, { speechUsd }] = await Promise.all([import("@/lib/voice/tts"), import("@/lib/ai/render-spend"), import("@/lib/billing/economics")]);
    // The voice is paid per character: it comes out of the workspace's AI allowance (then its top-up balance) BEFORE it is made, on every plan, and
    // goes back when no voice came out (the same rule as send_voice_note on WhatsApp).
    const costUsd = speechUsd(chars(args.text));
    const charge = await chargeAllowance(ctx.tenantId, costUsd);
    if (!charge.ok) return fail("The part of the AI allowance that AI voice may use is used up, so no AI voice can be made now. Tell the person they can buy or renew an AI plan (a top-up pays for a voice only after the whole allowance is used), or send the text as a normal message instead; do not retry.");
    let speech;
    try {
      speech = await speak({ tenantId: ctx.tenantId, text: args.text, lang: args.language ?? "ckb", gender: args.gender ?? "male" });
    } catch (e) {
      await refundAllowance(ctx.tenantId, costUsd);
      if (e instanceof SpeechUnavailable) return fail("The AI voice is not available for this right now. Send the text as a normal message instead.");
      throw e;
    }
    // Telegram takes MP3, M4A and OGG/Opus; the voice of Arabic and English may come as WAV, which it does not take (no converter on the server).
    if (speech.mime !== "audio/mpeg") return fail("The voice for this language comes as a WAV file, which Telegram does not take. Voice notes work in Sorani Kurdish today; send the text as a normal message instead.");
    const [{ put }, { sendOwnerMedia }] = await Promise.all([import("@/lib/storage"), import("@/lib/telegram/owner-send")]);
    const file = await put(`merchant/${ctx.tenantId}/telegram-voice/voice.mp3`, new Uint8Array(speech.audio), { contentType: "audio/mpeg", addRandomSuffix: true });
    const r = await sendOwnerMedia(b.store.id, b.chatId, { kind: "voice", url: file.url });
    if (!r.ok) return fail(reasonText(r.reason, r.maxMb));
    return ok("Sent.", { platform: "telegram", kind: "voice" });
  },
});

// --- react_telegram_message -------------------------------------------------------------------------------------------------------------------

const react_telegram_message = defineWrite({
  name: "react_telegram_message",
  description:
    "Makes the shop's bot react with an emoji to one of a Telegram buyer's messages; leave emoji out to take the reaction away. message: the id of the buyer's message as get_telegram_chat returns it (default: their newest message). " +
    "Only Telegram's own reaction emojis work (for example 👍 ❤ 🔥 👏 🙏 👌 🎉). A reaction does not stop the automatic replies. chat_id from list_telegram_chats.",
  schema: z
    .object({
      chat_id: chatArg,
      emoji: z.string().trim().min(1).max(16).optional(),
      message: z.string().trim().min(1).max(60).optional().describe("The buyer's message id from get_telegram_chat."),
    })
    .strict(),
  kinds: ["shop"],
  permission: "engage",
  risk: "low",
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, false);
    if (args.emoji) {
      const { TG_REACTIONS } = await import("@/lib/telegram/api-more");
      const strip = (s: string) => s.replace(/\uFE0F/g, "");
      if (!TG_REACTIONS.some((r) => strip(r) === strip(args.emoji!))) refuse(`Telegram does not allow "${args.emoji}" as a reaction. Pick one of its own, for example 👍 ❤ 🔥 👏 🙏 👌 🎉.`);
    }
    await numberOf(b, args.message);
    return card(t("reactTitle", ctx), [toLine(ctx, b), [t("emoji", ctx), args.emoji ?? "—"], [t("note", ctx), t("reactNote", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await attempt(async () => {
      const b = await buyerOf(ctx, args.chat_id, false);
      return { b, n: await numberOf(b, args.message) };
    });
    if ("failure" in got) return got.failure;
    const { b, n } = got.v;
    const [{ tgTokenFor }, { setReaction }, { tgErrorText, tgFailure }] = await Promise.all([import("@/lib/telegram/account"), import("@/lib/telegram/api-more"), import("@/lib/telegram/api")]);
    const token = await tgTokenFor(b.store);
    if (!token) return fail(NO_TOKEN);
    const r = await setReaction(token, b.chatId, n, args.emoji ?? null);
    if (!r.ok) return fail(tgFailure(r) === "gone" ? reasonText("blocked") : `Telegram did not take the reaction: ${clip(tgErrorText(r, token), 200)}`);
    return ok(args.emoji ? "Reacted." : "The reaction was taken away.", { platform: "telegram" });
  },
});

/** The Telegram number of one of the buyer's messages: the row id given, or their newest message. */
async function numberOf(b: Buyer, rowId: string | undefined): Promise<string> {
  const { db } = await import("@/lib/db");
  const row = await db.conversationMessage.findFirst({
    where: { storeId: b.store.id, platform: "TELEGRAM", authorId: b.chatId, direction: "INBOUND", ...(rowId ? { id: rowId } : {}) },
    orderBy: { createdAt: "desc" },
    select: { externalMessageId: true },
  });
  const prefix = `${b.chatId}:`;
  const n = row?.externalMessageId?.startsWith(prefix) ? row.externalMessageId.slice(prefix.length) : "";
  if (!/^\d{1,15}$/.test(n)) return refuse("That message of the buyer was not found. Use a message id from get_telegram_chat (a line from the buyer).");
  return n;
}

// --- send_telegram_typing, set_telegram_chat_bot -----------------------------------------------------------------------------------------------

const send_telegram_typing = defineWrite({
  name: "send_telegram_typing",
  description:
    "Shows \"typing...\" to ONE Telegram buyer for about five seconds, while the owner is writing the answer. Nothing is sent and the automatic replies are not stopped. chat_id from list_telegram_chats.",
  schema: z.object({ chat_id: chatArg }).strict(),
  kinds: ["shop"],
  permission: "engage",
  risk: "low",
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, true);
    return card(t("typingTitle", ctx), [toLine(ctx, b)]);
  },
  async execute(ctx, args) {
    const got = await attempt(() => buyerOf(ctx, args.chat_id, true));
    if ("failure" in got) return got.failure;
    const b = got.v;
    const [{ tgTokenFor }, { sendChatAction }] = await Promise.all([import("@/lib/telegram/account"), import("@/lib/telegram/api")]);
    const token = await tgTokenFor(b.store);
    if (!token) return fail(NO_TOKEN);
    const r = await sendChatAction(token, b.chatId, "typing");
    return r.ok ? ok("The buyer sees \"typing...\" for a few seconds.", { platform: "telegram" }) : fail(reasonText("failed"));
  },
});

const set_telegram_chat_bot = defineWrite({
  name: "set_telegram_chat_bot",
  description:
    "Sets the automatic replies in ONE Telegram chat: mode on brings the bot back at once (and it answers the buyer's last question if that was left waiting), rest keeps it quiet for 30 minutes and then it returns by itself, off keeps it out until it is turned on again. " +
    "It does not change the shop's automatic replies as a whole: if those are off the bot stays silent here too. A person the shop blocked stays out until unblocked. chat_id from list_telegram_chats.",
  schema: z.object({ chat_id: chatArg, mode: z.enum(["on", "rest", "off"]) }).strict(),
  kinds: ["shop"],
  permission: "engage",
  risk: "standing",
  riskFor: (args) => ((args as { mode?: string }).mode === "on" ? "standing" : "low"),
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, false);
    if (args.mode === "on" && b.contact?.ownerBlocked) refuse(`${b.name} is blocked by the shop in Gituas. Unblock them first (block_telegram_user with action unblock).`);
    const title = args.mode === "on" ? "botOnTitle" : args.mode === "rest" ? "botRestTitle" : "botOffTitle";
    const note = args.mode === "on" ? "botOnNote" : args.mode === "rest" ? "botRestNote" : "botOffNote";
    return card(t(title, ctx), [toLine(ctx, b), [t("note", ctx), t(note, ctx)]]);
  },
  async execute(ctx, args) {
    const got = await attempt(async () => {
      const b = await buyerOf(ctx, args.chat_id, false);
      if (args.mode === "on" && b.contact?.ownerBlocked) refuse(`${b.name} is blocked by the shop in Gituas. Unblock them first (block_telegram_user with action unblock).`);
      return b;
    });
    if ("failure" in got) return got.failure;
    const b = got.v;
    const [{ db }, { pauseThread, resumeThread }] = await Promise.all([import("@/lib/db"), import("@/lib/shop/pause")]);
    if (args.mode === "on") {
      // The newest answer by hand: the buyer's message left because of the rest is taken up after it (the same step as the inbox switch).
      const pause = await db.threadPause.findUnique({ where: { tenantId_platform_threadKey: { tenantId: ctx.tenantId, platform: "TELEGRAM", threadKey: b.chatId } }, select: { createdAt: true } });
      await resumeThread(ctx.tenantId, "TELEGRAM", b.chatId);
      let answered = false;
      if (pause) {
        const { answerMissed } = await import("@/lib/shop/missed");
        answered = await answerMissed(b.store.id, b.chatId, pause.createdAt, new Date(), "TELEGRAM").catch(() => false);
      }
      const s = await db.store.findUnique({ where: { id: b.store.id }, select: { automationEnabled: true } });
      await audit(ctx, "chat.telegram_bot_on", "Turned the bot on in one Telegram chat from the chat.", { chatId: b.chatId });
      return ok(
        `The bot is on in this chat.${answered ? " The buyer's waiting message was taken up." : ""}${s && !s.automationEnabled ? " But the shop's automatic replies are switched off, so it stays silent until they are on." : ""}`,
        { platform: "telegram", bot: "on", shop_replies_on: s?.automationEnabled ?? false },
      );
    }
    if (args.mode === "rest") {
      // A pause with no end is never shortened by pauseThread, so a rest starts from a clean row.
      await resumeThread(ctx.tenantId, "TELEGRAM", b.chatId);
      await pauseThread(ctx.tenantId, "TELEGRAM", b.chatId);
      await audit(ctx, "chat.telegram_bot_rest", "Rested the bot in one Telegram chat from the chat.", { chatId: b.chatId });
      return ok("The bot stays quiet in this chat for 30 minutes, then comes back by itself.", { platform: "telegram", bot: "resting" });
    }
    await pauseThread(ctx.tenantId, "TELEGRAM", b.chatId, { forGood: true });
    await audit(ctx, "chat.telegram_bot_off", "Turned the bot off in one Telegram chat from the chat.", { chatId: b.chatId });
    return ok("The bot stays out of this chat until it is turned on again.", { platform: "telegram", bot: "off" });
  },
});

// --- block_telegram_user ----------------------------------------------------------------------------------------------------------------------

const block_telegram_user = defineWrite({
  name: "block_telegram_user",
  description:
    "Blocks (action block, the default) or unblocks (unblock) ONE Telegram person in the shop's own list. A blocked person can still write and their messages stay in Gituas, but the bot never answers and the shop's sends are refused until the block is lifted. " +
    "Telegram has no block for a bot, so this is local to Gituas. chat_id from list_telegram_chats. Use it only when the owner asks. Over /mcp it takes two steps: the first call (without confirm_token) blocks nothing and returns a confirm_token; show the user, and only after a clear yes call again with the same arguments plus that confirm_token.",
  schema: z.object({ chat_id: chatArg, action: z.enum(["block", "unblock"]).optional(), confirm_token: confirmTokenArg }).strict(),
  kinds: ["shop"],
  permission: "engage",
  risk: "destructive",
  riskFor: (args) => ((args as { action?: string }).action === "unblock" ? "standing" : "destructive"),
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const b = await buyerOf(ctx, args.chat_id, false);
    const unblock = args.action === "unblock";
    requireConfirm(ctx, "block_telegram_user", args, `this would ${unblock ? "unblock" : "block"} the Telegram person "${b.name}".`);
    return card(t(unblock ? "unblockTitle" : "blockTitle", ctx), [toLine(ctx, b), ...(unblock ? [] : ([[t("note", ctx), t("blockNote", ctx)]] as [string, string][]))]);
  },
  async execute(ctx, args) {
    const got = await attempt(() => buyerOf(ctx, args.chat_id, false));
    if ("failure" in got) return got.failure;
    const b = got.v;
    const unblock = args.action === "unblock";
    const [{ db }, { pauseThread, resumeThread }] = await Promise.all([import("@/lib/db"), import("@/lib/shop/pause")]);
    await db.telegramContact.upsert({
      where: { storeId_chatId: { storeId: b.store.id, chatId: b.chatId } },
      create: { storeId: b.store.id, chatId: b.chatId, ownerBlocked: !unblock },
      update: { ownerBlocked: !unblock },
    });
    if (unblock) await resumeThread(ctx.tenantId, "TELEGRAM", b.chatId);
    else await pauseThread(ctx.tenantId, "TELEGRAM", b.chatId, { forGood: true });
    await audit(ctx, unblock ? "chat.telegram_unblock" : "chat.telegram_block", unblock ? "Unblocked a Telegram person from the chat." : "Blocked a Telegram person from the chat.", { chatId: b.chatId });
    return ok(unblock ? "Unblocked. The bot answers this person again." : "Blocked. The bot and the shop stay out of this chat until it is unblocked.", { platform: "telegram", blocked: !unblock });
  },
});

// --- set_telegram_order_notices ---------------------------------------------------------------------------------------------------------------

const set_telegram_order_notices = defineWrite({
  name: "set_telegram_order_notices",
  description:
    "Turns the order status notices on Telegram on (on true) or off (on false) for the shop. When on, a buyer who ordered through the Telegram bot is told in plain words each time the status of their order changes, once per status. It is off until the owner turns it on.",
  schema: z.object({ on: z.boolean() }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    await botStore(ctx);
    return card(t(args.on ? "noticesTitleOn" : "noticesTitleOff", ctx), [[t("note", ctx), t("noticesNote", ctx)]]);
  },
  async execute(ctx, args) {
    if (!telegramEnabledFor(ctx.tenantId)) return fail(OFF);
    const { setTelegramOrderNotices } = await import("@/lib/telegram/order-notice");
    const r = await setTelegramOrderNotices(ctx.tenantId, args.on, { userId: ctx.userId });
    if (!r.ok) return fail(r.reason === "off" ? OFF : r.reason === "no_store" ? NO_BOT : "The switch could not be saved. Try again in a moment.");
    return ok(r.on ? "Order notices on Telegram are on." : "Order notices on Telegram are off.", { platform: "telegram", order_notices: r.on });
  },
});

/** The names of this file's tools: the chat offers them only for a workspace with the Telegram flag on (the registry wiring, TP30). send_telegram_voice is chat only. */
export const TELEGRAM_SEND_TOOL_NAMES = [
  "send_telegram_message",
  "send_telegram_media",
  "send_telegram_location",
  "send_telegram_voice",
  "react_telegram_message",
  "set_telegram_chat_bot",
  "block_telegram_user",
  "send_telegram_typing",
  "set_telegram_order_notices",
] as const;

export const telegramSendTools: ChatTool[] = [
  send_telegram_message,
  send_telegram_media,
  send_telegram_location,
  send_telegram_voice,
  react_telegram_message,
  set_telegram_chat_bot,
  block_telegram_user,
  send_telegram_typing,
  set_telegram_order_notices,
];
