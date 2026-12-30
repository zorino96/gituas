// WhatsApp, Batch 2 of the API coverage plan (G-63 to G-70), as chat tools. Tools only: no screen and no button. The in-app chat offers them as they are
// (ALL_TOOLS) and /mcp wraps the very same objects (src/lib/mcp/tools/more-wa.ts), so a capability is written once.
//
//   send_voice_note            a spoken message (the shop's text read by the AI voice, sent as a WhatsApp audio message)
//   send_whatsapp_document     a PDF or text file the owner attached, with a caption (chat only: /mcp has no upload for documents)
//   send_whatsapp_interactive  a tap-to-choose list, a link button, or a "send me your location" button
//   send_whatsapp_extra        a contact card, a sticker, an emoji reaction to the buyer's last message, or a reply that quotes it
//   set_chat_bot               the automatic replies on again, or off, in one buyer's chat (chat only)
//   block_whatsapp_user        block (or unblock) one buyer
//   set_whatsapp_profile       the public business profile (about, address, description, email, websites, category)
//   create_whatsapp_qr         a QR code and short link that opens a chat with a ready-typed message
//   get_whatsapp_health        the number's quality rating, messaging limit and name status, with warnings
//   get_whatsapp_profile       the public business profile as it is now
//   get_whatsapp_analytics     messages sent and delivered per day, and what WhatsApp billed
//   get_message_status         sent / delivered / read / failed for the messages sent to a buyer, or the recent failures
//
// The AI app decides the details itself (which kind of message, the wording, the emoji, the rows) and asks the person only when it truly cannot tell.
// Everything that reaches a buyer is ONE message to ONE buyer who wrote to the shop first, inside the 24-hour window, never after STOP (the same core
// as every other WhatsApp send: src/lib/whatsapp/send-core.ts). There is no broadcast tool. What cannot be undone (a message, a block, a public profile
// change) is a card the person confirms, or over /mcp the AI app's own yes. The cores are loaded when a tool runs, so listing the tools stays light.
//
// Not here, on purpose: WhatsApp Flows (an order form: needs Flow JSON published and checked live), template analytics (turning it on cannot be undone)
// and the WhatsApp section of get_insights.
import { z } from "zod";
import { confirmTokenArg, requireConfirm } from "./confirm-token";
import { CUT_TEXT, looksCut, whole } from "../wrap";
import type { Lang } from "@/lib/i18n/lang";
import { defineRead, defineWrite, ToolRefusal, type Card, type ChatTool, type ReadResult, type ToolCtx, type WriteResult } from "../types";

/** Kept local: writes-common pulls in the session code, and the tool list must stay light. */
const words = (ckb: string, ar: string, en: string): Record<Lang, string> => ({ ckb, ar, en });
const clip = (text: string, max: number): string => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
};
const refuse = (message: string): never => {
  throw new ToolRefusal(message);
};
const card = (title: string, lines: [string, string][]): Card => ({ title, lines: lines.map(([label, value]) => ({ label, value })) });
const ok = (text: string, data?: Record<string, unknown>): WriteResult => ({ ok: true, text, ...(data ? { data } : {}) });
const fail = (text: string): WriteResult => ({ ok: false, text });
const res = (data: unknown, note: string): ReadResult => ({ data, note });

