// Telegram in the owner chat, profile and settings (TP29). Tools only: every change is a card the person confirms, and the work is done by the
// same libraries the Telegram page uses (src/lib/telegram/profile.ts, channels.ts, health.ts, account.ts), so the chat and the screen cannot differ.
//
//   set_telegram_profile            the bot's name, short text and description (default text, Arabic or English)
//   set_telegram_commands           the bot's command menu (up to 100 commands)
//   set_telegram_menu_button        shows the command list as the chat's menu button
//   set_telegram_photo              the bot's picture (a picture attached in the chat or from the media library)
//   set_telegram_welcome            the greeting a buyer gets on /start
//   fill_telegram_profile_from_shop name, texts, commands and greeting proposed from the shop's own name and place
//   add_telegram_channel            adds a channel (or group) the bot is an admin of
//   remove_telegram_channel         forgets a channel in Gituas (the bot stays in it)
//   set_telegram_channel_autopost   "also post my autopilot posts here" for one channel
//   repair_telegram_webhook         sets the bot's webhook again (a new secret, the current update list)
//   disconnect_telegram             removes the bot and forgets its chats (chat only: never on /mcp)
//
// There is NO connect tool and no tool takes a bot token: a token is a password, so the person pastes it on the Telegram page, never in the chat.
// Every tool checks the Telegram flag for the workspace first and refuses in plain words when it is off. Libraries are loaded when a tool runs, so
// listing the tools stays light and nothing happens at import time.
import { z } from "zod";
import type { Lang } from "@/lib/i18n/lang";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { CUT_TEXT, looksCut } from "../wrap";
import { MAX_TG_CHANNELS, TG_COMMANDS_MAX, TG_DESC_MAX, TG_NAME_MAX, TG_SHORT_MAX } from "@/lib/telegram/rules";
import { defineWrite, ToolRefusal, type Card, type ChatTool, type ToolCtx, type WriteResult } from "../types";

/** Same number as TG_WELCOME_MAX in src/lib/telegram/profile.ts (a test pins it); kept here so listing the tools does not load the database. */
const WELCOME_MAX = 1000;

