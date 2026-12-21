// Telegram Bot API wrappers beyond api.ts: chat reading, sending, editing, moderation of own
// messages. Every function returns TgResult and never throws. Lengths are checked BEFORE the
// network call and text is never cut: a too-long text is a local error, not a silent trim.
// The token is only a parameter; local errors never contain it.
import { tgCall, type TgErr, type TgResult } from "./api";

function local(description: string): TgErr {
  return { ok: false, status: 0, code: 0, description };
}

const sid = (v: unknown): string => String(v);

// message_id must be a JSON integer; ids travel as strings elsewhere.
function msgNum(id: string): number | null {
  return /^\d{1,15}$/.test(id) ? Number(id) : null;
}

// ---------- limits (https://core.telegram.org/bots/api) ----------
export const TG_TEXT_MAX = 4096;
export const TG_CAPTION_MAX = 1024;
export const TG_POLL_QUESTION_MAX = 300;
export const TG_POLL_OPTION_MAX = 100; // re-check on a real bot before shipping
export const TG_POLL_EXPLANATION_MAX = 200;

// ---------- reactions: ReactionTypeEmoji list ----------
// Telegram sends and accepts these without the emoji variation selector (U+FE0F); input is
// normalised by dropping it, and the stripped form is what goes on the wire.
export const TG_REACTIONS: readonly string[] = [
  "👍", "👎", "❤", "🔥", "🥰", "👏", "😁", "🤔", "🤯", "😱", "🤬", "😢", "🎉", "🤩", "🤮", "💩",
  "🙏", "👌", "🕊", "🤡", "🥱", "🥴", "😍", "🐳", "❤‍🔥", "🌚", "🌭", "💯", "🤣", "⚡", "🍌", "🏆",
  "💔", "🤨", "😐", "🍓", "🍾", "💋", "🖕", "😈", "😴", "😭", "🤓", "👻", "👨‍💻", "👀", "🎃", "🙈",
  "😇", "😨", "🤝", "✍", "🤗", "🫡", "🎅", "🎄", "☃", "💅", "🤪", "🗿", "🆒", "💘", "🙉", "🦄",
  "😘", "💊", "🙊", "😎", "👾", "🤷‍♂", "🤷", "🤷‍♀", "😡",
];
const stripVs = (s: string) => s.replace(/\uFE0F/g, "");
const REACTION_SET = new Set(TG_REACTIONS.map(stripVs));

// ---------- chat info ----------
export async function getChat(
  token: string,
  chatId: string,
): Promise<TgResult<{ id: string; type: string; title: string | null; username: string | null }>> {
  const r = await tgCall<{ id: number | string; type: string; title?: string; username?: string }>(
    token,
    "getChat",
    { chat_id: chatId },
  );
  if (!r.ok) return r;
  return {
    ok: true,
    result: {
      id: sid(r.result.id),
      type: r.result.type,
      title: r.result.title ?? null,
      username: r.result.username ?? null,
    },
  };
}

export type TgMemberRights = {
  status: string;
  canPost: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPin: boolean;
};

export async function getChatMember(
  token: string,
  chatId: string,
  userId: string,
): Promise<TgResult<TgMemberRights>> {
  const r = await tgCall<{
    status: string;
    can_post_messages?: boolean;
    can_edit_messages?: boolean;
    can_delete_messages?: boolean;
    can_pin_messages?: boolean;
  }>(token, "getChatMember", { chat_id: chatId, user_id: Number(userId) });
  if (!r.ok) return r;
  const m = r.result;
  const creator = m.status === "creator";
  const admin = m.status === "administrator";
  return {
    ok: true,
    result: {
      status: m.status,
      // In a supergroup can_post_messages is absent: an admin may post there.
      canPost: creator || (admin && m.can_post_messages !== false),
      canEdit: creator || (admin && m.can_edit_messages === true),
      canDelete: creator || (admin && m.can_delete_messages === true),
      // In a channel pinning needs can_edit_messages; can_pin_messages is only sent for groups.
      canPin: creator || (admin && (m.can_pin_messages ?? m.can_edit_messages) === true),
    },
  };
}

export async function getChatMemberCount(token: string, chatId: string): Promise<TgResult<number>> {
  return tgCall<number>(token, "getChatMemberCount", { chat_id: chatId });
}

// Ids only: names of other admins are not needed and are not kept.
export async function getChatAdministrators(
  token: string,
  chatId: string,
): Promise<TgResult<string[]>> {
  const r = await tgCall<Array<{ user?: { id: number | string } }>>(token, "getChatAdministrators", {
    chat_id: chatId,
  });
  if (!r.ok) return r;
  return {
    ok: true,
    result: r.result.filter((a) => a.user?.id != null).map((a) => sid(a.user!.id)),
  };
}

