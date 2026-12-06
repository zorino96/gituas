// send_message with a picture, a video or one of the account's own Instagram posts (G-6 for Instagram DM and Messenger, G-7 for WhatsApp).
// ONE definition for both front doors: the chat offers `sendMessageMedia` (a file attached in the chat, by its id) and /mcp runs the derived
// `mediaSendTool` through the shared `perform` (a file of the media library, by its id or address).
//
// The MCP tool `send_message` wraps the chat's text tool. When the AI app gives media_id, media_url or ig_post, the same call goes through this
// derived write tool instead: it has the shape the shared `perform` in writes.ts expects (a schema, a card that refuses what cannot work and an
// execute that does it), so the scope, the day's fences, request_id replay, the removal of links and phone numbers nobody typed and the audit row
// are the very same ones. The cores do the real checks and are never widened here: the stored file's type and size are read from storage before
// Meta or WhatsApp is called, the 24-hour window and STOP are checked inside, and only a conversation of this workspace is found.
import { z } from "zod";
import { defineWrite, ToolRefusal, type ToolCtx, type WriteTool } from "../types";

const platform = z.enum(["FB", "IG", "WA"]);

/** Is one of the three media arguments given? Then the call is a media send. */
export function wantsMedia(args: Record<string, unknown>): boolean {
  return ["media_id", "media_url", "ig_post"].some((k) => typeof args[k] === "string" && (args[k] as string).trim() !== "");
}

const WA_CAPTION_MAX = 1024;

function refuse(message: string): never {
  throw new ToolRefusal(message);
}
const clip = (text: string, max: number): string => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
};

/** The sentences that are about the arguments, not about the platform. English, for the AI app. */
const SAY = {
  both: "Give either media_id or media_url, not both.",
  igPostOnly: "ig_post is for Instagram only. For Messenger or WhatsApp send a picture or video with media_id or media_url.",
  igPostAndFile: "Give ig_post (one of the account's own Instagram posts) or a picture or video (media_id / media_url), not both.",
  buttons: "A picture or video cannot carry quick_replies. Send the buttons with a text message instead.",
  captionLong: `A WhatsApp caption can be at most ${WA_CAPTION_MAX} characters.`,
  sent: "Sent.",
  sentButText: "The picture or video was sent, but the text after it was not. Do not send the picture again.",
};