/** Kept local: writes-common pulls in the session code, and the tool list must stay light. */
const words = (ckb: string, ar: string, en: string): Record<Lang, string> => ({ ckb, ar, en });
const chars = (s: string): number => Array.from(s).length;
const clip = (text: string, max: number): string => {
  const list = Array.from(text.replace(/\s+/g, " ").trim());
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
  working: words("تێلێگرام ئامادە دەکەم…", "أجهّز تيليجرام…", "Preparing Telegram…"),
  language: words("زمان", "اللغة", "Language"),
  langDefault: words("دەقی بنەڕەتی", "النص الافتراضي", "Default text"),
  langAr: words("عەرەبی", "العربية", "Arabic"),
  langEn: words("ئینگلیزی", "الإنجليزية", "English"),
  name: words("ناو", "الاسم", "Name"),
  short: words("دەقی کورت", "النص القصير", "Short text"),
  description: words("وەسف", "الوصف", "Description"),
  commands: words("فەرمانەکان", "الأوامر", "Commands"),
  greeting: words("بەخێرهاتن", "رسالة الترحيب", "Greeting"),
  picture: words("وێنە", "الصورة", "Picture"),
  bot: words("بۆت", "البوت", "Bot"),
  channel: words("کەناڵ", "القناة", "Channel"),
  members: words("ئەندام", "الأعضاء", "Members"),
  note: words("تێبینی", "ملاحظة", "Note"),
  none: words("هیچ", "لا شيء", "None"),
  clears: words("(دەسڕدرێتەوە)", "(سيُمسح)", "(cleared)"),
  profileTitle: words("گۆڕینی پڕۆفایلی بۆتی تێلێگرام", "تعديل ملف بوت تيليجرام", "Edit the Telegram bot profile"),
  profileNote: words("ئەمە لە پڕۆفایلی گشتیی بۆتەکەت لە تێلێگرامدا دەردەکەوێت.", "يظهر هذا في الملف العام لبوتك على تيليجرام.", "This shows on the bot's public Telegram profile."),
  defaultNote: words("دەقی بنەڕەتی بۆ هەموو کەسێک دەردەکەوێت کە زمانی تایبەتی نییە؛ کوردییەکە لێرە دادەنرێت.", "يظهر النص الافتراضي لكل من لا توجد له لغة مطابقة؛ ضع النص الكردي هنا.", "The default text is what everyone without a matching language sees; the Kurdish text belongs here."),
  commandsTitle: words("گۆڕینی لیستی فەرمانەکانی بۆت", "تعديل قائمة أوامر البوت", "Change the bot's command menu"),
  commandsNote: words("فەرمانەکان لە لیستی بۆتەکەدا دەردەکەون. لیستی بەتاڵ هەموو فەرمانەکان دەسڕێتەوە.", "تظهر الأوامر في قائمة البوت. القائمة الفارغة تمسح كل الأوامر.", "The commands show in the bot's menu. An empty list clears them all."),
  menuTitle: words("دوگمەی لیستی فەرمانەکان", "زر قائمة الأوامر", "Menu button with the commands"),
  menuNote: words("لیستی فەرمانەکان دەبێتە دوگمەی مینیوی چاتەکە.", "تصبح قائمة الأوامر زر القائمة في المحادثة.", "The command list becomes the chat's menu button."),
  photoTitle: words("گۆڕینی وێنەی بۆتی تێلێگرام", "تغيير صورة بوت تيليجرام", "Change the Telegram bot picture"),
  photoRemoveTitle: words("لابردنی وێنەی بۆتی تێلێگرام", "إزالة صورة بوت تيليجرام", "Remove the Telegram bot picture"),
  photoNote: words("وێنەکە دەکرێتە چوارگۆشە (1:1) پێش ناردن.", "تُقصّ الصورة إلى مربع (1:1) قبل الإرسال.", "The picture is cropped to a square (1:1) before it is sent."),
  welcomeTitle: words("گۆڕینی نامەی بەخێرهاتنی تێلێگرام", "تعديل رسالة الترحيب في تيليجرام", "Change the Telegram greeting"),
  welcomeNote: words("ئەم نامەیە دەنێردرێت کاتێک کڕیار /start دادەگرێت.", "تُرسل هذه الرسالة عندما يضغط الزبون على /start.", "A buyer gets this message when they press /start."),
  fillTitle: words("پڕکردنەوەی پڕۆفایلی تێلێگرام لە زانیاری دوکان", "ملء ملف تيليجرام من بيانات المتجر", "Fill the Telegram profile from the shop"),
  fillNote: words("ئەمە ناو، دەقەکان، فەرمانەکان و نامەی بەخێرهاتنی ئێستا دەگۆڕێت. هیچ AIیەک بەکارنایەت.", "يستبدل هذا الاسم والنصوص والأوامر ورسالة الترحيب الحالية. لا يُستخدم الذكاء الاصطناعي.", "This replaces the current name, texts, commands and greeting. No AI is used."),
  addTitle: words("زیادکردنی کەناڵی تێلێگرام", "إضافة قناة تيليجرام", "Add a Telegram channel"),
  addNote: words("بۆتەکە دەبێت ئادمینی کەناڵەکە بێت و مافی بڵاوکردنەوەی هەبێت.", "يجب أن يكون البوت مشرفاً في القناة وله حق النشر.", "The bot must be an admin of the channel with the right to post."),
  removeTitle: words("لابردنی کەناڵ لە گیتواس", "حذف قناة من غيتواس", "Remove a channel from Gituas"),
  removeNote: words("تەنها لە گیتواس دەسڕدرێتەوە؛ بۆتەکە لە کەناڵەکەدا دەمێنێتەوە.", "تُحذف من غيتواس فقط؛ يبقى البوت في القناة.", "Only Gituas forgets it; the bot stays in the channel."),
  autopostOnTitle: words("پۆستی ئۆتۆپایلۆت بۆ ئەم کەناڵە", "نشر الطيار الآلي في هذه القناة", "Autopilot posts to this channel"),
  autopostOffTitle: words("وەستاندنی پۆستی ئۆتۆپایلۆت بۆ ئەم کەناڵە", "إيقاف نشر الطيار الآلي في هذه القناة", "Stop autopilot posts to this channel"),
  autopostOnNote: words("پۆستەکانی ئۆتۆپایلۆت لێرەش بڵاو دەکرێنەوە.", "ستُنشر منشورات الطيار الآلي هنا أيضاً.", "Autopilot posts are also published here."),
  autopostOffNote: words("پۆستەکانی ئۆتۆپایلۆت چیتر بۆ ئەم کەناڵە ناچن.", "لن تذهب منشورات الطيار الآلي إلى هذه القناة بعد الآن.", "Autopilot posts no longer go to this channel."),
  repairTitle: words("دووبارە ڕێکخستنی وێبهووکی بۆتی تێلێگرام", "إعادة ضبط webhook لبوت تيليجرام", "Set the Telegram webhook again"),
  repairNote: words("وێبهووکەکە بە نهێنییەکی نوێ و لیستی نوێکارییە ئێستاکان دادەنرێتەوە. نامەکان ناسڕدرێنەوە.", "يُضبط webhook بسر جديد وقائمة التحديثات الحالية. لا تُحذف أي رسائل.", "The webhook is set again with a new secret and the current update list. No messages are deleted."),
  state: words("دۆخ", "الحالة", "State"),
  disconnectTitle: words("پچڕاندنی بۆتی تێلێگرام", "فصل بوت تيليجرام", "Disconnect the Telegram bot"),
  disconnectNote: words("بۆتەکە دەپچڕێت و چاتەکان، نامەکان، کەناڵەکان و پۆستە پاشەکەوتکراوەکان لە گیتواس دەسڕدرێنەوە. ناتوانرێت بگەڕێنرێتەوە.", "يُفصل البوت وتُحذف المحادثات والرسائل والقنوات والمنشورات المحفوظة من غيتواس. لا يمكن التراجع.", "The bot is disconnected and its chats, messages, channels and saved posts are deleted from Gituas. This cannot be undone."),
} as const;
const t = (key: Exclude<keyof typeof T, "working">, ctx: ToolCtx): string => T[key][ctx.lang];
const LABEL = T.working;