const T = {
  working: words("نامەکە ئامادە دەکەم…", "أجهّز الرسالة…", "Preparing the message…"),
  reading: words("زانیاری واتسئاپ دەخوێنمەوە…", "أقرأ بيانات واتساب…", "Reading WhatsApp…"),
  platform: words("پلاتفۆرم", "المنصة", "Platform"),
  to: words("بۆ", "إلى", "To"),
  customer: words("کڕیار", "زبون", "Customer"),
  message: words("نامە", "الرسالة", "Message"),
  note: words("تێبینی", "ملاحظة", "Note"),
  button: words("دوگمە", "الزر", "Button"),
  link: words("لینک", "الرابط", "Link"),
  header: words("سەردێڕ", "الترويسة", "Header"),
  footer: words("ژێرەوە", "التذييل", "Footer"),
  choices: words("هەڵبژاردنەکان", "الخيارات", "Choices"),
  name: words("ناو", "الاسم", "Name"),
  phone: words("ژمارەی تەلەفۆن", "رقم الهاتف", "Phone number"),
  emoji: words("ئیمۆجی", "الإيموجي", "Emoji"),
  file: words("فایل", "الملف", "File"),
  caption: words("وەسف", "الوصف", "Caption"),
  language: words("زمان", "اللغة", "Language"),
  quoting: words("وەڵام بۆ ئەم نامەیە", "ردّ على هذه الرسالة", "Replying to"),
  sentOk: words("نێردرا.", "تم الإرسال.", "Sent."),
  botPaused: words("دوای ناردن، وەڵامە خۆکارەکان 30 خولەک لەم چاتە دوور دەکەونەوە.", "بعد الإرسال تبتعد الردود التلقائية عن هذه المحادثة 30 دقيقة.", "After it is sent the automatic replies stay out of this chat for 30 minutes."),
  tListTitle: words("لیستی هەڵبژاردن بۆ کڕیار", "قائمة اختيارات للزبون", "Choice list for the customer"),
  tCtaTitle: words("نامە لەگەڵ دوگمەی لینک", "رسالة مع زر رابط", "Message with a link button"),
  tLocTitle: words("داواکردنی شوێن لە کڕیار", "طلب الموقع من الزبون", "Ask the customer for their location"),
  tLocNote: words("کڕیار دوگمەیەک دەبینێت بۆ ناردنی شوێنەکەی؛ شوێنەکە لە چاتەکەدا دەردەکەوێت.", "يرى الزبون زراً لإرسال موقعه، ويظهر الموقع في المحادثة.", "The customer sees a button to share their location; it shows in the chat."),
  tContactTitle: words("ناردنی کارتی پەیوەندی", "إرسال جهة اتصال", "Send a contact card"),
  tStickerTitle: words("ناردنی ستیکەر", "إرسال ملصق", "Send a sticker"),
  tReactTitle: words("ئیمۆجی بۆ دوایین نامەی کڕیار", "تفاعل على آخر رسالة للزبون", "Reaction to the customer's last message"),
  tReactNote: words("ئیمۆجییەکە بۆتی خۆکار ڕانایگرێت.", "التفاعل لا يوقف الرد التلقائي.", "A reaction does not stop the automatic replies."),
  tReplyTitle: words("وەڵامی نامەی کڕیار بە ئاماژە", "رد يقتبس رسالة الزبون", "Reply that quotes the customer's message"),
  tDocTitle: words("ناردنی فایل", "إرسال ملف", "Send a file"),
  tVoiceTitle: words("نامەی دەنگی", "رسالة صوتية", "Voice note"),
  tVoiceNote: words("دەنگەکە لەلایەن AI ەوە دروست دەکرێت و وەک نامەی دەنگی دەنێردرێت.", "يُولَّد الصوت بالذكاء الاصطناعي ويُرسل كرسالة صوتية.", "The voice is made by AI and sent as an audio message."),
  tBotOnTitle: words("داگیرساندنەوەی بۆت لەم چاتەدا", "تشغيل البوت في هذه المحادثة", "Turn the bot on in this chat"),
  tBotOffTitle: words("بێدەنگکردنی بۆت لەم چاتەدا", "إيقاف البوت في هذه المحادثة", "Keep the bot out of this chat"),
  tBotOnNote: words("ئەگەر دوایین پرسیاری کڕیار بێ وەڵام مابێت، بۆتەکە ئێستا وەڵامی دەداتەوە.", "إذا بقي آخر سؤال للزبون دون رد فسيرد البوت عليه الآن.", "If the customer's last question is still unanswered, the bot answers it now."),
  tBotOffNote: words("بۆتەکە لەم چاتەدا وەڵام ناداتەوە تا خۆت دایدەگیرسێنیتەوە.", "لن يرد البوت في هذه المحادثة حتى تعيد تشغيله.", "The bot does not answer in this chat until you turn it on again."),
  tBlockTitle: words("بلۆککردنی کڕیار", "حظر الزبون", "Block the customer"),
  tBlockNote: words("کڕیار ناتوانێت نامەت بۆ بنێرێت و تۆش ناتوانیت نامەی بۆ بنێریت تا بلۆکەکە لابەریت.", "لا يستطيع الزبون مراسلتك ولا تستطيع مراسلته حتى ترفع الحظر.", "The customer cannot write to you and you cannot write to them until you unblock."),
  tUnblockTitle: words("لابردنی بلۆکی کڕیار", "رفع الحظر عن الزبون", "Unblock the customer"),
  tQrTitle: words("کۆدی QR بۆ واتسئاپ", "رمز QR لواتساب", "WhatsApp QR code"),
  tQrNote: words("کۆدەکە و لینکە کورتەکە چاتێک دەکەنەوە لەگەڵ ئەم نامەیە؛ بەخۆی بەسەرناچێت.", "يفتح الرمز والرابط القصير محادثة بهذه الرسالة الجاهزة، ولا ينتهي من تلقاء نفسه.", "The code and short link open a chat with this ready-typed message and never expire by themselves."),
  tProfileTitle: words("گۆڕینی پڕۆفایلی بزنسی واتسئاپ", "تعديل ملف واتساب للأعمال", "Edit the WhatsApp business profile"),
  tProfileNote: words("ئەمە لە پڕۆفایلی گشتیی ژمارەکەت لە واتسئاپدا دەردەکەوێت.", "يظهر هذا في الملف العام لرقمك على واتساب.", "This shows on your number's public WhatsApp profile."),
  about: words("دەربارە", "نبذة", "About"),
  address: words("ناونیشان", "العنوان", "Address"),
  description: words("وەسف", "الوصف", "Description"),
  email: words("ئیمەیڵ", "البريد", "Email"),
  websites: words("ماڵپەڕەکان", "المواقع", "Websites"),
  category: words("جۆری بزنس", "فئة النشاط", "Business category"),
} as const;
const t = (key: Exclude<keyof typeof T, "working">, ctx: ToolCtx): string => T[key][ctx.lang];
const LABEL = T.working;

const conversation = z.string().trim().min(1).max(200).describe("The WhatsApp conversation's id exactly as list_conversations gives it (an item with platform WA). Gituas finds the customer from it; never give a phone number.");

/** The WhatsApp sentences shared with the rest of the app (not connected, window, STOP, failed), in the person's language. */
async function waErrors(ctx: ToolCtx) {
  const { dict } = await import("@/lib/i18n");
  return dict(ctx.lang).wa.errors;
}

type SendReason = "not_connected" | "outside_window" | "opted_out" | "bad_url" | "missing" | "type" | "too_big" | "failed" | "caption_long" | "filename_long";
const OWN: Record<string, string> = {
  bad_url: "The file must be one attached in this chat or uploaded to this workspace.",
  missing: "That file or the customer's last message could not be found.",
  type: "WhatsApp does not take this file type here. A document must be a PDF or a text file, a sticker a WebP picture.",
  too_big: "The file is too big for WhatsApp (document 12 MB, sticker 500 KB).",
  caption_long: "The caption is too long (at most 1024 characters).",
  filename_long: "The file name is too long.",
};
async function sendFailure(ctx: ToolCtx, r: { reason: SendReason; error?: string }): Promise<string> {
  const e = await waErrors(ctx);
  if (r.reason === "not_connected") return e.notConnected;
  if (r.reason === "outside_window") return e.outsideWindow;
  if (r.reason === "opted_out") return e.optedOut;
  if (r.reason === "failed") return e.failed(r.error ?? "");
  return OWN[r.reason] ?? e.failed("");
}

/** The chat a message may go to now: connected, found, window open, not STOP (the same refusals as a text). */
async function sendTarget(ctx: ToolCtx, ref: string) {
  const { findWhatsAppChat } = await import("./writes-wa");
  return findWhatsAppChat(ctx, ref);
}

const toLine = async (ctx: ToolCtx, ref: string): Promise<[string, string][]> => {
  const chat = await sendTarget(ctx, ref);
  return [
    [t("platform", ctx), "WhatsApp"],
    [t("to", ctx), clip(chat.name ?? "", 60) || t("customer", ctx)],
  ];
};

// --- send_whatsapp_interactive (G-64) ----------------------------------------------------------------------------------------------------------