export const mediaSendTool: WriteTool = defineWrite({
  name: "send_message_media",
  description: "Internal: send_message with a picture, a video or an Instagram post card. Not offered as a tool of its own.",
  schema: z.object({
    platform,
    conversation: z.string().trim().min(1).max(200),
    text: z.string().trim().max(1000).optional(),
    mediaId: z.string().trim().max(60).optional(),
    url: z.string().trim().max(1000).optional(),
    igPost: z.string().trim().max(120).optional(),
    buttons: z.boolean().optional(),
  }),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text"],
  label: () => "Message",
  async card(ctx, args) {
    if (args.buttons) refuse(SAY.buttons);
    if (args.mediaId && args.url) refuse(SAY.both);
    if (args.igPost && (args.mediaId || args.url)) refuse(SAY.igPostAndFile);
    if (args.igPost && args.platform !== "IG") refuse(SAY.igPostOnly);
    if (args.platform === "WA") {
      if ([...(args.text ?? "")].length > WA_CAPTION_MAX) refuse(SAY.captionLong);
      const { whatsappMediaCard } = await import("@/lib/chat/tools/writes-wa");
      return whatsappMediaCard(ctx, { conversation: args.conversation, mediaId: args.mediaId, url: args.url, caption: args.text });
    }
    const { findConversation } = await import("@/lib/chat/tools/writes-new");
    const { conv } = await findConversation(ctx, args.platform, args.conversation);
    const { dict } = await import("@/lib/i18n");
    const lines = [
      { label: "Platform", value: dict("en").platform[args.platform] },
      { label: "To", value: conv.participantName || dict("en").platform[args.platform] },
      { label: "Message", value: args.igPost ? "One of the account's own Instagram posts, as a card" : "A picture or video" },
    ];
    if (args.text) lines.push({ label: "Text after it", value: clip(args.text, 200) });
    return { title: "Send a picture or video", lines };
  },
  async execute(ctx, args) {
    if (args.platform === "WA") {
      const { whatsappMediaSend } = await import("@/lib/chat/tools/writes-wa");
      const r = await whatsappMediaSend(ctx, { conversation: args.conversation, mediaId: args.mediaId, url: args.url, caption: args.text });
      return r.ok ? { ok: true, text: SAY.sent, data: { platform: "WA", kind: "media" } } : r;
    }
    const [{ findConversation }, { sendDmMedia }, { dmMediaCopy, dmMediaError }, { dict }, { sendMessageAction }] = await Promise.all([
      import("@/lib/chat/tools/writes-new"),
      import("@/lib/shop/dm-media-send"),
      import("@/lib/i18n/dm-media"),
      import("@/lib/i18n"),
      import("@/app/app/actions"),
    ]);
    const { recipient, accountId } = await findConversation(ctx, args.platform, args.conversation);
    const r = await sendDmMedia({ tenantId: ctx.tenantId, platform: args.platform, recipientId: recipient, mediaId: args.mediaId, url: args.url, igPostId: args.igPost, accountId });
    if (!r.ok) {
      const own: Record<string, string> = { no_media: "Give media_id, media_url or ig_post.", both: SAY.both, bad_url: "media_url must be a file uploaded to this workspace through get_upload_link.", ig_only: SAY.igPostOnly };
      return { ok: false, text: own[r.reason] ?? dmMediaError(r.reason, dmMediaCopy("en"), dict("en").errors.window24h, r.maxMb) };
    }
    // Neither platform takes a caption on an attachment: words go as a second message, after the media.
    if (args.text) {
      const t = await sendMessageAction(args.platform, recipient, args.text, accountId);
      if (!t.ok) return { ok: true, text: SAY.sentButText, data: { platform: args.platform, kind: r.kind, textSent: false } };
    }
    return { ok: true, text: SAY.sent, data: { platform: args.platform, kind: r.kind, ...(args.text ? { textSent: true } : {}) } };
  },
});

// --- the chat's face ------------------------------------------------------------------------------------------------------------

const WORKING = { ckb: "نامەکە ئامادە دەکەم…", ar: "أجهّز الرسالة…", en: "Preparing the message…" } as const;

/** The chat's arguments to the shared tool's: a file attached in the chat (its id, for example a1) becomes the address of that very file. */
function internal(ctx: ToolCtx, a: { platform: "FB" | "IG" | "WA"; conversation: string; text?: string; media?: string; igPost?: string }) {
  let url: string | undefined;
  if (a.media) {
    const att = ctx.attachments.find((x) => x.id === a.media);
    if (!att || att.kind === "document") refuse("media must be the id of a picture or video attached in this chat (for example a1). Ask the owner to attach the file.");
    url = att.url;
  }
  return { platform: a.platform, conversation: a.conversation, ...(a.text ? { text: a.text } : {}), ...(url ? { url } : {}), ...(a.igPost ? { igPost: a.igPost } : {}) };
}

export const sendMessageMedia: WriteTool = defineWrite({
  name: "send_message_media",
  description:
    "Send a picture or a video, or one of the account's own Instagram posts as a card, in an existing conversation (Messenger, Instagram DM or WhatsApp), with an optional text after it. " +
    "platform: FB, IG or WA. conversation: the id exactly as list_conversations gives it, with that item's platform. media: the id of ONE attached picture or video, for example \"a1\". igPost: the id of one of the account's own Instagram posts (Instagram only; give media or igPost, not both). " +
    "text: up to 1000 characters; Facebook and Instagram take no caption on a file, so the text goes as a second message; a WhatsApp caption is at most 1024 characters. " +
    "Meta and WhatsApp allow it only within 24 hours of the customer's last message, a customer who wrote STOP is never written to, and it cannot be unsent.",
  schema: z.object({
    platform,
    conversation: z.string().trim().min(1).max(200),
    text: z.string().trim().max(1000).optional(),
    media: z.string().trim().min(1).max(20).optional(),
    igPost: z.string().trim().max(120).optional(),
  }),
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text"],
  label: (lang) => WORKING[lang],
  card: (ctx, args) => mediaSendTool.card(ctx, internal(ctx, args)),
  execute: (ctx, args) => mediaSendTool.execute(ctx, internal(ctx, args)),
});