// ---------- send ----------
export type SendOpts = {
  silent?: boolean;
  protect?: boolean;
  replyMarkup?: Record<string, unknown>;
  linkPreview?: boolean; // false turns the preview off
  businessConnectionId?: string;
};
export type Sent = { messageId: string; chatId: string };
type RawMessage = { message_id: number | string; chat?: { id: number | string } };

function common(chatId: string, o?: SendOpts): Record<string, unknown> {
  const b: Record<string, unknown> = { chat_id: chatId };
  if (o?.silent) b.disable_notification = true;
  if (o?.protect) b.protect_content = true;
  if (o?.replyMarkup) b.reply_markup = o.replyMarkup;
  if (o?.businessConnectionId) b.business_connection_id = o.businessConnectionId;
  return b;
}

function sent(m: RawMessage, chatId: string): Sent {
  return { messageId: sid(m.message_id), chatId: m.chat?.id != null ? sid(m.chat.id) : chatId };
}

async function sendOne(
  token: string,
  method: string,
  body: Record<string, unknown>,
  chatId: string,
): Promise<TgResult<Sent>> {
  const r = await tgCall<RawMessage>(token, method, body);
  if (!r.ok) return r;
  return { ok: true, result: sent(r.result, chatId) };
}

export function sendText(
  token: string,
  chatId: string,
  text: string,
  opts?: SendOpts,
): Promise<TgResult<Sent>> {
  if (!text.trim()) return Promise.resolve(local("empty text"));
  if (text.length > TG_TEXT_MAX) return Promise.resolve(local(`too long: text ${TG_TEXT_MAX}`));
  const b = common(chatId, opts);
  b.text = text;
  if (opts?.linkPreview === false) b.link_preview_options = { is_disabled: true };
  return sendOne(token, "sendMessage", b, chatId);
}

