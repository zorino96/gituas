import { tapText } from "./quick-replies";

export type MetaPlatform = "META_FACEBOOK" | "META_INSTAGRAM";
/** Where the shop answers: Meta comments/DMs, plus WhatsApp DMs (src/lib/whatsapp). */
export type ShopPlatform = MetaPlatform | "WHATSAPP" | "TELEGRAM";

/** What a message carries besides words and voice (buyer-media.ts). */
export interface DmMedia {
  kind: "post" | "reel" | "story" | "mention" | "image" | "video" | "sticker" | "other";
  id?: string;
  title?: string;
  url?: string;
}

export type ShopEvent =
  | {
      kind: "comment";
      platform: MetaPlatform;
      accountId: string;
      commentId: string;
      postId: string;
      /**
       * A second id Meta gives for the very same post, when it does: the original post of a boosted Instagram post (the comment arrives
       * under the ad's copy of it), or the post's own id where a Facebook event names its video or photo. Used only by the owner's rules
       * for one post (src/lib/shop/rules).
       */
      samePostId?: string;
      parentCommentId: string | null;
      authorId: string | null;
      authorName: string | null;
      text: string;
    }
  | {
      kind: "dm";
      platform: MetaPlatform;
      accountId: string;
      messageId: string;
      senderId: string;
      /** The typed text; "[audio]" for a voice note (its words are filled in later, see voice-note.ts). */
      text: string;
      /** A voice note's CDN url, when the message is one. */
      audioUrl: string | null;
      /** The payload of a tapped quick reply or postback button; null for a typed message. */
      payload: string | null;
      /** Left out when the message carries none. */
      media?: DmMedia;
    };

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
/** An id as a string. A number past 2^53 already lost digits in JSON.parse: then the id is unknown, never a near one. */
const idOf = (v: unknown): string | undefined => str(v) ?? (Number.isSafeInteger(v) ? String(v) : undefined);
/** A name Meta chose (an attachment type or a payload key), safe to write to the log. */
const logName = (v: unknown): string => (typeof v === "string" && /^[a-z_]{1,40}$/i.test(v) ? v : "?");

function attachmentMedia(a: Obj): DmMedia {
  const p = (a?.payload ?? {}) as Obj;
  switch (a?.type) {
    case "ig_post":
    case "post":
    case "share": {
      const id = idOf(p.ig_post_media_id ?? p.id);
      return { kind: "post", ...(id ? { id } : {}) };
    }
    case "ig_reel":
    case "reel": {
      const id = idOf(p.reel_video_id ?? p.id);
      return { kind: "reel", ...(id ? { id } : {}) };
    }
    case "story_mention":
      // The story itself is never stored or fetched.
      return { kind: "mention" };
    case "image": {
      // A sticker or the Like thumb can arrive as a picture.
      if (p.sticker_id) return { kind: "sticker" };
      const url = str(p.url);
      return { kind: "image", ...(url ? { url } : {}) };
    }
    case "sticker":
    case "like_heart":
      return { kind: "sticker" };
    case "video":
      return { kind: "video" };
    default:
      return { kind: "other" };
  }
}

/** A message's one media: the first post or reel, else a picture, else a sticker, else the story it replies to. Voice wins over all. */
function mediaOf(msg: Obj, attachments: Obj[]): DmMedia | undefined {
  if (attachments.some((a) => a?.type === "audio")) return undefined;
  if (msg.is_unsupported === true) return { kind: "other" };
  const all = attachments.map(attachmentMedia);
  const found = all.find((m) => m.kind === "post" || m.kind === "reel") ?? all.find((m) => m.kind === "image") ?? all.find((m) => m.kind === "sticker");
  if (found) return found;
  const story = ((msg.reply_to ?? {}) as Obj).story;
  if (story && typeof story === "object") {
    const id = idOf((story as Obj).id);
    return { kind: "story", ...(id ? { id } : {}) };
  }
  return all[0];
}

