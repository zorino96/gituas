// Telegram in the owner chat, posting (TP28): everything the person does with the posts of their Telegram channels, as chat tools.
//
//   post_telegram           posts text, one picture or video, or an album (2 to 10) to one or more channels now
//   schedule_telegram_post  the same at a later time (kept like any scheduled post, so cancel_scheduled_post and update_scheduled_post work on it)
//   edit_telegram_post      changes the text (or the caption) of a post the bot published
//   delete_telegram_post    deletes a post the bot published (destructive: a confirm_token over /mcp)
//   pin_telegram_post       pins a post in its channel
//   unpin_telegram_post     unpins a post
//   send_telegram_poll      a poll or a quiz in a channel
//
// The work is done by the code the Publish screen uses (publishForWorkspace, schedulePublishAction, publishToTelegram) and by the Bot API wrappers of
// src/lib/telegram/api-more.ts, so the chat and the screens cannot differ. Every tool checks the Telegram switch for the workspace first and refuses in
// plain words when it is off, so nothing here changes anything for a workspace without Telegram. A bot token is never an argument or a result. Heavy
// modules load when a tool runs: listing the tools stays light and nothing happens at import time.
import { z } from "zod";
import type { Lang } from "@/lib/i18n/lang";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { MAX_TG_CHANNELS, TG_ALBUM_MAX, TG_CAPTION_MAX, TG_TEXT_MAX } from "@/lib/telegram/rules";
import { confirmTokenArg, requireConfirm } from "./confirm-token";
import { CUT_TEXT, looksCut } from "../wrap";
import { defineWrite, ToolRefusal, type Card, type ChatAttachment, type ChatTool, type ToolCtx, type WriteResult } from "../types";

/** Poll limits of the Bot API (the same numbers as api-more.ts; a test pins them). Kept here so listing the tools stays light. */
const POLL_QUESTION_MAX = 300;
const POLL_OPTION_MAX = 100;
const POLL_EXPLANATION_MAX = 200;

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
  working: words("تێلێگرام ئامادە دەکەم…", "أجهّز تيليجرام…", "Preparing Telegram…"),
  channel: words("کەناڵ", "القناة", "Channel"),
  text: words("دەق", "النص", "Text"),
  files: words("فایل", "الملفات", "Files"),
  when: words("کات", "الموعد", "When"),
  options: words("هەڵبژاردنەکان", "الخيارات", "Options"),
  note: words("تێبینی", "ملاحظة", "Note"),
  post: words("پۆست", "المنشور", "Post"),
  now: words("ئێستا", "الآن", "Now"),
  newText: words("دەقی نوێ", "النص الجديد", "New text"),
  question: words("پرسیار", "السؤال", "Question"),
  answers: words("وەڵامەکان", "الإجابات", "Answers"),
  correct: words("وەڵامی ڕاست", "الإجابة الصحيحة", "Correct answer"),
  yes: words("بەڵێ", "نعم", "Yes"),
  silent: words("بێ دەنگ", "بدون إشعار", "silent"),
  protect: words("پارێزراو لە ناردنەوە", "محمي من إعادة التوجيه", "no forwarding"),
  pin: words("جێگیرکراو", "مثبّت", "pinned"),
  noPreview: words("بێ پێشبینینی لینک", "بدون معاينة الرابط", "no link preview"),
  splitCaption: words("دەقەکە وەک نامەی جیا دەنێردرێت", "يُرسل النص كرسالة منفصلة", "text as its own message"),
  postTitle: words("بڵاوکردنەوە لە کەناڵی تێلێگرام", "نشر في قناة تيليجرام", "Post to a Telegram channel"),
  scheduleTitle: words("خشتەکردنی پۆست بۆ کەناڵی تێلێگرام", "جدولة منشور لقناة تيليجرام", "Schedule a post to a Telegram channel"),
  editTitle: words("گۆڕینی پۆستێکی تێلێگرام", "تعديل منشور في تيليجرام", "Edit a Telegram post"),
  deleteTitle: words("سڕینەوەی پۆستێکی تێلێگرام", "حذف منشور من تيليجرام", "Delete a Telegram post"),
  pinTitle: words("جێگیرکردنی پۆست لە کەناڵ", "تثبيت منشور في القناة", "Pin a post in the channel"),
  unpinTitle: words("لابردنی جێگیرکردنی پۆست", "إلغاء تثبيت منشور", "Unpin a post"),
  pollTitle: words("ناردنی ڕاپرسی بۆ کەناڵی تێلێگرام", "إرسال استطلاع إلى قناة تيليجرام", "Send a poll to a Telegram channel"),
  deleteNote: words("لە کەناڵەکەدا دەسڕدرێتەوە و ناگەڕێتەوە.", "يُحذف من القناة ولا يمكن استرجاعه.", "It is removed from the channel for good."),
  editNote: words("هەموو ئەوانەی کەناڵەکە دەبینن دەقە نوێیەکە دەبینن.", "يرى كل متابعي القناة النص الجديد.", "Everyone in the channel sees the new text."),
  pollNote: words("لە کەناڵدا ڕاپرسی بێ ناو دەبێت.", "الاستطلاع في القناة مجهول الهوية.", "A poll in a channel is anonymous."),
  quiz: words("تاقیکردنەوە", "اختبار", "quiz"),
} as const;
const t = (key: Exclude<keyof typeof T, "working">, ctx: ToolCtx): string => T[key][ctx.lang];
const LABEL = T.working;