// --- the bot of this workspace -----------------------------------------------------------------------------------------------------------------

const OFF = "Telegram is not available for this workspace.";
const NO_BOT =
  "No Telegram bot is connected. The person connects it on the Telegram page (/app/telegram): create a bot in @BotFather, then paste its token on that page. Never ask for the token in the chat and do not accept one.";

/** The store that holds this workspace's bot. Refuses (plain words, English) when the flag is off or no bot is connected. */
async function botStore(ctx: ToolCtx) {
  if (!telegramEnabledFor(ctx.tenantId)) refuse(OFF);
  const { db } = await import("@/lib/db");
  const store = await db.store.findFirst({ where: { tenantId: ctx.tenantId, tgBotId: { not: null } }, select: { id: true, name: true, tgBotId: true, tgBotUsername: true } });
  if (!store) refuse(NO_BOT);
  return store!;
}

/** The same for execute: a result instead of a refusal. */
async function botStoreFor(ctx: ToolCtx) {
  try {
    return { store: await botStore(ctx) };
  } catch (e) {
    return { failure: fail(e instanceof ToolRefusal ? e.message : OFF) };
  }
}

async function audit(ctx: ToolCtx, action: string, reasoning: string, metadata: Record<string, string | string[] | boolean | number> = {}): Promise<void> {
  const { db } = await import("@/lib/db");
  await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action, reasoning, metadata } }).catch(() => undefined);
}

const handle = (username: string | null | undefined): string => (username ? `@${username.replace(/^@/, "")}` : "");

// --- profile -----------------------------------------------------------------------------------------------------------------------------------

type PLang = "" | "ar" | "en";
const LANGS = { default: "", ar: "ar", en: "en" } as const;
const langName = (l: PLang, ctx: ToolCtx): string => (l === "" ? t("langDefault", ctx) : l === "ar" ? t("langAr", ctx) : t("langEn", ctx));
const lang = z.enum(["default", "ar", "en"]).optional().describe("Which language's text to change: default (what everyone sees without a better match; the Kurdish text goes here), ar or en. Default: default.");

/** What a save did, one sentence: what worked and what Telegram or the limits refused. */
function summary(fields: Record<string, { ok: true } | { ok: false; code: string; message: string }>): { done: string[]; failed: string[] } {
  const done: string[] = [];
  const failed: string[] = [];
  for (const [key, r] of Object.entries(fields)) {
    if (r.ok) done.push(key);
    else failed.push(`${key}: ${clip(r.message, 160)}`);
  }
  return { done, failed };
}
const gateText = (code: string): string => (code === "no_bot" ? NO_BOT : code === "flag_off" ? OFF : "The shop was not found.");
function saveText(s: { done: string[]; failed: string[] }, what: string): WriteResult {
  if (!s.failed.length) return ok(`${what} updated.`, { changed: s.done });
  if (!s.done.length) return { ok: false, text: `Telegram did not accept the change. ${s.failed.join("; ")}`, data: { failed: s.failed } };
  return { ok: false, text: `Partly done. Updated: ${s.done.join(", ")}. Not updated: ${s.failed.join("; ")}`, data: { changed: s.done, failed: s.failed } };
}