const BUILD_ERRORS: Record<string, string> = {
  body_missing: "Write the message text (body).",
  body_long: "The body is too long (list and link buttons: at most 1024 characters).",
  button_missing: "Give the button text.",
  button_long: "The button text is too long (at most 20 characters).",
  header_long: "The header is too long (at most 60 characters).",
  footer_long: "The footer is too long (at most 60 characters).",
  rows_count: "A list needs 1 to 10 choices.",
  row_title: "Every choice needs a title.",
  row_title_long: "A choice title is too long (at most 24 characters).",
  row_description_long: "A choice description is too long (at most 72 characters).",
  row_id_long: "A choice id is too long.",
  row_id_duplicate: "Two choices have the same id.",
  bad_url: "The link must be a full https address.",
  url_missing: "Give the https link for the button.",
  rows_missing: "A list needs its choices (rows).",
  bad_emoji: "Give exactly one emoji.",
  no_message: "The customer has no message to react to or quote.",
  contact_name: "Give the contact's name.",
  contact_name_long: "The contact's name is too long.",
  contact_phone: "The contact's phone number must be 7 to 15 digits, with the country code.",
};

const interactiveSchema = z.object({
  conversation,
  kind: z.enum(["list", "cta_url", "location_request"]).describe("list = the customer taps a button and picks one of up to 10 choices (good for city, size, colour); cta_url = a message with one button that opens a https link; location_request = a button the customer taps to send their map location."),
  body: z.string().trim().min(1).max(1024).describe("The message text, in the customer's language, as the owner would write it."),
  button: z.string().trim().max(20).optional().describe("The button's text (at most 20 characters). Needed for list and cta_url."),
  rows: z
    .array(z.object({ title: z.string().trim().min(1).max(24), description: z.string().trim().max(72).optional(), id: z.string().trim().max(200).optional() }))
    .max(10)
    .optional()
    .describe("For list: 1 to 10 choices, title at most 24 characters, optional description at most 72. When the customer taps one, their reply is that choice's title."),
  url: z.string().trim().max(1000).optional().describe("For cta_url: the https address the button opens. Never invent one: use a link the owner gave."),
  header: z.string().trim().max(60).optional().describe("Optional short header text."),
  footer: z.string().trim().max(60).optional().describe("Optional short footer text."),
});

async function interactiveBody(args: z.output<typeof interactiveSchema>) {
  const r = await import("@/lib/whatsapp/rich-bodies");
  if (args.kind === "location_request") return r.locationRequestBody(args.body);
  if (args.kind === "cta_url") {
    if (!args.url) return { ok: false as const, reason: "url_missing" };
    return r.ctaUrlBody({ body: args.body, label: args.button ?? "", url: args.url, header: args.header, footer: args.footer });
  }
  if (!args.rows?.length) return { ok: false as const, reason: "rows_missing" };
  return r.listBody({ body: args.body, button: args.button ?? "", sections: [{ rows: args.rows }], header: args.header, footer: args.footer });
}

export const send_whatsapp_interactive = defineWrite({
  name: "send_whatsapp_interactive",
  description:
    "Sends ONE WhatsApp customer a message with something to tap: kind list (up to 10 choices, for example the delivery city), cta_url (a button that opens one https link) or location_request (a button to share their map location; the pin comes back into the chat). " +
    "conversation is the id from list_conversations (platform WA). WhatsApp allows it only within 24 hours of the customer's last message and never after STOP. It cannot be unsent, so show the text first unless the owner already gave it. Links the owner did not write are removed.",
  schema: interactiveSchema,
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["body", "header", "footer", "url"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const lines = await toLine(ctx, args.conversation);
    const built = await interactiveBody(args);
    if (!built.ok) refuse(BUILD_ERRORS[built.reason] ?? "That message does not fit WhatsApp's rules.");
    const title = args.kind === "list" ? t("tListTitle", ctx) : args.kind === "cta_url" ? t("tCtaTitle", ctx) : t("tLocTitle", ctx);
    lines.push([t("message", ctx), args.body]);
    if (args.header) lines.push([t("header", ctx), args.header]);
    if (args.kind !== "location_request" && args.button) lines.push([t("button", ctx), args.button]);
    if (args.kind === "list") lines.push([t("choices", ctx), clip((args.rows ?? []).map((r) => r.title).join(" | "), 300)]);
    if (args.kind === "cta_url" && args.url) lines.push([t("link", ctx), args.url]);
    if (args.footer) lines.push([t("footer", ctx), args.footer]);
    lines.push([t("note", ctx), args.kind === "location_request" ? t("tLocNote", ctx) : t("botPaused", ctx)]);
    return card(title, lines);
  },
  async execute(ctx, args) {
    const chat = await sendTarget(ctx, args.conversation);
    const built = await interactiveBody(args);
    if (!built.ok) return fail(BUILD_ERRORS[built.reason] ?? "That message does not fit WhatsApp's rules.");
    const [{ sendWaFreeform }, { logLine }] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/rich-bodies")]);
    const r = await sendWaFreeform({
      tenantId: ctx.tenantId,
      to: chat.buyerId,
      body: built.body,
      logText: logLine(args.kind, args.body),
      audit: "app.whatsapp_send_interactive",
      note: `Sent a WhatsApp ${args.kind} message.`,
    });
    return r.ok ? ok(T.sentOk[ctx.lang], { platform: "WA", kind: args.kind }) : fail(await sendFailure(ctx, r));
  },
});

// --- send_whatsapp_extra (G-70) ----------------------------------------------------------------------------------------------------------------

const extraSchema = z.object({
  conversation,
  kind: z.enum(["contact", "sticker", "reaction", "reply"]).describe("contact = a contact card (name and phone number, for example the shop's second number); sticker = a WebP picture as a sticker; reaction = an emoji on the customer's last message; reply = a text that quotes the customer's last message."),
  text: z.string().trim().max(1000).optional().describe("For reply: the text, in the customer's language."),
  emoji: z.string().trim().max(8).optional().describe("For reaction: ONE emoji, chosen by you from the customer's message (for example a thumbs up for a confirmation)."),
  contact_name: z.string().trim().max(100).optional().describe("For contact: the person's or business's name."),
  contact_phone: z.string().trim().max(30).optional().describe("For contact: the phone number with the country code."),
  media: z.string().trim().min(1).max(60).optional().describe("For sticker: the id of ONE attached WebP picture (up to 500 KB)."),
});

