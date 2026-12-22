// Pure Telegram Update -> event parser. No I/O, never throws on junk.
import { tapText } from "@/lib/shop/quick-replies";

export const TG_PHOTO = "[photo]";
export const TG_DOCUMENT = "[document]";
export const TG_AUDIO = "[audio]"; // exact text the pipeline expects for a voice note
export const TG_STICKER = "[sticker]";
export const TG_VIDEO = "[video]";
export const TG_LOCATION = "[location]";
export const TG_CONTACT = "[contact]";
export const TG_OTHER = "[message]";

export const TG_VIDEO_CAP = 20 * 1024 * 1024; // Telegram's own download limit for a bot
export const TG_VIDEO_BIG = "[video, too big to keep]";

export type TgMedia = { type: "image" | "document" | "video"; fileId: string; mime: string | null; name: string | null; size: number | null };

export type TgDmEvent = {
  kind: "dm";
  updateId: number;
  chatId: string;
  messageId: string; // "chatId:message_id" (Telegram ids are only unique per chat)
  senderName: string | null;
  handle: string | null;
  lang: string | null;
  text: string;
  payload: string | null;
  audioRef: string | null;
  media: TgMedia | null;
  callbackQueryId: string | null;
  startParam: string | null;
  tapMessageId?: string; // message_id of the message whose button was tapped (callbacks only)
};

/** The bot's own membership changed (my_chat_member). In a private chat "kicked" = the person blocked the bot, "member" = they unblocked it. */
export type TgMemberEvent = {
  kind: "member";
  updateId: number;
  chatId: string;
  chatKind: string; // private | group | supergroup | channel
  title: string | null;
  username: string | null;
  status: string;
  canPost: boolean;
  fromId: string | null;
};

/** A buyer edited a message in a private chat. */
export type TgEditEvent = { kind: "edit"; updateId: number; chatId: string; messageId: string; text: string };

export type TgEvent = TgDmEvent | TgMemberEvent | TgEditEvent;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const idStr = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string" && /^-?\d+$/.test(v)) return v;
  return null;
};

function whoOf(from: Rec): { senderName: string | null; handle: string | null; lang: string | null } {
  const name = [str(from.first_name), str(from.last_name)].filter(Boolean).join(" ").trim();
  const user = str(from.username);
  return { senderName: name || null, handle: user ? `@${user}` : null, lang: str(from.language_code) };
}