// --- the bot, the channels, the files -----------------------------------------------------------------------------------------------------------

const OFF = "Telegram is not available for this workspace.";
const NO_BOT =
  "No Telegram bot is connected. The person connects it on the Telegram page (/app/telegram): create a bot in @BotFather, then paste its token on that page. Never ask for the token in the chat and do not accept one.";

type Store = { id: string; tenantId: string; tgBotId: string | null };
type Channel = { id: string; chatId: string; kind: string; title: string | null; username: string | null; canPost: boolean };

/** The store that holds this workspace's bot. Refuses (plain words) when the flag is off or no bot is connected. */
async function botStore(ctx: ToolCtx): Promise<Store> {
  if (!telegramEnabledFor(ctx.tenantId)) refuse(OFF);
  const { db } = await import("@/lib/db");
  const store = await db.store.findFirst({ where: { tenantId: ctx.tenantId, tgBotId: { not: null } }, select: { id: true, tenantId: true, tgBotId: true } });
  if (!store) refuse(NO_BOT);
  return store as Store;
}

/** The same for execute: a result instead of a refusal. */
async function botStoreFor(ctx: ToolCtx): Promise<{ store: Store } | { failure: WriteResult }> {
  try {
    return { store: await botStore(ctx) };
  } catch (e) {
    return { failure: fail(e instanceof ToolRefusal ? e.message : OFF) };
  }
}

const nameOf = (c: { title: string | null; username: string | null; chatId: string }): string => clip(c.title, 80) || (c.username ? `@${c.username.replace(/^@/, "")}` : c.chatId);

/**
 * The channels a post goes to: the ids asked for (list_telegram_channels gives them), or the only channel there is. A channel the bot cannot post in
 * is refused by name, so the person hears which one needs the admin step.
 */
async function channelsFor(store: Store, ids: readonly string[] | undefined): Promise<Channel[]> {
  const { db } = await import("@/lib/db");
  const want = [...new Set(ids ?? [])];
  const rows = (await db.telegramChat.findMany({
    where: { storeId: store.id, ...(want.length ? { id: { in: want } } : {}) },
    select: { id: true, chatId: true, kind: true, title: true, username: true, canPost: true },
    orderBy: { createdAt: "asc" },
  })) as Channel[];
  if (want.length) {
    const missing = want.filter((id) => !rows.some((r) => r.id === id));
    if (missing.length) refuse(`There is no Telegram channel of this shop with the id "${missing[0]}". Use ids exactly as list_telegram_channels returns them.`);
  } else if (rows.length === 0) {
    refuse("No Telegram channel is connected. The person adds the bot as an admin of the channel with the right to post; the channel then appears by itself, or add_telegram_channel adds it. The guide's channel part has the steps.");
  } else if (rows.length > 1) {
    refuse(`The shop has ${rows.length} Telegram channels (${rows.slice(0, 5).map(nameOf).join(", ")}). Ask the owner which one (or all), then pass their ids in channels.`);
  }
  const blocked = rows.filter((r) => !r.canPost);
  if (blocked.length) refuse(`The bot has no right to post in ${blocked.map(nameOf).join(", ")}. The owner makes the bot an admin there with "Post messages", then asks again.`);
  return rows;
}