/**
 * One webhook entry → the events the shop acts on. Only new comments (Facebook
 * `feed` with verb "add", Instagram `comments`), inbound DMs and tapped quick replies / postbacks; edits,
 * removals, reactions, echoes and our own messages are dropped here.
 */
export function parseEntry(object: string | undefined, entry: unknown): ShopEvent[] {
  const e = (entry ?? {}) as Obj;
  const accountId = str(e.id);
  if (!accountId) return [];
  if (object !== "page" && object !== "instagram") return [];
  const platform: MetaPlatform = object === "page" ? "META_FACEBOOK" : "META_INSTAGRAM";
  const out: ShopEvent[] = [];

  for (const change of Array.isArray(e.changes) ? (e.changes as Obj[]) : []) {
    const v = (change?.value ?? {}) as Obj;
    const from = (v.from ?? {}) as Obj;
    if (platform === "META_FACEBOOK") {
      if (change.field !== "feed" || v.item !== "comment" || v.verb !== "add") continue;
      const commentId = str(v.comment_id);
      const postId = str(v.post_id);
      if (!commentId || !postId) continue;
      const parent = str(v.parent_id);
      const same = str(((v.post ?? {}) as Obj).id);
      out.push({
        kind: "comment", platform, accountId, commentId, postId,
        parentCommentId: parent && parent !== postId ? parent : null,
        authorId: str(from.id), authorName: str(from.name), text: text(v.message),
        ...(same && same !== postId ? { samePostId: same } : {}),
      });
    } else {
      if (change.field !== "comments") continue;
      const commentId = str(v.id);
      const postId = str(((v.media ?? {}) as Obj).id);
      if (!commentId || !postId) continue;
      const same = str(((v.media ?? {}) as Obj).original_media_id);
      out.push({
        kind: "comment", platform, accountId, commentId, postId,
        parentCommentId: str(v.parent_id),
        authorId: str(from.id), authorName: str(from.username), text: text(v.text),
        ...(same && same !== postId ? { samePostId: same } : {}),
      });
    }
  }

  for (const m of Array.isArray(e.messaging) ? (e.messaging as Obj[]) : []) {
    const msg = (m?.message ?? {}) as Obj;
    const senderId = str(((m?.sender ?? {}) as Obj).id);
    if (!senderId || senderId === accountId) continue;

    // A tapped postback button (or ice breaker): no `message`, its own mid, the button's title and payload.
    const pb = m?.postback && typeof m.postback === "object" ? (m.postback as Obj) : null;
    if (pb && !msg.mid) {
      const payload = str(pb.payload);
      const typed = tapText(str(pb.title), payload);
      if (!payload && !typed) continue;
      const messageId = str(pb.mid) ?? `pb_${senderId}_${String(m.timestamp ?? "")}_${payload ?? typed}`.slice(0, 200);
      out.push({ kind: "dm", platform, accountId, messageId, senderId, text: typed, audioUrl: null, payload });
      continue;
    }

    const messageId = str(msg.mid);
    if (!messageId || msg.is_echo === true) continue;
    const attachments = Array.isArray(msg.attachments) ? (msg.attachments as Obj[]) : [];
    const audio = attachments.find((a) => a?.type === "audio");
    // The shape only (types and key names, never a value, id or address): Meta changes these without saying.
    const other = attachments.filter((a) => a?.type !== "audio");
    if (other.length) console.log(`[shop] attachment ${platform} ${other.map((a) => `${logName(a?.type)}(${Object.keys((a?.payload ?? {}) as Obj).map(logName).join(",")})`).join(" ")}`);
    const media = mediaOf(msg, attachments);
    const audioUrl = audio ? str(((audio.payload ?? {}) as Obj).url) : null;
    const typed = text(msg.text);
    // A tapped quick reply arrives as an ordinary message (text = the button's title) that also carries the payload.
    const payload = str(((msg.quick_reply ?? {}) as Obj).payload);
    out.push({ kind: "dm", platform, accountId, messageId, senderId, text: typed || (audioUrl ? "[audio]" : ""), audioUrl, payload, ...(media ? { media } : {}) });
  }
  return out;
}