function mediaBody(
  chatId: string,
  field: string,
  url: string,
  caption: string | undefined,
  opts?: SendOpts,
): Record<string, unknown> | TgErr {
  if (!/^https:\/\//i.test(url)) return local("media url must be https");
  if (caption && caption.length > TG_CAPTION_MAX) {
    return local(`too long: caption ${TG_CAPTION_MAX}`);
  }
  const b = common(chatId, opts);
  b[field] = url;
  if (caption) b.caption = caption;
  return b;
}

export function sendPhotoUrl(
  token: string,
  chatId: string,
  url: string,
  caption?: string,
  opts?: SendOpts,
): Promise<TgResult<Sent>> {
  const b = mediaBody(chatId, "photo", url, caption, opts);
  if (isErr(b)) return Promise.resolve(b);
  return sendOne(token, "sendPhoto", b, chatId);
}

export function sendVideoUrl(
  token: string,
  chatId: string,
  url: string,
  caption?: string,
  opts?: SendOpts & { width?: number; height?: number; duration?: number },
): Promise<TgResult<Sent>> {
  const b = mediaBody(chatId, "video", url, caption, opts);
  if (isErr(b)) return Promise.resolve(b);
  b.supports_streaming = true;
  if (opts?.width) b.width = opts.width;
  if (opts?.height) b.height = opts.height;
  if (opts?.duration) b.duration = opts.duration;
  return sendOne(token, "sendVideo", b, chatId);
}

export function sendDocumentUrl(
  token: string,
  chatId: string,
  url: string,
  caption?: string,
  opts?: SendOpts,
): Promise<TgResult<Sent>> {
  const b = mediaBody(chatId, "document", url, caption, opts);
  if (isErr(b)) return Promise.resolve(b);
  return sendOne(token, "sendDocument", b, chatId);
}

export type AlbumItem = { type: "photo" | "video" | "document"; url: string };

export async function sendMediaGroupUrl(
  token: string,
  chatId: string,
  items: AlbumItem[],
  caption?: string,
  opts?: SendOpts,
): Promise<TgResult<{ messageIds: string[]; chatId: string }>> {
  if (items.length < 2 || items.length > 10) return local("album needs 2 to 10 items");
  if (caption && caption.length > TG_CAPTION_MAX) {
    return local(`too long: caption ${TG_CAPTION_MAX}`);
  }
  if (items.some((i) => !/^https:\/\//i.test(i.url))) return local("media url must be https");
  // Telegram: documents can only be grouped with documents.
  const docs = items.filter((i) => i.type === "document").length;
  if (docs > 0 && docs < items.length) return local("documents cannot be mixed with photos or videos");
  const b = common(chatId, opts);
  delete b.reply_markup; // sendMediaGroup takes no keyboard
  b.media = items.map((i, n) => ({
    type: i.type,
    media: i.url,
    ...(n === 0 && caption ? { caption } : {}),
  }));
  const r = await tgCall<RawMessage[]>(token, "sendMediaGroup", b);
  if (!r.ok) return r;
  return {
    ok: true,
    result: {
      messageIds: r.result.map((m) => sid(m.message_id)),
      chatId: r.result[0]?.chat?.id != null ? sid(r.result[0].chat!.id) : chatId,
    },
  };
}

export type PollInput = {
  question: string;
  options: string[];
  anonymous?: boolean;
  quiz?: boolean;
  correctOption?: number; // 0-based index into options
  explanation?: string;
  // Chat type from getChat; polls in channels are always anonymous.
  chatType?: string;
};

export async function sendPoll(
  token: string,
  chatId: string,
  p: PollInput,
  opts?: SendOpts,
): Promise<TgResult<Sent & { anonymous: boolean }>> {
  const q = p.question.trim();
  if (!q) return local("empty question");
  if (q.length > TG_POLL_QUESTION_MAX) return local(`too long: question ${TG_POLL_QUESTION_MAX}`);
  if (p.options.length < 2 || p.options.length > 12) return local("poll needs 2 to 12 options");
  for (const o of p.options) {
    if (!o.trim()) return local("empty option");
    if (o.length > TG_POLL_OPTION_MAX) return local(`too long: option ${TG_POLL_OPTION_MAX}`);
  }
  if (p.explanation && p.explanation.length > TG_POLL_EXPLANATION_MAX) {
    return local(`too long: explanation ${TG_POLL_EXPLANATION_MAX}`);
  }
  if (p.quiz) {
    const c = p.correctOption;
    if (c == null || !Number.isInteger(c) || c < 0 || c >= p.options.length) {
      return local("quiz needs a valid correct option");
    }
  }
  const anonymous = p.chatType === "channel" ? true : p.anonymous !== false;
  const b = common(chatId, opts);
  b.question = q;
  b.options = p.options.map((text) => ({ text }));
  b.is_anonymous = anonymous;
  if (p.quiz) {
    b.type = "quiz";
    b.correct_option_id = p.correctOption;
    if (p.explanation) b.explanation = p.explanation;
  }
  const r = await sendOne(token, "sendPoll", b, chatId);
  if (!r.ok) return r;
  return { ok: true, result: { ...r.result, anonymous } };
}

export function sendLocation(
  token: string,
  chatId: string,
  latitude: number,
  longitude: number,
  opts?: SendOpts,
): Promise<TgResult<Sent>> {
  if (!validLatLon(latitude, longitude)) return Promise.resolve(local("bad coordinates"));
  const b = common(chatId, opts);
  b.latitude = latitude;
  b.longitude = longitude;
  return sendOne(token, "sendLocation", b, chatId);
}

export function sendVenue(
  token: string,
  chatId: string,
  v: { latitude: number; longitude: number; title: string; address: string },
  opts?: SendOpts,
): Promise<TgResult<Sent>> {
  if (!validLatLon(v.latitude, v.longitude)) return Promise.resolve(local("bad coordinates"));
  if (!v.title.trim() || !v.address.trim()) return Promise.resolve(local("venue needs title and address"));
  const b = common(chatId, opts);
  b.latitude = v.latitude;
  b.longitude = v.longitude;
  b.title = v.title;
  b.address = v.address;
  return sendOne(token, "sendVenue", b, chatId);
}

export function sendContact(
  token: string,
  chatId: string,
  c: { phone: string; firstName: string; lastName?: string },
  opts?: SendOpts,
): Promise<TgResult<Sent>> {
  if (!c.phone.trim() || !c.firstName.trim()) return Promise.resolve(local("contact needs phone and name"));
  const b = common(chatId, opts);
  b.phone_number = c.phone;
  b.first_name = c.firstName;
  if (c.lastName) b.last_name = c.lastName;
  return sendOne(token, "sendContact", b, chatId);
}

function validLatLon(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
  );
}

// ---------- manage own messages ----------
type EditOpts = {
  replyMarkup?: Record<string, unknown>;
  linkPreview?: boolean;
  businessConnectionId?: string;
};

function editBody(chatId: string, messageId: string, o?: EditOpts): Record<string, unknown> | TgErr {
  const n = msgNum(messageId);
  if (n === null) return local("bad message id");
  const b: Record<string, unknown> = { chat_id: chatId, message_id: n };
  if (o?.replyMarkup) b.reply_markup = o.replyMarkup;
  if (o?.businessConnectionId) b.business_connection_id = o.businessConnectionId;
  return b;
}

// editMessage* answers with the Message (or true for inline messages): only success matters.
async function editCall(
  token: string,
  method: string,
  body: Record<string, unknown>,
): Promise<TgResult<true>> {
  const r = await tgCall<unknown>(token, method, body);
  if (!r.ok) return r;
  return { ok: true, result: true };
}

export function editText(
  token: string,
  chatId: string,
  messageId: string,
  text: string,
  opts?: EditOpts,
): Promise<TgResult<true>> {
  if (!text.trim()) return Promise.resolve(local("empty text"));
  if (text.length > TG_TEXT_MAX) return Promise.resolve(local(`too long: text ${TG_TEXT_MAX}`));
  const b = editBody(chatId, messageId, opts);
  if (isErr(b)) return Promise.resolve(b);
  b.text = text;
  if (opts?.linkPreview === false) b.link_preview_options = { is_disabled: true };
  return editCall(token, "editMessageText", b);
}

export function editCaption(
  token: string,
  chatId: string,
  messageId: string,
  caption: string,
  opts?: EditOpts,
): Promise<TgResult<true>> {
  if (caption.length > TG_CAPTION_MAX) {
    return Promise.resolve(local(`too long: caption ${TG_CAPTION_MAX}`));
  }
  const b = editBody(chatId, messageId, opts);
  if (isErr(b)) return Promise.resolve(b);
  b.caption = caption;
  return editCall(token, "editMessageCaption", b);
}

export function deleteMessage(
  token: string,
  chatId: string,
  messageId: string,
): Promise<TgResult<boolean>> {
  const n = msgNum(messageId);
  if (n === null) return Promise.resolve(local("bad message id"));
  return tgCall<boolean>(token, "deleteMessage", { chat_id: chatId, message_id: n });
}

export function deleteMessages(
  token: string,
  chatId: string,
  messageIds: string[],
): Promise<TgResult<boolean>> {
  if (messageIds.length < 1 || messageIds.length > 100) {
    return Promise.resolve(local("delete needs 1 to 100 messages"));
  }
  const nums = messageIds.map(msgNum);
  if (nums.some((n) => n === null)) return Promise.resolve(local("bad message id"));
  return tgCall<boolean>(token, "deleteMessages", { chat_id: chatId, message_ids: nums });
}

export function pinMessage(
  token: string,
  chatId: string,
  messageId: string,
  disableNotification = false,
): Promise<TgResult<boolean>> {
  const n = msgNum(messageId);
  if (n === null) return Promise.resolve(local("bad message id"));
  return tgCall<boolean>(token, "pinChatMessage", {
    chat_id: chatId,
    message_id: n,
    disable_notification: disableNotification,
  });
}

export function unpinMessage(
  token: string,
  chatId: string,
  messageId: string,
): Promise<TgResult<boolean>> {
  const n = msgNum(messageId);
  if (n === null) return Promise.resolve(local("bad message id"));
  return tgCall<boolean>(token, "unpinChatMessage", { chat_id: chatId, message_id: n });
}

export function unpinAll(token: string, chatId: string): Promise<TgResult<boolean>> {
  return tgCall<boolean>(token, "unpinAllChatMessages", { chat_id: chatId });
}

// emoji null clears the bot's reaction.
export function setReaction(
  token: string,
  chatId: string,
  messageId: string,
  emoji: string | null,
): Promise<TgResult<boolean>> {
  const n = msgNum(messageId);
  if (n === null) return Promise.resolve(local("bad message id"));
  let reaction: Array<{ type: "emoji"; emoji: string }> = [];
  if (emoji !== null) {
    const clean = stripVs(emoji);
    if (!REACTION_SET.has(clean)) return Promise.resolve(local("reaction not allowed"));
    reaction = [{ type: "emoji", emoji: clean }];
  }
  return tgCall<boolean>(token, "setMessageReaction", {
    chat_id: chatId,
    message_id: n,
    reaction,
  });
}

export function leaveChat(token: string, chatId: string): Promise<TgResult<boolean>> {
  return tgCall<boolean>(token, "leaveChat", { chat_id: chatId });
}

// Request bodies never carry an "ok" key, so this tells a local error from a body.
function isErr(b: Record<string, unknown> | TgErr): b is TgErr {
  return b.ok === false && typeof b.description === "string";
}