type Media = { url: string; pathname: string; type: "IMAGE" | "VIDEO"; name: string; id: string };

/** The pictures and videos attached in this chat that the post carries. Documents are not offered by the post tools. */
function mediaFor(ctx: ToolCtx, ids: readonly string[] | undefined): Media[] {
  const out: Media[] = [];
  for (const id of ids ?? []) {
    const a: ChatAttachment | undefined = ctx.attachments.find((x) => x.id === id);
    if (!a || a.kind === "document") refuse(`"${id}" is not a picture or video attached in this chat. Ask the owner to attach the file (the ids are in the attachment list).`);
    out.push({ id, url: a!.url, pathname: a!.pathname, type: a!.kind === "video" ? "VIDEO" : "IMAGE", name: a!.name });
  }
  return out;
}

// --- post_telegram, schedule_telegram_post ------------------------------------------------------------------------------------------------------

const fileId = z.string().trim().min(1).max(20);
const channelsArg = z
  .array(z.string().trim().min(1).max(60))
  .min(1)
  .max(MAX_TG_CHANNELS)
  .optional()
  .describe("Channel ids exactly as list_telegram_channels returns them. Left out, the only channel is used; with several channels the owner picks.");
const postShape = {
  channels: channelsArg,
  text: upTo(TG_TEXT_MAX).optional().describe("The post text (up to 4096 characters). With files it is the caption (up to 1024) unless split_caption is true. May be left out when files are attached."),
  media: z.array(fileId).min(1).max(TG_ALBUM_MAX).optional().describe("Ids of the pictures or videos attached in this chat, for example [\"a1\"]. One file is a single post, 2 to 10 files are an album."),
  silent: z.boolean().optional().describe("true: no notification sound."),
  protect: z.boolean().optional().describe("true: members cannot forward or save the post."),
  pin: z.boolean().optional().describe("true: pin the post after it is published."),
  link_preview: z.boolean().optional().describe("false: no link preview under a text post."),
  split_caption: z.boolean().optional().describe("true: files go without caption and the text follows as its own message (for a text longer than 1024 characters)."),
};
type PostArgs = {
  channels?: string[];
  text?: string;
  media?: string[];
  silent?: boolean;
  protect?: boolean;
  pin?: boolean;
  link_preview?: boolean;
  split_caption?: boolean;
};

type Prepared = { store: Store; channels: Channel[]; media: Media[]; text: string };

/** What the card and the run share: the bot, the channels, the files and a text Telegram will take. */
async function prepare(ctx: ToolCtx, args: PostArgs): Promise<Prepared> {
  const store = await botStore(ctx);
  const text = (args.text ?? "").trim();
  const media = mediaFor(ctx, args.media);
  if (!text && media.length === 0) refuse("A Telegram post needs a text, a picture or a video. Write the text in the owner's words, or attach a file.");
  if (args.split_caption && media.length === 0) refuse("split_caption is for posts with files: with no file the text is the post.");
  if (args.split_caption && !text) refuse("split_caption needs a text to send after the files.");
  const { telegramProblem } = await import("@/lib/merchant/telegram-rules");
  const problem = telegramProblem({
    caption: text,
    items: media.map((m) => ({ url: m.url, kind: m.type === "VIDEO" ? ("video" as const) : ("photo" as const), size: 0, mime: m.type === "VIDEO" ? "video/mp4" : "image/jpeg" })),
    splitCaption: args.split_caption === true,
  });
  if (problem) refuse(problem);
  return { store, channels: await channelsFor(store, args.channels), media, text };
}

const optionWords = (ctx: ToolCtx, a: PostArgs): string => {
  const out: string[] = [];
  if (a.silent) out.push(t("silent", ctx));
  if (a.protect) out.push(t("protect", ctx));
  if (a.pin) out.push(t("pin", ctx));
  if (a.link_preview === false) out.push(t("noPreview", ctx));
  if (a.split_caption) out.push(t("splitCaption", ctx));
  return out.join(", ");
};