function stickerUrl(ctx: ToolCtx, media: string | undefined): string {
  if (!media) return refuse("Give media: the id of a WebP picture attached in this chat.");
  const att = ctx.attachments.find((x) => x.id === media);
  if (!att || att.kind !== "image") return refuse("media must be the id of a picture attached in this chat (a WebP file works as a sticker). Ask the owner to attach it.");
  return att.url;
}

export const send_whatsapp_extra = defineWrite({
  name: "send_whatsapp_extra",
  description:
    "Sends ONE WhatsApp customer a contact card (contact), a sticker (sticker), an emoji reaction to their last message (reaction) or a text that quotes their last message (reply). " +
    "conversation is the id from list_conversations (platform WA). Within 24 hours of the customer's last message only, never after STOP. A reaction does not stop the automatic replies; the others do. Phone numbers and links the owner did not write are removed.",
  schema: extraSchema,
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text", "contact_name", "contact_phone"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const lines = await toLine(ctx, args.conversation);
    const r = await import("@/lib/whatsapp/rich-bodies");
    if (args.kind === "contact") {
      const b = r.contactBody({ name: args.contact_name ?? "", phone: args.contact_phone ?? "" });
      if (!b.ok) refuse(BUILD_ERRORS[b.reason] ?? "That contact does not fit WhatsApp's rules.");
      lines.push([t("name", ctx), args.contact_name ?? ""], [t("phone", ctx), args.contact_phone ?? ""], [t("note", ctx), t("botPaused", ctx)]);
      return card(t("tContactTitle", ctx), lines);
    }
    if (args.kind === "sticker") {
      stickerUrl(ctx, args.media);
      lines.push([t("file", ctx), args.media ?? ""], [t("note", ctx), t("botPaused", ctx)]);
      return card(t("tStickerTitle", ctx), lines);
    }
    if (args.kind === "reaction") {
      if (!r.cleanEmoji(args.emoji)) refuse(BUILD_ERRORS.bad_emoji);
      lines.push([t("emoji", ctx), r.cleanEmoji(args.emoji) ?? ""], [t("note", ctx), t("tReactNote", ctx)]);
      return card(t("tReactTitle", ctx), lines);
    }
    if (!args.text) refuse("Write the reply text (text).");
    const chat = await sendTarget(ctx, args.conversation);
    const said = [...chat.lines].reverse().find((l) => l.from === "them");
    if (said) lines.push([t("quoting", ctx), clip(said.text, 160)]);
    lines.push([t("message", ctx), args.text ?? ""], [t("note", ctx), t("botPaused", ctx)]);
    return card(t("tReplyTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const chat = await sendTarget(ctx, args.conversation);
    const [core, rich] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/rich-bodies")]);
    if (args.kind === "sticker") {
      const r = await core.sendWaSticker({ tenantId: ctx.tenantId, to: chat.buyerId, url: stickerUrl(ctx, args.media) });
      return r.ok ? ok(T.sentOk[ctx.lang], { platform: "WA", kind: "sticker" }) : fail(await sendFailure(ctx, r));
    }
    let body: Record<string, unknown> | ((last: { messageId: string | null }) => Record<string, unknown> | null);
    let logText: string | null;
    let keepBot = false;
    if (args.kind === "contact") {
      const b = rich.contactBody({ name: args.contact_name ?? "", phone: args.contact_phone ?? "" });
      if (!b.ok) return fail(BUILD_ERRORS[b.reason] ?? "That contact does not fit WhatsApp's rules.");
      body = b.body;
      logText = rich.logLine("contact", args.contact_name ?? "");
    } else if (args.kind === "reaction") {
      const emoji = args.emoji ?? "";
      if (!rich.cleanEmoji(emoji)) return fail(BUILD_ERRORS.bad_emoji);
      body = (last) => (last.messageId ? (rich.reactionBody(last.messageId, emoji) as { ok: true; body: Record<string, unknown> }).body : null);
      logText = null;
      keepBot = true;
    } else {
      const text = args.text ?? "";
      if (!text) return fail("Write the reply text (text).");
      body = (last) => rich.withReplyContext({ type: "text", text: { body: text, preview_url: true } }, last.messageId);
      logText = text;
    }
    const r = await core.sendWaFreeform({ tenantId: ctx.tenantId, to: chat.buyerId, body, logText, keepBot, audit: `app.whatsapp_send_${args.kind}`, note: `Sent a WhatsApp ${args.kind}.` });
    return r.ok ? ok(T.sentOk[ctx.lang], { platform: "WA", kind: args.kind }) : fail(await sendFailure(ctx, r));
  },
});

// --- send_whatsapp_document (G-63) -------------------------------------------------------------------------------------------------------------

export const send_whatsapp_document = defineWrite({
  name: "send_whatsapp_document",
  description:
    "Sends ONE WhatsApp customer a PDF or text file the owner attached in this chat (a price list, a receipt), with an optional caption. media: the id of the attached document, for example \"a1\". filename: optional name the customer sees. " +
    "conversation is the id from list_conversations (platform WA). Within 24 hours of the customer's last message only, never after STOP; it cannot be unsent.",
  schema: z.object({
    conversation,
    media: z.string().trim().min(1).max(20).describe("The id of ONE attached PDF or text document, for example a1."),
    caption: z.string().trim().max(1024).optional(),
    filename: z.string().trim().max(240).optional(),
  }),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["caption"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const att = ctx.attachments.find((x) => x.id === args.media);
    if (!att || att.kind !== "document") refuse("media must be the id of a PDF or text document attached in this chat (for example a1). Ask the owner to attach the file.");
    const lines = await toLine(ctx, args.conversation);
    lines.push([t("file", ctx), clip(args.filename || att?.name || "", 100)]);
    if (args.caption) lines.push([t("caption", ctx), clip(args.caption, 200)]);
    lines.push([t("note", ctx), t("botPaused", ctx)]);
    return card(t("tDocTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const att = ctx.attachments.find((x) => x.id === args.media);
    if (!att || att.kind !== "document") return fail("media must be the id of a PDF or text document attached in this chat.");
    const chat = await sendTarget(ctx, args.conversation);
    const { sendWaDocument } = await import("@/lib/whatsapp/send-core");
    const r = await sendWaDocument({ tenantId: ctx.tenantId, to: chat.buyerId, url: att.url, caption: args.caption, filename: args.filename || att.name });
    return r.ok ? ok(T.sentOk[ctx.lang], { platform: "WA", kind: "document" }) : fail(await sendFailure(ctx, r));
  },
});

// --- send_voice_note (G-63) --------------------------------------------------------------------------------------------------------------------

const VOICE_MAX = 600;
/** The voice note's cost did not fit in the voice's part of the AI allowance, nor in the top-up balance. */
export const VOICE_ALLOWANCE_USED =
  "The part of the AI allowance that AI voice may use is used up and the top-up balance does not cover it, so no AI voice can be made now. Tell the person they can buy or renew an AI plan or top up their balance, or send the text as a normal message instead; do not retry.";

export const send_voice_note = defineWrite({
  name: "send_voice_note",
  description:
    "Sends ONE WhatsApp customer a spoken message: the text is read aloud by an AI voice and sent as a WhatsApp audio message (the customer sees it is an audio message; the voice is AI-made, so never pass it off as the owner's own voice). " +
    "text: up to 600 characters, written the way it should be spoken. language: ckb (Sorani Kurdish, the default), ar or en. When no voice is available the tool says so; then send the text as a normal message. " +
    "conversation is the id from list_conversations (platform WA). Within 24 hours of the customer's last message only, never after STOP; it cannot be unsent.",
  schema: z.object({
    conversation,
    text: z.string().trim().min(1).max(VOICE_MAX).describe("The words to speak, in the customer's language."),
    language: z.enum(["ckb", "ar", "en"]).optional().describe("The language of the text. Default ckb."),
    gender: z.enum(["male", "female"]).optional().describe("The voice. Default male."),
  }),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const lines = await toLine(ctx, args.conversation);
    lines.push([t("message", ctx), args.text], [t("language", ctx), args.language ?? "ckb"], [t("note", ctx), `${t("tVoiceNote", ctx)} ${t("botPaused", ctx)}`]);
    return card(t("tVoiceTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const chat = await sendTarget(ctx, args.conversation);
    const [{ speak, SpeechUnavailable }, core, more] = await Promise.all([import("@/lib/voice/tts"), import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return fail((await waErrors(ctx)).notConnected);
    // The voice is paid per character: it comes out of the workspace's AI allowance (then its top-up balance) BEFORE it is made, on every
    // plan, and goes back when no voice came out. A workspace whose allowance and balance cannot cover it is refused, so it is never free.
    const [{ chargeAllowance, refundAllowance }, { speechUsd }] = await Promise.all([import("@/lib/ai/render-spend"), import("@/lib/billing/economics")]);
    const costUsd = speechUsd(Array.from(args.text).length);
    const charge = await chargeAllowance(ctx.tenantId, costUsd);
    if (!charge.ok) return fail(VOICE_ALLOWANCE_USED);
    let speech;
    try {
      // WhatsApp takes MP3, AAC, AMR, M4A and Opus-in-Ogg, not the WAV that Google's voice gives (there is no converter on the server).
      speech = await speak({ tenantId: ctx.tenantId, text: args.text, lang: args.language ?? "ckb", gender: args.gender ?? "male", mp3: true });
    } catch (e) {
      await refundAllowance(ctx.tenantId, costUsd);
      if (e instanceof SpeechUnavailable) return fail("The AI voice is not available for this right now. Send the text as a normal message instead.");
      throw e;
    }
    const up = await more.uploadWaMedia(store.waPhoneNumberId, store.acc.token, { bytes: new Uint8Array(speech.audio), mime: "audio/mpeg", name: "voice.mp3" });
    if (!up.ok) return fail((await waErrors(ctx)).failed(up.error));
    const { audioByIdBody, logLine } = await import("@/lib/whatsapp/rich-bodies");
    const r = await core.sendWaFreeform({
      tenantId: ctx.tenantId,
      to: chat.buyerId,
      body: audioByIdBody(up.id, false),
      logText: logLine("audio", args.text),
      audit: "app.whatsapp_send_voice",
      note: "Sent a WhatsApp voice note (AI voice).",
    });
    return r.ok ? ok(T.sentOk[ctx.lang], { platform: "WA", kind: "audio" }) : fail(await sendFailure(ctx, r));
  },
});

// --- set_chat_bot -------------------------------------------------------------------------------------------------------------------------------

export const set_chat_bot = defineWrite({
  name: "set_chat_bot",
  description:
    "Turns the automatic replies back on (on true) or keeps them out (on false) in ONE WhatsApp customer's chat. After the owner answers a chat by hand the bot rests there for 30 minutes and comes back by itself; use this when the owner wants it back at once, or wants to handle that customer alone. " +
    "With on true the bot also answers the customer's last question now if it was left unanswered. conversation is the id from list_conversations (platform WA). It does not change the shop's automatic replies as a whole: if those are off, the bot stays silent here too.",
  schema: z.object({ conversation, on: z.boolean() }),
  kinds: ["shop"],
  permission: "engage",
  risk: "standing",
  riskFor: (args) => ((args as { on?: boolean }).on === false ? "low" : "standing"),
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const { readWaChat } = await import("./reads-wa-live");
    const one = await readWaChat(ctx.tenantId, args.conversation);
    if (!one.connected) return refuse("WhatsApp is not connected for this shop. The person has to connect it on the WhatsApp screen.");
    if (!one.found) return refuse(`WhatsApp conversation "${args.conversation.slice(0, 80)}" was not found among this shop's chats of the last 30 days. Use an id from list_conversations with platform WA.`);
    return card(t(args.on ? "tBotOnTitle" : "tBotOffTitle", ctx), [
      [t("to", ctx), clip(one.chat.name ?? "", 60) || t("customer", ctx)],
      [t("note", ctx), t(args.on ? "tBotOnNote" : "tBotOffNote", ctx)],
    ]);
  },
  async execute(ctx, args) {
    const { readWaChat, waStoreOf } = await import("./reads-wa-live");
    const [one, store] = await Promise.all([readWaChat(ctx.tenantId, args.conversation), waStoreOf(ctx.tenantId)]);
    if (!one.connected || !one.found || !store) return fail("That WhatsApp conversation was not found.");
    const { pauseThread, resumeThread } = await import("@/lib/shop/pause");
    const { db } = await import("@/lib/db");
    const buyer = one.chat.buyerId;
    let answered = false;
    if (args.on) {
      await resumeThread(ctx.tenantId, "WHATSAPP", buyer);
      const { answerMissed } = await import("@/lib/shop/missed");
      // The lookup takes only a message the pause left; one the owner answered since is not the newest any more, or the pause is newer.
      const after = one.chat.pausedAt ? new Date(one.chat.pausedAt) : null;
      if (after) answered = await answerMissed(store.id, buyer, after).catch(() => false);
    } else await pauseThread(ctx.tenantId, "WHATSAPP", buyer, { forGood: true });
    const s = await db.store.findUnique({ where: { id: store.id }, select: { automationEnabled: true, rulesOnly: true } });
    await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action: args.on ? "app.whatsapp_bot_on" : "app.whatsapp_bot_off", reasoning: `Turned the bot ${args.on ? "on" : "off"} in one WhatsApp chat.`, metadata: {} } }).catch(() => undefined);
    const off = args.on && !s?.automationEnabled;
    return ok(
      args.on ? `The bot is on in this chat.${answered ? " The customer's waiting message was taken up." : ""}${off ? " But the shop's automatic replies are switched off, so it stays silent until they are on." : s?.rulesOnly ? " In this shop only your rules answer." : ""}` : "The bot stays out of this chat until it is turned on again.",
      { platform: "WA", bot: args.on, shop_replies_on: s?.rulesOnly && s.automationEnabled ? "only your rules answer" : (s?.automationEnabled ?? false) },
    );
  },
});

// --- block_whatsapp_user (G-70) ----------------------------------------------------------------------------------------------------------------

export const block_whatsapp_user = defineWrite({
  name: "block_whatsapp_user",
  description:
    "Blocks (action block, the default) or unblocks (unblock) ONE WhatsApp customer. A blocked person cannot write to the shop and the shop cannot write to them. WhatsApp allows a block only for a person who wrote to the shop within the last 24 hours. " +
    "conversation is the id from list_conversations (platform WA). Use it only when the owner asks, for abuse or spam. Over /mcp it takes two steps: the first call (without confirm_token) blocks nothing and returns a confirm_token; show the user, and only after a clear yes call again with the same arguments plus that confirm_token.",
  schema: z.object({ conversation, action: z.enum(["block", "unblock"]).optional(), confirm_token: confirmTokenArg }),
  kinds: ["shop"],
  permission: "engage",
  risk: "destructive",
  riskFor: (args) => ((args as { action?: string }).action === "unblock" ? "standing" : "destructive"),
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const { readWaChat } = await import("./reads-wa-live");
    const { windowOpen } = await import("./reads-wa-shape");
    const one = await readWaChat(ctx.tenantId, args.conversation);
    if (!one.connected) refuse("WhatsApp is not connected for this shop. The person has to connect it on the WhatsApp screen.");
    if (!one.connected || !one.found) return refuse(`WhatsApp conversation "${args.conversation.slice(0, 80)}" was not found among this shop's chats of the last 30 days. Use an id from list_conversations with platform WA.`);
    const unblock = args.action === "unblock";
    if (!unblock && !windowOpen(one.chat, Date.now())) refuse("WhatsApp lets a business block only a person who wrote within the last 24 hours, and this customer did not.");
    const name = clip(one.chat.name ?? "", 60) || t("customer", ctx);
    requireConfirm(ctx, "block_whatsapp_user", args, `this would ${unblock ? "unblock" : "block"} the WhatsApp customer "${name}".`);
    return card(unblock ? t("tUnblockTitle", ctx) : t("tBlockTitle", ctx), [[t("to", ctx), name], ...(unblock ? [] : ([[t("note", ctx), t("tBlockNote", ctx)]] as [string, string][]))]);
  },
  async execute(ctx, args) {
    const { readWaChat } = await import("./reads-wa-live");
    const one = await readWaChat(ctx.tenantId, args.conversation);
    if (!one.connected || !one.found) return fail("That WhatsApp conversation was not found.");
    const [core, more, { isBsuid }] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api"), import("@/lib/whatsapp/ids")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return fail((await waErrors(ctx)).notConnected);
    const unblock = args.action === "unblock";
    const buyer = one.chat.buyerId;
    const r = await more.setBlocked(store.waPhoneNumberId, store.acc.token, isBsuid(buyer) ? { userId: buyer } : { phone: buyer }, !unblock);
    if (!r.ok) return fail((await waErrors(ctx)).failed(r.error));
    const { db } = await import("@/lib/db");
    await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action: unblock ? "app.whatsapp_unblock" : "app.whatsapp_block", reasoning: `${unblock ? "Unblocked" : "Blocked"} a WhatsApp customer.`, metadata: {} } }).catch(() => undefined);
    return ok(unblock ? "Unblocked." : "Blocked.", { platform: "WA", blocked: !unblock });
  },
});