function largestPhoto(photos: unknown): Rec | null {
  if (!Array.isArray(photos)) return null;
  let best: Rec | null = null;
  let bestScore = -1;
  for (const p of photos) {
    const r = rec(p);
    if (!r || !str(r.file_id)) continue;
    const score = num(r.file_size) ?? (num(r.width) ?? 0) * (num(r.height) ?? 0);
    if (score >= bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

/** Readable text for the kinds that carry none (sticker, location, contact). Brackets and control characters are dropped so a name cannot fake our own markers. */
const clean = (v: string | null, max: number): string => (v ?? "").replace(/[\x00-\x1f\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function dataText(m: Rec): string | null {
  const sticker = rec(m.sticker);
  if (sticker) {
    const e = clean(str(sticker.emoji), 8);
    return e ? `${TG_STICKER.slice(0, -1)} ${e}]` : TG_STICKER;
  }
  const loc = rec(m.location);
  const lat = num(loc?.latitude);
  const lng = num(loc?.longitude);
  if (loc && lat !== null && lng !== null) return `${TG_LOCATION.slice(0, -1)} ${lat},${lng}] https://maps.google.com/?q=${lat},${lng}`;
  const contact = rec(m.contact);
  if (contact) {
    const name = clean([str(contact.first_name), str(contact.last_name)].filter(Boolean).join(" "), 80);
    const phone = clean(str(contact.phone_number), 24).replace(/[^\d+]/g, "");
    const body = [name, phone].filter(Boolean).join(" ");
    return body ? `${TG_CONTACT.slice(0, -1)} ${body}]` : TG_CONTACT;
  }
  return null;
}

function parseMessage(updateId: number, m: Rec): TgDmEvent | null {
  const chat = rec(m.chat);
  const from = rec(m.from);
  if (!chat || !from || chat.type !== "private" || from.is_bot === true) return null;
  const chatId = idStr(chat.id);
  const mid = idStr(m.message_id);
  if (!chatId || !mid) return null;

  let text = str(m.text) ?? str(m.caption) ?? "";
  let audioRef: string | null = null;
  let media: TgMedia | null = null;
  let startParam: string | null = null;

  const voice = rec(m.voice) ?? rec(m.audio);
  const photo = largestPhoto(m.photo);
  const doc = rec(m.document);
  const video = rec(m.video) ?? rec(m.video_note) ?? rec(m.animation);
  if (voice && str(voice.file_id)) {
    audioRef = `tg-file:${str(voice.file_id)}`;
    text = TG_AUDIO;
  } else if (photo) {
    media = { type: "image", fileId: str(photo.file_id)!, mime: "image/jpeg", name: null, size: num(photo.file_size) };
    if (!text) text = TG_PHOTO;
  } else if (doc && str(doc.file_id)) {
    media = { type: "document", fileId: str(doc.file_id)!, mime: str(doc.mime_type), name: str(doc.file_name), size: num(doc.file_size) };
    if (!text) text = TG_DOCUMENT;
  } else if (video && str(video.file_id)) {
    const size = num(video.file_size);
    // A video over Telegram's 20 MB download limit cannot be fetched: the row says so instead of promising a file.
    if (size !== null && size > TG_VIDEO_CAP) {
      if (!text) text = TG_VIDEO_BIG;
    } else {
      media = { type: "video", fileId: str(video.file_id)!, mime: str(video.mime_type) ?? "video/mp4", name: str(video.file_name), size };
      if (!text) text = TG_VIDEO;
    }
  } else if (!text) {
    text = dataText(m) ?? (m.video || m.video_note || m.animation ? TG_VIDEO : TG_OTHER);
  }

  // "/start", "/start abc_1", "/start@MyBot abc_1": the command word stays, the payload moves out.
  const cmd = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(text);
  if (cmd && !media && !audioRef) {
    text = "/start";
    startParam = cmd[1] ?? null;
  }

  return {
    kind: "dm", updateId, chatId, messageId: `${chatId}:${mid}`, ...whoOf(from),
    text, payload: null, audioRef, media, callbackQueryId: null, startParam,
  };
}

function parseCallback(updateId: number, q: Rec): TgDmEvent | null {
  const from = rec(q.from);
  const id = str(q.id);
  const data = str(q.data);
  if (!from || !id || !data || from.is_bot === true) return null;
  const msg = rec(q.message);
  const chat = rec(msg?.chat);
  if (chat && chat.type !== "private") return null;
  const chatId = idStr(chat?.id) ?? idStr(from.id);
  if (!chatId) return null;
  // The button label is what the buyer "said"; fall back to our own payload words, then to the data.
  let label: string | null = null;
  const kb = rec(msg?.reply_markup)?.inline_keyboard;
  if (Array.isArray(kb)) {
    for (const row of kb) {
      if (!Array.isArray(row)) continue;
      for (const b of row) {
        const br = rec(b);
        if (br && br.callback_data === data && str(br.text)) label = str(br.text);
      }
    }
  }
  const text = tapText(label, data) || data;
  const tapMessageId = idStr(msg?.message_id);
  return {
    kind: "dm", updateId, chatId, messageId: `${chatId}:cb:${id}`, ...whoOf(from),
    text, payload: data, audioRef: null, media: null, callbackQueryId: id, startParam: null,
    ...(tapMessageId ? { tapMessageId } : {}),
  };
}

function parseMember(updateId: number, c: Rec): TgMemberEvent | null {
  const chat = rec(c.chat);
  const now = rec(c.new_chat_member);
  const chatId = idStr(chat?.id);
  const status = str(now?.status);
  const chatKind = str(chat?.type);
  if (!chat || !chatId || !status || !chatKind) return null;
  const rights = now?.can_post_messages;
  const canPost = chatKind !== "private" && (status === "creator" || (status === "administrator" && (chatKind === "channel" ? rights === true : rights !== false)));
  return {
    kind: "member", updateId, chatId, chatKind, title: str(chat.title) ?? str(chat.first_name), username: str(chat.username), status, canPost,
    fromId: idStr(rec(c.from)?.id),
  };
}

function parseEdit(updateId: number, m: Rec): TgEditEvent | null {
  const chat = rec(m.chat);
  const from = rec(m.from);
  if (!chat || chat.type !== "private" || !from || from.is_bot === true) return null;
  const chatId = idStr(chat.id);
  const mid = idStr(m.message_id);
  const text = str(m.text) ?? str(m.caption);
  if (!chatId || !mid || !text) return null;
  return { kind: "edit", updateId, chatId, messageId: `${chatId}:${mid}`, text };
}

export function parseTgUpdate(update: unknown): TgEvent | null {
  try {
    const u = rec(update);
    if (!u) return null;
    const updateId = num(u.update_id) ?? 0;
    const m = rec(u.message);
    if (m) return parseMessage(updateId, m);
    const q = rec(u.callback_query);
    if (q) return parseCallback(updateId, q);
    const c = rec(u.my_chat_member);
    if (c) return parseMember(updateId, c);
    const e = rec(u.edited_message);
    if (e) return parseEdit(updateId, e);
    return null;
  } catch {
    return null;
  }
}