export const set_telegram_profile = defineWrite({
  name: "set_telegram_profile",
  description:
    `Changes the public profile of the shop's Telegram bot for one language: name (up to ${TG_NAME_MAX} characters), short text (up to ${TG_SHORT_MAX}, shown on the bot's profile page) and description (up to ${TG_DESC_MAX}, shown before a buyer presses Start). ` +
    "Only the fields you give change; an empty text clears it. language: default (the Kurdish text goes here), ar or en. It is public, so show the exact text first unless the owner gave it.",
  schema: z
    .object({ language: lang, name: upTo(TG_NAME_MAX).optional(), short: upTo(TG_SHORT_MAX).optional(), description: upTo(TG_DESC_MAX).optional() })
    .strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  textFields: ["name", "short", "description"],
  label: (l) => LABEL[l],
  async card(ctx, args) {
    await botStore(ctx);
    if (args.name === undefined && args.short === undefined && args.description === undefined) refuse("Give at least one of name, short or description.");
    if ([args.name, args.short, args.description].some((x) => !!x && looksCut(x))) refuse(CUT_TEXT);
    const l = LANGS[args.language ?? "default"];
    const lines: [string, string][] = [[t("language", ctx), langName(l, ctx)]];
    for (const [key, value] of [["name", args.name], ["short", args.short], ["description", args.description]] as const) {
      if (value !== undefined) lines.push([t(key, ctx), value === "" ? t("clears", ctx) : clip(value, 300)]);
    }
    lines.push([t("note", ctx), l === "" ? `${t("profileNote", ctx)} ${t("defaultNote", ctx)}` : t("profileNote", ctx)]);
    return card(t("profileTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const l = LANGS[args.language ?? "default"];
    const patch: Record<string, Record<string, string>> = {};
    if (args.name !== undefined) patch.name = { [l]: args.name };
    if (args.short !== undefined) patch.short = { [l]: args.short };
    if (args.description !== undefined) patch.description = { [l]: args.description };
    if (!Object.keys(patch).length) return fail("Give at least one of name, short or description.");
    const { saveProfile } = await import("@/lib/telegram/profile");
    const r = await saveProfile(got.store.id, ctx.tenantId, patch);
    if (!r.ok) return fail(gateText(r.code));
    // Only the names of the fields go to the log, never the texts.
    await audit(ctx, "app.telegram_profile", "Changed the Telegram bot profile.", { fields: Object.keys(r.fields) });
    return saveText(summary(r.fields), "The Telegram bot profile");
  },
});

const commandSchema = z.object({
  command: z.string().trim().min(1).max(33).describe("Lowercase letters, digits and _ only, 1 to 32 characters, without the slash."),
  description: z.string().trim().min(1).max(256).describe("What the command does, 1 to 256 characters."),
});
const cleanCommand = (c: { command: string; description: string }) => ({ command: c.command.trim().replace(/^\//, "").toLowerCase(), description: c.description.trim() });

export const set_telegram_commands = defineWrite({
  name: "set_telegram_commands",
  description:
    `Replaces the command menu of the shop's Telegram bot for one language: up to ${TG_COMMANDS_MAX} commands, each a lowercase name (letters, digits, _; 1 to 32 characters) and a description (1 to 256 characters). ` +
    "An empty list clears the menu. The bot answers /start itself and treats /products, /order, /contact and /location as a plain request, so describe each command as what the buyer asks. language: default, ar or en.",
  schema: z.object({ language: lang, commands: z.array(commandSchema).max(TG_COMMANDS_MAX) }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  // The descriptions are public; a command's name can hold no link (letters, digits and _ only).
  textFields: ["commands.*.description"],
  label: (l) => LABEL[l],
  async card(ctx, args) {
    await botStore(ctx);
    const list = args.commands.map(cleanCommand);
    const { validateCommands } = await import("@/lib/telegram/profile");
    const why = validateCommands(list);
    if (why) refuse(`The command list does not fit Telegram's rules: ${why}.`);
    const l = LANGS[args.language ?? "default"];
    if (list.some((c) => looksCut(c.description))) refuse(CUT_TEXT);
    const shown = list.length ? list.slice(0, 12).map((c) => `/${c.command} - ${clip(c.description, 60)}`).join("\n") + (list.length > 12 ? `\n+${list.length - 12}` : "") : t("clears", ctx);
    return card(t("commandsTitle", ctx), [[t("language", ctx), langName(l, ctx)], [t("commands", ctx), shown], [t("note", ctx), t("commandsNote", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const l = LANGS[args.language ?? "default"];
    const { saveProfile } = await import("@/lib/telegram/profile");
    const r = await saveProfile(got.store.id, ctx.tenantId, { commands: { [l]: args.commands.map(cleanCommand) } });
    if (!r.ok) return fail(gateText(r.code));
    await audit(ctx, "app.telegram_commands", "Changed the Telegram bot commands.", { count: args.commands.length });
    return saveText(summary(r.fields), "The command menu");
  },
});

export const set_telegram_menu_button = defineWrite({
  name: "set_telegram_menu_button",
  description: "Makes the bot's command list the menu button of every private chat with the bot (the button beside the message box). Set the commands first with set_telegram_commands.",
  schema: z.object({ mode: z.literal("commands").optional() }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (l) => LABEL[l],
  async card(ctx) {
    await botStore(ctx);
    return card(t("menuTitle", ctx), [[t("note", ctx), t("menuNote", ctx)]]);
  },
  async execute(ctx) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const { saveProfile } = await import("@/lib/telegram/profile");
    const r = await saveProfile(got.store.id, ctx.tenantId, { menu: "commands" });
    if (!r.ok) return fail(gateText(r.code));
    await audit(ctx, "app.telegram_menu_button", "Set the Telegram menu button.", {});
    return saveText(summary(r.fields), "The menu button");
  },
});

/** The stored pathname of a picture: one attached in this chat (a1) or one of the media library (its id). Never an address from the model. */
async function pictureSource(ctx: ToolCtx, media: string): Promise<string> {
  const att = ctx.attachments.find((a) => a.id === media);
  if (att) {
    if (att.kind !== "image") refuse("The bot picture must be a picture (JPG or PNG), not a video or a document.");
    return att!.pathname;
  }
  const { db } = await import("@/lib/db");
  const row = await db.mcpMedia.findFirst({ where: { id: media, tenantId: ctx.tenantId }, select: { pathname: true } });
  if (!row) refuse("That picture was not found. Use the id of a picture attached in this chat (for example a1) or an id from list_media.");
  return row!.pathname;
}

const PHOTO_WORDS: Record<string, string> = {
  bad_path: "The picture must be one uploaded to this workspace.",
  missing: "That picture could not be found in storage.",
  not_image: "That file is not a picture Gituas can read. Use a JPG or PNG.",
  too_big: "The picture is too big: 10 MB at most.",
  failed: "Telegram did not accept the picture. Try again in a moment.",
  unsupported: "Telegram does not let a bot change its own picture this way. The owner sets it in @BotFather: send /setuserpic, choose the bot, then send the picture.",
};

export const set_telegram_photo = defineWrite({
  name: "set_telegram_photo",
  description:
    "Changes the picture of the shop's Telegram bot, or removes it (remove true). media: the id of ONE picture, either attached in this chat (for example a1) or from the media library (list_media). " +
    "The picture is cropped to a square. If Telegram refuses to change it this way the answer tells the owner to use @BotFather's /setuserpic.",
  schema: z.object({ media: z.string().trim().min(1).max(60).optional(), remove: z.boolean().optional() }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (l) => LABEL[l],
  async card(ctx, args) {
    await botStore(ctx);
    if (args.remove && args.media) refuse("Give media or remove, not both.");
    if (!args.remove && !args.media) refuse("Give the id of a picture (media) or remove true.");
    if (args.remove) return card(t("photoRemoveTitle", ctx), []);
    await pictureSource(ctx, args.media!);
    return card(t("photoTitle", ctx), [[t("picture", ctx), args.media!], [t("note", ctx), t("photoNote", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    let source: string | null = null;
    if (!args.remove) {
      if (!args.media) return fail("Give the id of a picture (media) or remove true.");
      try {
        source = await pictureSource(ctx, args.media);
      } catch (e) {
        return fail(e instanceof ToolRefusal ? e.message : "That picture was not found.");
      }
    }
    const { setPhoto } = await import("@/lib/telegram/profile");
    const r = await setPhoto(got.store.id, source);
    if (!r.ok) return fail(r.code === "no_bot" ? NO_BOT : r.code === "flag_off" ? OFF : (PHOTO_WORDS[r.code] ?? PHOTO_WORDS.failed));
    await audit(ctx, "app.telegram_photo", args.remove ? "Removed the Telegram bot picture." : "Changed the Telegram bot picture.", {});
    return ok(args.remove ? "The bot picture was removed." : "The bot picture was changed.");
  },
});

export const set_telegram_welcome = defineWrite({
  name: "set_telegram_welcome",
  description:
    `Sets the greeting a buyer receives when they press Start in the shop's Telegram bot (up to ${WELCOME_MAX} characters, plain text). An empty text clears it and the standard greeting is used again. ` +
    "A buyer reads it, so show the exact text first unless the owner gave it.",
  schema: z.object({ text: upTo(WELCOME_MAX) }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  textFields: ["text"],
  label: (l) => LABEL[l],
  async card(ctx, args) {
    await botStore(ctx);
    return card(t("welcomeTitle", ctx), [[t("greeting", ctx), args.text === "" ? t("clears", ctx) : clip(args.text, 400)], [t("note", ctx), t("welcomeNote", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const { saveWelcome } = await import("@/lib/telegram/profile");
    const r = await saveWelcome(got.store.id, args.text);
    if (!r.ok) return fail(r.code === "too_long" ? `The greeting can be at most ${WELCOME_MAX} characters.` : gateText(r.code));
    await audit(ctx, "app.telegram_welcome", "Changed the Telegram greeting.", {});
    return ok(args.text === "" ? "The greeting was cleared; the standard one is used." : "The greeting was saved.");
  },
});

export const fill_telegram_profile_from_shop = defineWrite({
  name: "fill_telegram_profile_from_shop",
  description:
    "Proposes the whole Telegram bot profile from the shop's own name and place (no AI): name, short texts and descriptions in the default language, Arabic and English, the five standard commands, the menu button and the greeting. " +
    "The card shows the proposal; it is applied only after a clear yes and replaces what is there now.",
  schema: z.object({}).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (l) => LABEL[l],
  async card(ctx) {
    const store = await botStore(ctx);
    const { defaultsFromShop } = await import("@/lib/telegram/profile");
    const d = await defaultsFromShop(store.id);
    if (!d.ok) return refuse(gateText(d.code));
    const x = d.defaults;
    return card(t("fillTitle", ctx), [
      [t("name", ctx), x.name[""]],
      [t("short", ctx), clip(x.short[""], 140)],
      [t("description", ctx), clip(x.description[""], 260)],
      [t("greeting", ctx), clip(x.welcome, 200)],
      [t("commands", ctx), x.commands[""].map((c) => `/${c.command}`).join(" ")],
      [t("note", ctx), t("fillNote", ctx)],
    ]);
  },
  async execute(ctx) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const { defaultsFromShop, saveProfile, saveWelcome } = await import("@/lib/telegram/profile");
    const d = await defaultsFromShop(got.store.id);
    if (!d.ok) return fail(gateText(d.code));
    const r = await saveProfile(got.store.id, ctx.tenantId, { name: d.defaults.name, short: d.defaults.short, description: d.defaults.description, commands: d.defaults.commands, menu: "commands" });
    if (!r.ok) return fail(gateText(r.code));
    const welcome = await saveWelcome(got.store.id, d.defaults.welcome);
    const fields: Record<string, { ok: true } | { ok: false; code: string; message: string }> = { ...r.fields };
    fields.welcome = welcome.ok ? { ok: true } : { ok: false, code: welcome.code, message: welcome.message };
    await audit(ctx, "app.telegram_profile_defaults", "Filled the Telegram bot profile from the shop.", {});
    return saveText(summary(fields), "The Telegram bot profile");
  },
});

// --- channels ----------------------------------------------------------------------------------------------------------------------------------

const CHANNEL_WORDS: Record<string, string> = {
  bad_ref: "That is not a channel name or link. Use @name, a t.me link or the channel's id.",
  invite_link: "A private invite link does not tell the bot which channel it is. Make the bot an admin of the channel with the right to post; the channel then appears by itself.",
  not_found: "Telegram could not find that channel, or the bot cannot see it. Check the name and add the bot to the channel as an admin.",
  not_admin: "The bot is not an admin of that channel. In Telegram open the channel, then Administrators, Add administrator, pick the bot, turn on Post messages, and add the channel again.",
  no_post_right: "The bot is an admin but may not post. In the channel's administrators, open the bot and turn on Post messages.",
  limit: `A shop can have ${MAX_TG_CHANNELS} channels. Remove one first.`,
  token: "Telegram does not accept the bot's token any more. The person connects the bot again on the Telegram page.",
  other: "Telegram did not answer. Try again in a moment.",
};

type ChannelLike = { id: string; chatId: string; title: string | null; username: string | null; canPost: boolean; autopost: boolean; members: number | null };

/** One channel of the shop by the id list_telegram_channels gives (or its chat id or @name). */
async function channelOf(storeId: string, ref: string): Promise<ChannelLike> {
  const { listChannels } = await import("@/lib/telegram/channels");
  const all = await listChannels(storeId);
  const key = ref.trim().replace(/^@/, "").toLowerCase();
  const one = all.find((c) => c.id === ref.trim() || c.chatId === ref.trim() || (c.username ?? "").toLowerCase() === key);
  if (!one) refuse(`Channel "${ref.slice(0, 60)}" was not found among this shop's channels. Use an id from list_telegram_channels.`);
  return one!;
}
const channelName = (c: ChannelLike): string => [c.title ?? "", handle(c.username)].filter(Boolean).join(" ") || c.chatId;
const channelId = z.string().trim().min(1).max(80).describe("The channel's id exactly as list_telegram_channels gives it.");

export const add_telegram_channel = defineWrite({
  name: "add_telegram_channel",
  description:
    `Adds a Telegram channel (or group) the shop's bot may post in, after checking with Telegram that the bot is an admin with the right to post. channel: @name, a t.me link or the numeric id. A shop can have ${MAX_TG_CHANNELS} channels. ` +
    "If the bot is not an admin yet the answer says the steps to do in Telegram. A private invite link is not enough: make the bot admin and the channel appears by itself.",
  schema: z.object({ channel: z.string().trim().min(1).max(200) }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (l) => LABEL[l],
  async card(ctx, args) {
    const store = await botStore(ctx);
    const { parseChannelRef } = await import("@/lib/telegram/rules");
    const ref = parseChannelRef(args.channel);
    if ("error" in ref) refuse(CHANNEL_WORDS[ref.error === "invite_link" ? "invite_link" : "bad_ref"]);
    const { listChannels } = await import("@/lib/telegram/channels");
    if ((await listChannels(store.id)).length >= MAX_TG_CHANNELS) refuse(CHANNEL_WORDS.limit);
    return card(t("addTitle", ctx), [[t("channel", ctx), args.channel], [t("note", ctx), t("addNote", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const { addChannel } = await import("@/lib/telegram/channels");
    const r = await addChannel(got.store.id, ctx.tenantId, args.channel);
    if (!r.ok) return fail(CHANNEL_WORDS[r.code] ?? CHANNEL_WORDS.other);
    await audit(ctx, "app.telegram_channel_add", "Added a Telegram channel.", {});
    return ok(`Added ${channelName(r.channel)}. The bot can post there.`, { id: r.channel.id, title: r.channel.title, username: r.channel.username, members: r.channel.members, can_post: r.channel.canPost });
  },
});

export const remove_telegram_channel = defineWrite({
  name: "remove_telegram_channel",
  description:
    "Removes one channel from the shop's Telegram channels in Gituas, with its member counts. The bot is not removed from the channel in Telegram (the owner does that in Telegram), and posts already published stay there. channel: the id from list_telegram_channels.",
  schema: z.object({ channel: channelId }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (l) => LABEL[l],
  async card(ctx, args) {
    const store = await botStore(ctx);
    const c = await channelOf(store.id, args.channel);
    return card(t("removeTitle", ctx), [[t("channel", ctx), channelName(c)], [t("members", ctx), c.members === null ? "-" : String(c.members)], [t("note", ctx), t("removeNote", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    let c: ChannelLike;
    try {
      c = await channelOf(got.store.id, args.channel);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : "That channel was not found.");
    }
    const { removeChannel } = await import("@/lib/telegram/channels");
    if (!(await removeChannel(got.store.id, c.id))) return fail("That channel was not found.");
    await audit(ctx, "app.telegram_channel_remove", "Removed a Telegram channel.", {});
    return ok(`${channelName(c)} was removed from Gituas. The bot is still in the channel in Telegram.`, { id: c.id });
  },
});

export const set_telegram_channel_autopost = defineWrite({
  name: "set_telegram_channel_autopost",
  description:
    "Turns on or off \"also post my autopilot posts here\" for one Telegram channel. On makes the shop's automatic posts public in that channel by themselves, so the owner must ask for it. Needs a channel where the bot may post. channel: the id from list_telegram_channels.",
  schema: z.object({ channel: channelId, on: z.boolean() }).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "standing",
  riskFor: (args) => ((args as { on?: boolean }).on ? "standing" : "low"),
  label: (l) => LABEL[l],
  async card(ctx, args) {
    const store = await botStore(ctx);
    const c = await channelOf(store.id, args.channel);
    if (args.on && !c.canPost) refuse(CHANNEL_WORDS.no_post_right);
    return card(args.on ? t("autopostOnTitle", ctx) : t("autopostOffTitle", ctx), [[t("channel", ctx), channelName(c)], [t("note", ctx), args.on ? t("autopostOnNote", ctx) : t("autopostOffNote", ctx)]]);
  },
  async execute(ctx, args) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    let c: ChannelLike;
    try {
      c = await channelOf(got.store.id, args.channel);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : "That channel was not found.");
    }
    const { setAutopost } = await import("@/lib/telegram/channels");
    const r = await setAutopost(got.store.id, c.id, args.on);
    if (!r.ok) return fail(r.code === "no_post_right" ? CHANNEL_WORDS.no_post_right : "That channel was not found.");
    await audit(ctx, "app.telegram_channel_autopost", args.on ? "Turned autopilot posts on for a Telegram channel." : "Turned autopilot posts off for a Telegram channel.", {});
    return ok(args.on ? `Autopilot posts now also go to ${channelName(c)}.` : `Autopilot posts no longer go to ${channelName(c)}.`, { id: c.id, autopost: args.on });
  },
});

// --- the webhook and the connection ------------------------------------------------------------------------------------------------------------

const REPAIR_WORDS: Record<string, string> = {
  off: OFF,
  no_store: "The shop was not found.",
  no_token: "The bot's token is not available. The person connects the bot again on the Telegram page.",
  token_revoked: "Telegram says the bot's token was revoked. The person connects the bot again on the Telegram page with the new token from @BotFather.",
  no_origin: "The app address is not set up for Telegram, so the webhook cannot be set. This is a Gituas setting, not something the owner can fix.",
  webhook_failed: "Telegram did not accept the webhook. Try again in a moment.",
  save_failed: "Telegram accepted the webhook but Gituas could not save its secret. Try again: the next check also repairs it.",
};

export const repair_telegram_webhook = defineWrite({
  name: "repair_telegram_webhook",
  description:
    "Sets the shop's Telegram webhook again (a new secret and the current list of updates), the fix when the bot stops receiving messages or channels are not found by themselves. No message is deleted. It cannot help when the bot's token was revoked: the person then connects the bot again on the Telegram page.",
  schema: z.object({}).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  label: (l) => LABEL[l],
  async card(ctx) {
    const store = await botStore(ctx);
    const { checkBot } = await import("@/lib/telegram/health");
    const h = await checkBot(store.id);
    if (h.state === "token_revoked") refuse(REPAIR_WORDS.token_revoked);
    return card(t("repairTitle", ctx), [[t("bot", ctx), handle(store.tgBotUsername) || store.name], [t("state", ctx), h.state], [t("note", ctx), t("repairNote", ctx)]]);
  },
  async execute(ctx) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const { repairWebhook } = await import("@/lib/telegram/health");
    const r = await repairWebhook(got.store.id);
    if (!r.ok) return fail(REPAIR_WORDS[r.code] ?? REPAIR_WORDS.webhook_failed);
    await audit(ctx, "app.telegram_webhook_repair", "Set the Telegram webhook again.", {});
    return ok("The webhook was set again. The bot receives messages with a new secret.");
  },
});

export const disconnect_telegram = defineWrite({
  name: "disconnect_telegram",
  description:
    "Disconnects the shop's Telegram bot: the webhook and the stored token are removed and every Telegram chat, message, channel and saved post is deleted from Gituas. It cannot be undone; the bot itself stays in Telegram and can be connected again on the Telegram page. Use it only when the owner asks.",
  schema: z.object({}).strict(),
  kinds: ["shop"],
  permission: "configure",
  risk: "destructive",
  label: (l) => LABEL[l],
  async card(ctx) {
    const store = await botStore(ctx);
    return card(t("disconnectTitle", ctx), [[t("bot", ctx), handle(store.tgBotUsername) || store.name], [t("note", ctx), t("disconnectNote", ctx)]]);
  },
  async execute(ctx) {
    const got = await botStoreFor(ctx);
    if (got.failure) return got.failure;
    const { disconnectBot } = await import("@/lib/telegram/account");
    const r = await disconnectBot(got.store.id, ctx.tenantId);
    if (!r.ok) return fail(r.code === "flag_off" ? OFF : "The shop was not found.");
    if (r.oldBotId) {
      // The conversations go with the bot, as the privacy policy promises (the same step as the Disconnect button).
      const { forgetStoredMessages } = await import("@/lib/shop/forget");
      await forgetStoredMessages(ctx.tenantId, "TELEGRAM", r.oldBotId);
      await audit(ctx, "app.telegram_disconnect", "Disconnected the Telegram bot.", {});
    }
    return ok("The Telegram bot was disconnected and its chats were deleted from Gituas.");
  },
});

/** The names of this file's tools: the chat offers them only for a workspace with the Telegram flag on (the registry wiring, TP30). */
export const TELEGRAM_PROFILE_TOOL_NAMES = [
  "set_telegram_profile",
  "set_telegram_commands",
  "set_telegram_menu_button",
  "set_telegram_photo",
  "set_telegram_welcome",
  "fill_telegram_profile_from_shop",
  "add_telegram_channel",
  "remove_telegram_channel",
  "set_telegram_channel_autopost",
  "repair_telegram_webhook",
  "disconnect_telegram",
] as const;

export const telegramProfileTools: ChatTool[] = [
  set_telegram_profile,
  set_telegram_commands,
  set_telegram_menu_button,
  set_telegram_photo,
  set_telegram_welcome,
  fill_telegram_profile_from_shop,
  add_telegram_channel,
  remove_telegram_channel,
  set_telegram_channel_autopost,
  repair_telegram_webhook,
  disconnect_telegram,
];