// --- create_whatsapp_qr (G-68) -----------------------------------------------------------------------------------------------------------------

export const create_whatsapp_qr = defineWrite({
  name: "create_whatsapp_qr",
  description:
    "Makes a QR code and a short wa.me link that open a WhatsApp chat with the shop's number and a ready-typed message (up to 140 characters, for example the name of a product), for a poster, a package or a bio. " +
    "format: PNG (default) or SVG. It sends nothing to anyone; the answer holds the link and the picture address to give to the owner. A number has at most 2,000 codes.",
  schema: z.object({ message: z.string().trim().min(1).max(140).describe("The message the customer's chat starts with."), format: z.enum(["PNG", "SVG"]).optional() }),
  kinds: ["shop"],
  permission: "configure",
  risk: "low",
  textFields: ["message"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const { waStoreOf } = await import("@/lib/whatsapp/send-core");
    if (!(await waStoreOf(ctx.tenantId))) refuse((await waErrors(ctx)).notConnected);
    return card(t("tQrTitle", ctx), [[t("message", ctx), args.message], [t("note", ctx), t("tQrNote", ctx)]]);
  },
  async execute(ctx, args) {
    const [core, more] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return fail((await waErrors(ctx)).notConnected);
    const r = await more.createMessageQr(store.waPhoneNumberId, store.acc.token, args.message, args.format ?? "PNG");
    if (!r.ok) return fail((await waErrors(ctx)).failed(r.error));
    return ok(`${r.link}${r.imageUrl ? `\n${r.imageUrl}` : ""}`, { link: r.link, image_url: r.imageUrl, code: r.code });
  },
});