function postLines(ctx: ToolCtx, p: Prepared, a: PostArgs): [string, string][] {
  const lines: [string, string][] = [[t("channel", ctx), p.channels.map(nameOf).join(", ")]];
  if (p.text) lines.push([t("text", ctx), clip(p.text, 400)]);
  if (p.media.length) lines.push([t("files", ctx), p.media.map((m) => m.name || m.id).join(", ")]);
  const o = optionWords(ctx, a);
  if (o) lines.push([t("options", ctx), o]);
  return lines;
}

/** The post as the publish engine takes it. One file is `media`, several are `mediaList`; text only has neither. */
function publishInput(p: Prepared, a: PostArgs) {
  const files = p.media.map((m) => ({ url: m.url, pathname: m.pathname, type: m.type }));
  return {
    caption: p.text,
    targets: ["TG" as const],
    ...(files.length === 1 ? { media: files[0] } : files.length > 1 ? { mediaList: files } : {}),
    accounts: { TG: p.channels.map((c) => c.id) },
    telegram: {
      silent: a.silent === true,
      protect: a.protect === true,
      pin: a.pin === true,
      linkPreview: a.link_preview !== false,
      splitCaption: a.split_caption === true,
    },
  };
}

const post_telegram = defineWrite({
  name: "post_telegram",
  description:
    "Publishes a post to one or more Telegram channels of the shop right now: a text, one picture or video, or an album of 2 to 10 files. channels: ids exactly as list_telegram_channels returns them (left out, the only channel is used). " +
    "text: up to 4096 characters, or 1024 under files unless split_caption is true (files first, the text as its own message). media: ids of files attached in this chat. Options silent, protect, pin and link_preview. " +
    "The bot must be an admin of the channel with the right to post. Telegram gives bots no per-post views.",
  schema: z.object(postShape).strict(),
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  countsAsPost: true,
  textFields: ["text"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const p = await prepare(ctx, args as PostArgs);
    return card(t("postTitle", ctx), postLines(ctx, p, args as PostArgs));
  },
  async execute(ctx, args) {
    const a = args as PostArgs;
    const gate = await botStoreFor(ctx);
    if ("failure" in gate) return gate.failure;
    let p: Prepared;
    try {
      p = await prepare(ctx, a);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const [{ publishForWorkspace }, { dict }] = await Promise.all([import("@/lib/merchant/publish-core"), import("@/lib/i18n")]);
    const r = await publishForWorkspace({ id: ctx.tenantId, role: ctx.role }, publishInput(p, a), dict(ctx.lang));
    if (!Array.isArray(r)) return fail(r.error);
    const posts = r.map((o) => {
      const name = p.channels.find((c) => c.id === o.accountId)?.title ?? o.accountName ?? "Telegram";
      return { channel: clip(name, 80), ok: o.ok, ...(o.url ? { url: o.url } : {}), ...(o.error ? { error: clip(o.error, 300) } : {}), ...(o.warning ? { warning: clip(o.warning, 300) } : {}) };
    });
    const lines = posts.map((x) => `${x.channel}: ${x.ok ? `posted${x.url ? ` ${x.url}` : ""}` : `not posted (${x.error ?? "unknown error"})`}${x.warning ? ` (${x.warning})` : ""}`);
    const done = posts.some((x) => x.ok);
    return { ok: done, text: lines.join("\n") || "Nothing was posted.", data: { posts } };
  },
});

const schedule_telegram_post = defineWrite({
  name: "schedule_telegram_post",
  description:
    "Publishes a post to one or more Telegram channels later. Same arguments as post_telegram, plus when: the time on the workspace's own clock (Baghdad unless the owner chose another) as YYYY-MM-DDTHH:mm, from 10 minutes to 60 days from now. " +
    "Work out the date from the current time in the account snapshot; never guess it. It waits like any scheduled post: list_scheduled_posts shows it, cancel_scheduled_post and update_scheduled_post change it.",
  schema: z.object({ ...postShape, when: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).describe("YYYY-MM-DDTHH:mm on the workspace's clock") }).strict(),
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  countsAsPost: true,
  textFields: ["text"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const a = args as PostArgs & { when: string };
    const p = await prepare(ctx, a);
    const [{ refuseBadTime }, { kuDateTime }, { localToUtc }, { currentZone }, { dict }] = await Promise.all([
      import("./writes-new"),
      import("@/app/app/format"),
      import("@/lib/merchant/schedule"),
      import("@/lib/zone-scope"),
      import("@/lib/i18n"),
    ]);
    refuseBadTime(["TG"], a.when);
    const zone = currentZone();
    const lines = postLines(ctx, p, a);
    lines.splice(1, 0, [t("when", ctx), kuDateTime(localToUtc(a.when, zone).toISOString(), dict(ctx.lang), zone)]);
    return card(t("scheduleTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const a = args as PostArgs & { when: string };
    const gate = await botStoreFor(ctx);
    if ("failure" in gate) return gate.failure;
    let p: Prepared;
    try {
      p = await prepare(ctx, a);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const [{ schedulePublishAction }, { linkChatJob }] = await Promise.all([import("@/app/app/publish/schedule-actions"), import("@/lib/chat/jobs")]);
    const kept = await schedulePublishAction(publishInput(p, a), a.when);
    if (!kept.ok) return fail(kept.error);
    await linkChatJob({ tenantId: ctx.tenantId, userId: ctx.userId, threadId: ctx.threadId, kind: "scheduled", jobId: kept.id, lang: ctx.lang, dueAt: new Date(kept.runAt) });
    return ok(`Scheduled for ${a.when.replace("T", " ")} (workspace time) in ${p.channels.map(nameOf).join(", ")}.`, { platform: "telegram", scheduled: { id: kept.id, runAt: kept.runAt }, channels: p.channels.map((c) => ({ id: c.id, title: clip(c.title, 80) })) });
  },
});

// --- the posts the bot published: edit, delete, pin, unpin -----------------------------------------------------------------------------------------

const postArg = z.string().trim().min(1).max(60).describe("The post id exactly as list_telegram_posts returns it.");

type PostRow = { id: string; chatId: string; messageId: string; kind: string; preview: string | null; albumIds: string | null; pinned: boolean };

/** A post of THIS shop that is not deleted, and the channel row it sits in (the bot must still be able to act there). */
async function postOrRefuse(store: Store, id: string): Promise<{ row: PostRow; chat: Channel | null }> {
  const { db } = await import("@/lib/db");
  const row = (await db.telegramPost.findFirst({
    where: { id, storeId: store.id, deletedAt: null },
    select: { id: true, chatId: true, messageId: true, kind: true, preview: true, albumIds: true, pinned: true },
  })) as PostRow | null;
  if (!row) return refuse(`There is no Telegram post of this shop with the id "${id}" (it may be deleted already). Use an id from list_telegram_posts.`);
  const chat = (await db.telegramChat.findFirst({ where: { storeId: store.id, chatId: row.chatId }, select: { id: true, chatId: true, kind: true, title: true, username: true, canPost: true } })) as Channel | null;
  if (chat && !chat.canPost) refuse(`The bot is no longer an admin of ${nameOf(chat)}, so it cannot change this post. The owner makes the bot an admin with the right to post and edit, then asks again.`);
  return { row, chat };
}

async function tokenOf(store: Store): Promise<string | null> {
  const { tgTokenFor } = await import("@/lib/telegram/account");
  return tgTokenFor(store);
}

const NO_TOKEN = "The bot's token cannot be read. The person pastes a new token on the Telegram page (/app/telegram); never in the chat.";

async function audit(ctx: ToolCtx, action: string, reasoning: string, metadata: Record<string, string | boolean | number> = {}): Promise<void> {
  const { db } = await import("@/lib/db");
  await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action, reasoning, metadata } }).catch(() => undefined);
}

