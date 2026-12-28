import type { FbElement } from "./compose";
import type { WaButton } from "@/lib/whatsapp/buttons";
import type { QuickReplyWire } from "./quick-replies";
import type { MetaMessage, MetaPlatform } from "./meta-client";
import type { CommentDecision, DmAction } from "./policy";

export type OutboxKind = "PUBLIC_REPLY" | "PRIVATE_REPLY" | "LIKE" | "HIDE" | "DM_ANSWER" | "DM_PHOTOS" | "DM_FOLLOWUP";

export interface JobPayload {
  commentId?: string;
  text?: string;
  message?: MetaMessage;
  /** Facebook private reply: sent as text if the template is rejected. */
  fallbackText?: string;
  recipientId?: string;
  urls?: string[];
  /** Public "we messaged you" answer: send only after this message's private reply was SENT. */
  requiresPrivate?: boolean;
  /** The text begins with the AI notice (./ai-notice.ts): once such a job is SENT, this buyer has been told. */
  aiNotice?: boolean;
  /** The one repeated request for the order's yes (pipeline.ts): it is not sent twice in a row. */
  yesAsked?: boolean;
  /** The text is an order's summary waiting for its yes (outside Iraq, pipeline.ts). */
  summary?: boolean;
  /** The text says how to cancel the order (outside Iraq, pipeline.ts): the word it asks for then cancels. */
  cancelAsked?: boolean;
}

export interface JobSpec {
  kind: OutboxKind;
  payload: JobPayload;
  recipientId?: string;
}

const ORDER: OutboxKind[] = ["PRIVATE_REPLY", "PUBLIC_REPLY", "LIKE", "HIDE"];

export function buildCommentJobs(i: {
  decision: CommentDecision;
  platform: MetaPlatform;
  commentId: string;
  authorName: string | null;
  publicText: string | null;
  card: { text: string; elements: FbElement[] } | null;
  defaultDm: string | null;
}): JobSpec[] {
  const out: JobSpec[] = [];
  for (const a of i.decision.actions) {
    if (a.kind === "PUBLIC_REPLY") {
      if (!i.publicText) continue;
      const mention = i.platform === "META_INSTAGRAM" && i.authorName ? `@${i.authorName} ` : "";
      const payload: JobPayload = { commentId: i.commentId, text: mention + i.publicText };
      if (a.style === "answer") payload.requiresPrivate = true;
      out.push({ kind: "PUBLIC_REPLY", payload });
    } else if (a.kind === "LIKE" || a.kind === "HIDE") {
      out.push({ kind: a.kind, payload: { commentId: i.commentId } });
    } else if (a.content === "card" && i.card) {
      const message: MetaMessage =
        i.platform === "META_FACEBOOK" && i.card.elements.length
          ? { attachment: { type: "template", payload: { template_type: "generic", elements: i.card.elements } } }
          : { text: i.card.text };
      out.push({ kind: "PRIVATE_REPLY", payload: { commentId: i.commentId, message, fallbackText: i.card.text } });
    } else if (a.content === "default_dm" && i.defaultDm?.trim()) {
      out.push({ kind: "PRIVATE_REPLY", payload: { commentId: i.commentId, message: { text: i.defaultDm.trim() } } });
    }
  }
  return out.sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind));
}

/** `quickReplies` (Instagram and Messenger) and `waButtons` (WhatsApp) ride on the answer text only; never on photos. */
export function buildDmJobs(i: { actions: DmAction[]; recipientId: string; photos: string[]; answerText: string | null; quickReplies?: QuickReplyWire[]; waButtons?: WaButton[] }): JobSpec[] {
  const out: JobSpec[] = [];
  for (const a of i.actions) {
    if (a.kind === "DM_PHOTOS" && i.photos.length) {
      out.push({ kind: "DM_PHOTOS", payload: { recipientId: i.recipientId, urls: i.photos.slice(0, 5) }, recipientId: i.recipientId });
    } else if (a.kind === "DM_ANSWER" && i.answerText) {
      out.push({ kind: "DM_ANSWER", payload: { recipientId: i.recipientId, message: i.quickReplies?.length ? { text: i.answerText, quick_replies: i.quickReplies } : i.waButtons?.length ? { text: i.answerText, wa_buttons: i.waButtons } : { text: i.answerText } }, recipientId: i.recipientId });
    }
  }
  return out;
}