// --- set_whatsapp_profile / get_whatsapp_profile (G-68) ----------------------------------------------------------------------------------------

const COEXISTENCE_NOTE =
  "This number stays on the WhatsApp Business app, and Meta does not let the business profile be read or changed through the API for such a number. The owner edits it in the WhatsApp Business app on their phone (Settings, Business tools, Profile).";

const PROFILE_ERRORS: Record<string, string> = {
  about: "about must be 1 to 139 characters.",
  address: "address must be at most 256 characters.",
  description: "description must be at most 512 characters.",
  email: "email must be a valid address of at most 128 characters.",
  websites: "websites: at most 2 addresses starting with http:// or https://.",
  vertical: "category is not one of WhatsApp's business categories.",
  nothing: "Give at least one thing to change.",
};

const profileSchema = z.object({
  about: z.string().trim().max(139).optional().describe("The short status line, 1 to 139 characters."),
  address: z.string().trim().max(256).optional(),
  description: z.string().trim().max(512).optional(),
  email: z.string().trim().max(128).optional(),
  websites: z.array(z.string().trim().max(256)).max(2).optional().describe("Up to 2 addresses starting with https://."),
  vertical: z.string().trim().max(40).optional().describe("WhatsApp's business category: RETAIL, APPAREL, BEAUTY, RESTAURANT, GROCERY, AUTO, HEALTH, EDU, PROF_SERVICES, TRAVEL, HOTEL, ENTERTAIN, EVENT_PLAN, FINANCE, NONPROFIT, GOVT or OTHER."),
});

