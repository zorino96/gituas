import { tapText } from "./quick-replies";

export type MetaPlatform = "META_FACEBOOK" | "META_INSTAGRAM";
/** Where the shop answers: Meta comments/DMs, plus WhatsApp DMs (src/lib/whatsapp). */
export type ShopPlatform = MetaPlatform | "WHATSAPP" | "TELEGRAM";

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
    };

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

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
    const audio = (Array.isArray(msg.attachments) ? (msg.attachments as Obj[]) : []).find((a) => a?.type === "audio");
    const audioUrl = audio ? str(((audio.payload ?? {}) as Obj).url) : null;
    const typed = text(msg.text);
    // A tapped quick reply arrives as an ordinary message (text = the button's title) that also carries the payload.
    const payload = str(((msg.quick_reply ?? {}) as Obj).payload);
    out.push({ kind: "dm", platform, accountId, messageId, senderId, text: typed || (audioUrl ? "[audio]" : ""), audioUrl, payload });
  }
  return out;
}
