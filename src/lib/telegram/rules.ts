// Pure Telegram rules: limits, channel references, hashtags, permalinks. No I/O, no flag reads except the Business switch.

const MB = 1024 * 1024;

export const TG_TEXT_MAX = 4096;
export const TG_CAPTION_MAX = 1024;
export const TG_ALBUM_MIN = 2;
export const TG_ALBUM_MAX = 10;
export const TG_PHOTO_URL_MAX = 5 * MB;
export const TG_PHOTO_UPLOAD_MAX = 10 * MB;
export const TG_FILE_URL_MAX = 20 * MB;
export const TG_FILE_UPLOAD_MAX = 50 * MB;
export const TG_CALLBACK_MAX_BYTES = 64;
export const TG_NAME_MAX = 64;
export const TG_SHORT_MAX = 120;
export const TG_DESC_MAX = 512;
export const TG_COMMANDS_MAX = 100;
// Channels one store may connect (same for every plan, no billing change).
export const MAX_TG_CHANNELS = 5;

export type ChannelRef =
  | { kind: "username" | "id"; value: string }
  | { error: "invite_link" | "invalid" };

// Telegram usernames: 5-32 chars of letters, digits and underscore, starting with a letter.
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

// Accepts @name, name, https://t.me/name, t.me/name, -100123... and numeric ids.
// A private invite link (t.me/+code, joinchat) carries no id: the bot must be made admin and then the channel appears by itself.
export function parseChannelRef(input: string): ChannelRef {
  let s = String(input ?? "").trim();
  if (!s) return { error: "invalid" };
  const link = s.match(/^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(.+)$/i);
  if (link) {
    const rest = link[1].split(/[?#]/)[0].replace(/\/+$/, "");
    if (!rest || rest.startsWith("+") || /^joinchat(\/|$)/i.test(rest)) return { error: "invite_link" };
    // t.me/c/<id>/<post> is a post link of a private channel: the id is -100<id>.
    const priv = rest.match(/^c\/(\d+)(?:\/\d+)?$/i);
    if (priv) return { kind: "id", value: `-100${priv[1]}` };
    s = rest.split("/")[0];
  }
  if (s.startsWith("@")) s = s.slice(1);
  if (/^-?\d+$/.test(s)) {
    if (s.replace("-", "").length > 20) return { error: "invalid" };
    return { kind: "id", value: s };
  }
  if (USERNAME.test(s)) return { kind: "username", value: s };
  return { error: "invalid" };
}

// ZWNJ is part of normal Kurdish and Persian words and Telegram keeps it inside a hashtag.
const ZWNJ = String.fromCodePoint(0x200c);
const NOT_TAG_CHAR = new RegExp(`[^\\p{L}\\p{M}\\p{N}_${ZWNJ}]+`, "gu");

// "#" + letters, digits and underscores only. Hyphens and spaces become underscores. Duplicates (ignoring case) are dropped.
export function hashtagsForTelegram(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const body = String(raw ?? "")
      .trim()
      .replace(/^#+/, "")
      .replace(/[\s-]+/g, "_")
      .replace(NOT_TAG_CHAR, "")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");
    // An all-digit tag is not clickable on Telegram.
    if (!body || /^\p{N}+$/u.test(body)) continue;
    const key = body.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${body}`);
  }
  return out;
}

// Only for reading long text in pieces. Never used to cut the owner's own words on send.
export function splitForTelegram(text: string, max = TG_TEXT_MAX): string[] {
  const out: string[] = [];
  let rest = String(text ?? "");
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf("\n\n");
    if (cut < max / 2) cut = window.lastIndexOf("\n");
    if (cut < max / 2) cut = window.lastIndexOf(" ");
    if (cut < max / 2) cut = max;
    // Do not split a surrogate pair.
    const code = rest.charCodeAt(cut - 1);
    if (cut === max && code >= 0xd800 && code <= 0xdbff) cut -= 1;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  if (rest.length > 0 || out.length === 0) out.push(rest);
  return out;
}

// Public channel: t.me/<username>/<id>. Private channel (-100...): t.me/c/<id without -100>/<id>. Else null.
export function permalinkOf(o: { username?: string | null; chatId?: string | null; messageId: number | string }): string | null {
  const id = String(o.messageId ?? "").trim();
  if (!/^\d+$/.test(id)) return null;
  const u = (o.username ?? "").replace(/^@/, "").trim();
  if (u && USERNAME.test(u)) return `https://t.me/${u}/${id}`;
  const chat = String(o.chatId ?? "").trim();
  const m = chat.match(/^-100(\d+)$/);
  if (m) return `https://t.me/c/${m[1]}/${id}`;
  return null;
}

// Read at call time so a Railway env change applies without reload. Business updates are only requested when the second flag is on.
export function tgAllowedUpdates(): string[] {
  const base = ["message", "edited_message", "callback_query", "my_chat_member"];
  if (process.env.TELEGRAM_BUSINESS === "1") {
    return [...base, "business_connection", "business_message", "edited_business_message", "deleted_business_messages"];
  }
  return base;
}

// Bumps when the allowed-updates list changes, so the health check can tell an old webhook from a current one.
export function tgWebhookVersion(): number {
  return process.env.TELEGRAM_BUSINESS === "1" ? 3 : 2;
}