export const set_whatsapp_profile = defineWrite({
  name: "set_whatsapp_profile",
  description:
    "Changes the public business profile of the shop's WhatsApp number: about, address, description, email, up to 2 websites and the business category. Only the fields you give change; an empty email, websites list or category clears it. It is public, so show the exact text first unless the owner gave it. " +
    "Not available on a number that stays on the WhatsApp Business app (the owner edits it there): the tool says so.",
  schema: profileSchema,
  kinds: ["shop"],
  permission: "configure",
  risk: "public",
  textFields: ["about", "address", "description", "email", "websites"],
  label: (lang) => LABEL[lang],
  async card(ctx, args) {
    const [core, more] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) refuse((await waErrors(ctx)).notConnected);
    if (store?.coexistence) refuse(COEXISTENCE_NOTE);
    if ([args.about, args.description].some((x) => !!x && looksCut(x))) refuse(CUT_TEXT);
    const change = more.profileChange(args);
    if (!change.ok) refuse(PROFILE_ERRORS[change.reason] ?? "That profile change does not fit WhatsApp's rules.");
    const lines: [string, string][] = [];
    if (args.about !== undefined) lines.push([t("about", ctx), args.about]);
    if (args.address !== undefined) lines.push([t("address", ctx), args.address || "-"]);
    if (args.description !== undefined) lines.push([t("description", ctx), clip(args.description || "-", 300)]);
    if (args.email !== undefined) lines.push([t("email", ctx), args.email || "-"]);
    if (args.websites !== undefined) lines.push([t("websites", ctx), args.websites.join(" | ") || "-"]);
    if (args.vertical !== undefined) lines.push([t("category", ctx), args.vertical || "-"]);
    lines.push([t("note", ctx), t("tProfileNote", ctx)]);
    return card(t("tProfileTitle", ctx), lines);
  },
  async execute(ctx, args) {
    const [core, more] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return fail((await waErrors(ctx)).notConnected);
    if (store.coexistence) return fail(COEXISTENCE_NOTE);
    const change = more.profileChange(args);
    if (!change.ok) return fail(PROFILE_ERRORS[change.reason] ?? "That profile change does not fit WhatsApp's rules.");
    const r = await more.updateBusinessProfile(store.waPhoneNumberId, store.acc.token, change.body);
    if (!r.ok) return fail((await waErrors(ctx)).failed(r.error));
    const { db } = await import("@/lib/db");
    await db.auditLog.create({ data: { tenantId: ctx.tenantId, actor: "USER", action: "app.whatsapp_profile", reasoning: "Changed the WhatsApp business profile.", metadata: { fields: Object.keys(change.body) } } }).catch(() => undefined);
    return ok("The WhatsApp business profile was updated.", { changed: Object.keys(change.body) });
  },
});

export const get_whatsapp_profile = defineRead({
  name: "get_whatsapp_profile",
  description: "Reads the public business profile of the shop's WhatsApp number: about, address, description, email, websites and category. Not available on a number that stays on the WhatsApp Business app (the answer says so). Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    const [core, more] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return refuse((await waErrors(ctx)).notConnected);
    if (store.coexistence) return res({ available: false, reason: "coexistence" }, COEXISTENCE_NOTE);
    const r = await more.getBusinessProfile(store.waPhoneNumberId, store.acc.token);
    if (!r.ok) return res({ available: false, error: clip(r.error, 200) }, "WhatsApp did not give the profile.");
    // The description whole: a change writes the complete text back.
    const { description } = r.profile as { description?: unknown };
    return res({ available: true, ...r.profile, ...(typeof description === "string" ? { description: whole(description) } : {}) }, "The profile as customers see it.");
  },
});

// --- get_whatsapp_health (G-69) ----------------------------------------------------------------------------------------------------------------