const said = (r: { description: string; code: number }): string => `Telegram ${r.code}: ${clip(r.description, 200)}`;
const where = (c: Channel | null): string => (c ? nameOf(c) : "the channel");

const edit_telegram_post = defineWrite({
  name: "edit_telegram_post",
  description:
    "Changes the text of a post the bot published to a Telegram channel: the text of a text post, or the caption under a picture, video or album (up to 1024 characters). post: the id exactly as list_telegram_posts returns it. " +
    "A poll cannot be edited. Everyone in the channel sees the change. Show the owner the new text first.",
  schema: z.object({ post: postArg, text: upTo(TG_TEXT_MAX), confirm_token: confirmTokenArg }).strict(),
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  textFields: ["text"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const store = await botStore(ctx);
    const { row, chat } = await postOrRefuse(store, args.post);
    const caption = row.kind !== "text";
    if (row.kind === "poll") refuse("A poll cannot be edited. Delete it and send a new one (send_telegram_poll).");
    // The list gives only the first words of a post: writing those back would delete the rest.
    if (looksCut(args.text)) refuse(CUT_TEXT);
    if (caption && chars(args.text) > TG_CAPTION_MAX) refuse(`A caption under a picture or video is at most ${TG_CAPTION_MAX} characters: this one is ${chars(args.text)}. Shorten it.`);
    if (!caption && !args.text) refuse("A text post cannot be made empty. Delete the post instead (delete_telegram_post).");
    requireConfirm(ctx, "edit_telegram_post", args, `the post "${clip(row.preview, 120)}" in ${where(chat)} would become "${clip(args.text, 200)}".`);
    return card(t("editTitle", ctx), [
      [t("channel", ctx), where(chat)],
      [t("now", ctx), clip(row.preview, 200) || "—"],
      [t("newText", ctx), clip(args.text, 400) || "—"],
      [t("note", ctx), t("editNote", ctx)],
    ]);
  },
  async execute(ctx, args) {
    const gate = await botStoreFor(ctx);
    if ("failure" in gate) return gate.failure;
    let found: Awaited<ReturnType<typeof postOrRefuse>>;
    try {
      found = await postOrRefuse(gate.store, args.post);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const { row } = found;
    if (row.kind === "poll") return fail("A poll cannot be edited. Delete it and send a new one.");
    const token = await tokenOf(gate.store);
    if (!token) return fail(NO_TOKEN);
    const { editText, editCaption } = await import("@/lib/telegram/api-more");
    const r = row.kind === "text" ? await editText(token, row.chatId, row.messageId, args.text) : await editCaption(token, row.chatId, row.messageId, args.text);
    if (!r.ok) return fail(/not modified/i.test(r.description) ? "The post already has exactly that text." : said(r));
    const { db } = await import("@/lib/db");
    await db.telegramPost.update({ where: { id: row.id }, data: { preview: args.text ? args.text.slice(0, 200) : null } }).catch(() => undefined);
    await audit(ctx, "chat.telegram_post_edited", "The owner edited a Telegram post from the chat.", { post: row.id });
    return ok("The post was edited.", { post: row.id });
  },
});

const delete_telegram_post = defineWrite({
  name: "delete_telegram_post",
  description:
    "Deletes a post the bot published to a Telegram channel (an album is deleted as a whole). post: the id exactly as list_telegram_posts returns it. It cannot be undone. " +
    "To fix a typo use edit_telegram_post instead. Show the owner which post (its first words) before.",
  schema: z.object({ post: postArg, confirm_token: confirmTokenArg }).strict(),
  kinds: ["shop"],
  permission: "publish",
  risk: "destructive",
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const store = await botStore(ctx);
    const { row, chat } = await postOrRefuse(store, args.post);
    requireConfirm(ctx, "delete_telegram_post", args, `the post "${clip(row.preview, 160)}" in ${where(chat)} would be deleted for good.`);
    return card(t("deleteTitle", ctx), [
      [t("channel", ctx), where(chat)],
      [t("post", ctx), clip(row.preview, 240) || row.kind],
      [t("note", ctx), t("deleteNote", ctx)],
    ]);
  },
  async execute(ctx, args) {
    const gate = await botStoreFor(ctx);
    if ("failure" in gate) return gate.failure;
    let found: Awaited<ReturnType<typeof postOrRefuse>>;
    try {
      found = await postOrRefuse(gate.store, args.post);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const { row } = found;
    const token = await tokenOf(gate.store);
    if (!token) return fail(NO_TOKEN);
    const { deleteMessage, deleteMessages } = await import("@/lib/telegram/api-more");
    const ids = row.albumIds ? row.albumIds.split(",").filter(Boolean) : [];
    const r = ids.length > 1 ? await deleteMessages(token, row.chatId, ids) : await deleteMessage(token, row.chatId, row.messageId);
    // A post that is already gone from the channel is gone: the row is closed too, so the lists stay true.
    const gone = !r.ok && /not found/i.test(r.description);
    if (!r.ok && !gone) return fail(said(r));
    const { db } = await import("@/lib/db");
    await db.telegramPost.update({ where: { id: row.id }, data: { deletedAt: new Date() } }).catch(() => undefined);
    await audit(ctx, "chat.telegram_post_deleted", "The owner deleted a Telegram post from the chat.", { post: row.id });
    return ok(gone ? "The post was already gone from the channel." : "The post was deleted.", { post: row.id });
  },
});

const pin_telegram_post = defineWrite({
  name: "pin_telegram_post",
  description:
    "Pins a post the bot published in its Telegram channel, so it stays at the top. post: the id exactly as list_telegram_posts returns it. silent: true pins without a notification. The bot needs the right to edit messages (channel) or to pin (group).",
  schema: z.object({ post: postArg, silent: z.boolean().optional() }).strict(),
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const store = await botStore(ctx);
    const { row, chat } = await postOrRefuse(store, args.post);
    return card(t("pinTitle", ctx), [
      [t("channel", ctx), where(chat)],
      [t("post", ctx), clip(row.preview, 240) || row.kind],
      ...(args.silent ? ([[t("options", ctx), t("silent", ctx)]] as [string, string][]) : []),
    ]);
  },
  async execute(ctx, args) {
    const gate = await botStoreFor(ctx);
    if ("failure" in gate) return gate.failure;
    let found: Awaited<ReturnType<typeof postOrRefuse>>;
    try {
      found = await postOrRefuse(gate.store, args.post);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const token = await tokenOf(gate.store);
    if (!token) return fail(NO_TOKEN);
    const { pinMessage } = await import("@/lib/telegram/api-more");
    const r = await pinMessage(token, found.row.chatId, found.row.messageId, args.silent === true);
    if (!r.ok) return fail(said(r));
    const { db } = await import("@/lib/db");
    await db.telegramPost.update({ where: { id: found.row.id }, data: { pinned: true } }).catch(() => undefined);
    await audit(ctx, "chat.telegram_post_pinned", "The owner pinned a Telegram post from the chat.", { post: found.row.id });
    return ok("The post is pinned.", { post: found.row.id });
  },
});

const unpin_telegram_post = defineWrite({
  name: "unpin_telegram_post",
  description: "Unpins a post of the shop's Telegram channel; the post itself stays. post: the id exactly as list_telegram_posts returns it. The bot needs the right to edit messages (channel) or to pin (group).",
  schema: z.object({ post: postArg }).strict(),
  kinds: ["shop"],
  permission: "publish",
  risk: "low",
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const store = await botStore(ctx);
    const { row, chat } = await postOrRefuse(store, args.post);
    return card(t("unpinTitle", ctx), [
      [t("channel", ctx), where(chat)],
      [t("post", ctx), clip(row.preview, 240) || row.kind],
    ]);
  },
  async execute(ctx, args) {
    const gate = await botStoreFor(ctx);
    if ("failure" in gate) return gate.failure;
    let found: Awaited<ReturnType<typeof postOrRefuse>>;
    try {
      found = await postOrRefuse(gate.store, args.post);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const token = await tokenOf(gate.store);
    if (!token) return fail(NO_TOKEN);
    const { unpinMessage } = await import("@/lib/telegram/api-more");
    const r = await unpinMessage(token, found.row.chatId, found.row.messageId);
    if (!r.ok) return fail(said(r));
    const { db } = await import("@/lib/db");
    await db.telegramPost.update({ where: { id: found.row.id }, data: { pinned: false } }).catch(() => undefined);
    await audit(ctx, "chat.telegram_post_unpinned", "The owner unpinned a Telegram post from the chat.", { post: found.row.id });
    return ok("The post is unpinned.", { post: found.row.id });
  },
});

// --- send_telegram_poll ---------------------------------------------------------------------------------------------------------------------

const pollSchema = z
  .object({
    channel: z.string().trim().min(1).max(60).describe("The channel id exactly as list_telegram_channels returns it (left out, the only channel is used)."),
    question: upTo(POLL_QUESTION_MAX),
    options: z.array(upTo(POLL_OPTION_MAX).refine((s) => s.length > 0, "An option cannot be empty.")).min(2).max(12),
    anonymous: z.boolean().optional().describe("Groups only: false shows who voted. A poll in a channel is always anonymous."),
    quiz: z.boolean().optional().describe("true: a quiz with one right answer (then correct_option is required)."),
    correct_option: z.number().int().min(1).max(12).optional().describe("Quiz only: the number of the right option, counting from 1."),
    explanation: upTo(POLL_EXPLANATION_MAX).optional().describe("Quiz only: shown after the answer."),
    silent: z.boolean().optional(),
    protect: z.boolean().optional(),
  })
  .strict();
type PollArgs = z.output<typeof pollSchema>;

function pollProblem(a: PollArgs): string | null {
  if (a.quiz && a.correct_option === undefined) return "A quiz needs correct_option: the number of the right answer, counting from 1.";
  if (a.quiz && a.correct_option! > a.options.length) return `correct_option ${a.correct_option} is more than the ${a.options.length} options.`;
  if (!a.quiz && (a.correct_option !== undefined || a.explanation)) return "correct_option and explanation are for a quiz only: set quiz to true, or leave them out.";
  return null;
}

const send_telegram_poll = defineWrite({
  name: "send_telegram_poll",
  description:
    "Sends a poll to a Telegram channel: a question and 2 to 12 answers (question up to 300 characters, each answer up to 100). quiz: true makes a quiz with one right answer (correct_option counts from 1, explanation optional). " +
    "A poll in a channel is always anonymous. It is a public post. channel: the id exactly as list_telegram_channels returns it.",
  schema: pollSchema,
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  countsAsPost: true,
  textFields: ["question", "options.*", "explanation"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const a = args as PollArgs;
    const store = await botStore(ctx);
    const problem = pollProblem(a);
    if (problem) refuse(problem);
    const [c] = await channelsFor(store, [a.channel]);
    const lines: [string, string][] = [
      [t("channel", ctx), nameOf(c)],
      [t("question", ctx), a.question],
      [t("answers", ctx), a.options.map((o, i) => `${i + 1}. ${o}`).join(" | ")],
    ];
    if (a.quiz) lines.push([t("correct", ctx), `${a.correct_option}. ${a.options[a.correct_option! - 1]}`]);
    if (c.kind === "channel") lines.push([t("note", ctx), t("pollNote", ctx)]);
    return card(t("pollTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const a = args as PollArgs;
    const gate = await botStoreFor(ctx);
    if ("failure" in gate) return gate.failure;
    const problem = pollProblem(a);
    if (problem) return fail(problem);
    let c: Channel;
    try {
      [c] = await channelsFor(gate.store, [a.channel]);
    } catch (e) {
      return fail(e instanceof ToolRefusal ? e.message : OFF);
    }
    const { publishToTelegram } = await import("@/lib/publishers/telegram");
    const r = await publishToTelegram(ctx.tenantId, gate.store.id, {
      chatRowId: c.id,
      poll: {
        question: a.question,
        options: a.options,
        ...(a.anonymous !== undefined ? { anonymous: a.anonymous } : {}),
        ...(a.quiz ? { quiz: true, correctOption: a.correct_option! - 1, ...(a.explanation ? { explanation: a.explanation } : {}) } : {}),
      },
      ...(a.silent ? { silent: true } : {}),
      ...(a.protect ? { protect: true } : {}),
    });
    if (!r.ok) return fail(clip(r.error, 300) || "Telegram refused the poll.");
    return ok(`The poll was sent to ${nameOf(c)}.${r.permalinkUrl ? ` ${r.permalinkUrl}` : ""}${c.kind === "channel" ? " (A poll in a channel is anonymous.)" : ""}`, { channel: c.id, ...(r.permalinkUrl ? { url: r.permalinkUrl } : {}) });
  },
});

/** The Telegram posting tools. Not registered here: TP30 adds them to the registry, behind the flag. */
export const telegramPostTools: ChatTool[] = [post_telegram, schedule_telegram_post, edit_telegram_post, delete_telegram_post, pin_telegram_post, unpin_telegram_post, send_telegram_poll];

/** The names, for the registry's flag gate and the staff deny list (TP30). */
export const TELEGRAM_POST_TOOL_NAMES = telegramPostTools.map((x) => x.name);
