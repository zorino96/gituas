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

export type TgEvent = {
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
  media: { type: "image" | "document"; fileId: string; mime: string | null; name: string | null; size: number | null } | null;
  callbackQueryId: string | null;
  startParam: string | null;
};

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

function parseMessage(updateId: number, m: Rec): TgEvent | null {
  const chat = rec(m.chat);
  const from = rec(m.from);
  if (!chat || !from || chat.type !== "private" || from.is_bot === true) return null;
  const chatId = idStr(chat.id);
  const mid = idStr(m.message_id);
  if (!chatId || !mid) return null;

  let text = str(m.text) ?? str(m.caption) ?? "";
  let audioRef: string | null = null;
  let media: TgEvent["media"] = null;
  let startParam: string | null = null;

  const voice = rec(m.voice) ?? rec(m.audio);
  const photo = largestPhoto(m.photo);
  const doc = rec(m.document);
  if (voice && str(voice.file_id)) {
    audioRef = `tg-file:${str(voice.file_id)}`;
    text = TG_AUDIO;
  } else if (photo) {
    media = { type: "image", fileId: str(photo.file_id)!, mime: "image/jpeg", name: null, size: num(photo.file_size) };
    if (!text) text = TG_PHOTO;
  } else if (doc && str(doc.file_id)) {
    media = { type: "document", fileId: str(doc.file_id)!, mime: str(doc.mime_type), name: str(doc.file_name), size: num(doc.file_size) };
    if (!text) text = TG_DOCUMENT;
  } else if (!text) {
    text = m.sticker ? TG_STICKER : m.video || m.video_note || m.animation ? TG_VIDEO : m.location ? TG_LOCATION : m.contact ? TG_CONTACT : TG_OTHER;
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

function parseCallback(updateId: number, q: Rec): TgEvent | null {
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
  return {
    kind: "dm", updateId, chatId, messageId: `${chatId}:cb:${id}`, ...whoOf(from),
    text, payload: data, audioRef: null, media: null, callbackQueryId: id, startParam: null,
  };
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
    return null;
  } catch {
    return null;
  }
}