/** What the owner should hear about the number's state, in plain English for the AI app (it words it in the owner's language). */
export function healthWarnings(h: { quality: string; tier: string; nameStatus: string; status: string }): string[] {
  const out: string[] = [];
  if (h.quality === "RED") out.push("Quality is RED: many customers blocked or reported the number. Sending can be limited. Stop unsolicited or repeated messages and answer only people who wrote first.");
  else if (h.quality === "YELLOW") out.push("Quality is YELLOW: customers are reacting badly to some messages. Slow down and check what is being sent.");
  if (h.status && !["CONNECTED", "UNKNOWN"].includes(h.status)) out.push(`The number's status is ${h.status}: it may not be sending or receiving normally.`);
  if (h.nameStatus && !["APPROVED", "AVAILABLE_WITHOUT_REVIEW", "UNKNOWN"].includes(h.nameStatus)) out.push(`The display name status is ${h.nameStatus}: the name may not be shown to customers yet.`);
  if (h.tier === "TIER_250") out.push("The messaging limit is the lowest (250 customers a day to start a chat with). It grows when quality stays good.");
  return out;
}

export const get_whatsapp_health = defineRead({
  name: "get_whatsapp_health",
  description:
    "Reads the health of the shop's WhatsApp number: the quality rating (GREEN, YELLOW, RED), the daily limit of new conversations (messaging tier), the display name's review status, the connection status, and plain warnings when something needs attention. " +
    "Use it when the owner asks whether the number is safe, why messages are not going, or before sending to many customers. Read only.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx): Promise<ReadResult> {
    const [core, more] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return refuse((await waErrors(ctx)).notConnected);
    const r = await more.phoneHealth(store.waPhoneNumberId, store.acc.token);
    if (!r.ok) return res({ available: false, error: clip(r.error, 200) }, "WhatsApp did not give the number's health.");
    const warnings = healthWarnings(r.health);
    return res({ available: true, ...r.health, runs_on_business_app: store.coexistence, warnings }, warnings.length ? `${warnings.length} thing(s) need attention.` : "The number looks healthy.");
  },
});

// --- get_whatsapp_analytics (G-69) -------------------------------------------------------------------------------------------------------------

export const get_whatsapp_analytics = defineRead({
  name: "get_whatsapp_analytics",
  description:
    "Reads how much WhatsApp traffic the shop's number had and what WhatsApp billed: messages sent and delivered per day (kind messages), and cost and volume per day and category (kind cost), or both. days: 1 to 90, default 7 (up to today). " +
    "Cost numbers come from WhatsApp, are approximate and can differ from the invoice. Read only; it changes nothing.",
  schema: z.object({ days: z.number().int().min(1).max(90).optional(), kind: z.enum(["messages", "cost", "both"]).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx, args): Promise<ReadResult> {
    const [core, more] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/more-api")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return refuse((await waErrors(ctx)).notConnected);
    const days = args.days ?? 7;
    const kind = args.kind ?? "both";
    const end = Math.floor(Date.now() / 1000);
    const start = end - days * 86_400;
    const out: Record<string, unknown> = { days };
    if (kind !== "cost") {
      const m = await more.messagingAnalytics(store.waBusinessId, store.acc.token, start, end);
      if (m.ok) {
        out.messages = { sent: m.points.reduce((s, p) => s + p.sent, 0), delivered: m.points.reduce((s, p) => s + p.delivered, 0), per_day: m.points.map((p) => ({ day: new Date(p.start * 1000).toISOString().slice(0, 10), sent: p.sent, delivered: p.delivered })) };
      } else out.messages_error = clip(m.error, 200);
    }
    if (kind !== "messages") {
      const c = await more.pricingAnalytics(store.waBusinessId, store.acc.token, start, end);
      if (c.ok) {
        const byCategory: Record<string, { volume: number; cost: number }> = {};
        for (const p of c.points) {
          const k = p.pricingCategory || "UNKNOWN";
          byCategory[k] = { volume: (byCategory[k]?.volume ?? 0) + p.volume, cost: Math.round(((byCategory[k]?.cost ?? 0) + p.cost) * 10_000) / 10_000 };
        }
        out.billing = { by_category: byCategory, total_cost: Math.round(c.points.reduce((s, p) => s + p.cost, 0) * 10_000) / 10_000 };
      } else out.billing_error = clip(c.error, 200);
    }
    return res(out, "Approximate figures from WhatsApp.");
  },
});

// --- get_message_status (G-66, G-67) -----------------------------------------------------------------------------------------------------------

export const get_message_status = defineRead({
  name: "get_message_status",
  description:
    "Shows what WhatsApp reported about the messages the shop sent: sent, delivered, read or failed (with WhatsApp's reason), whether it was billed, and a customer's emoji reaction. " +
    "With conversation (the id from list_conversations, platform WA): the last messages sent to that customer. Without it: the shop's recent failed messages. Use it when the owner asks whether a customer read their message or why one did not arrive. Read only.",
  schema: z.object({ conversation: z.string().trim().min(1).max(200).optional(), limit: z.number().int().min(1).max(30).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => T.reading[lang],
  async run(ctx, args): Promise<ReadResult> {
    const [core, state] = await Promise.all([import("@/lib/whatsapp/send-core"), import("@/lib/whatsapp/status")]);
    const store = await core.waStoreOf(ctx.tenantId);
    if (!store) return refuse((await waErrors(ctx)).notConnected);
    let to: string | undefined;
    if (args.conversation) {
      const { readWaChat } = await import("./reads-wa-live");
      const one = await readWaChat(ctx.tenantId, args.conversation);
      if (!one.connected || !one.found) return refuse(`WhatsApp conversation "${args.conversation.slice(0, 80)}" was not found. Use an id from list_conversations with platform WA.`);
      to = one.chat.buyerId;
    }
    const r = await state.messageStates(store.id, { to, limit: args.limit });
    const note = r.active ? "Status of each message as WhatsApp reported it. A message with no report yet shows sent." : "Delivery tracking is not active yet: only failures reported by the send itself are known, so every message shows sent.";
    return res({ tracking_active: r.active, messages: r.items }, note);
  },
});

export const MORE_WA_TOOLS: ChatTool[] = [
  send_whatsapp_interactive,
  send_whatsapp_extra,
  send_whatsapp_document,
  send_voice_note,
  set_chat_bot,
  block_whatsapp_user,
  create_whatsapp_qr,
  set_whatsapp_profile,
  get_whatsapp_profile,
  get_whatsapp_health,
  get_whatsapp_analytics,
  get_message_status,
];
