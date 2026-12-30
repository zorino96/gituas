// The one place that sends a private reply to a commenter. The owner's button (comments inbox) and, later,
// the MCP tool call this, so the rules are the same everywhere: one message per person, within 7 days of
// the comment, text only on Instagram, and the thread is paused so automation does not answer it again.
// Authorisation (signed-in workspace, role) and the audit line stay with the caller.

import { withAccounts } from "@/lib/oauth/account-scope";
import { pauseThread } from "@/lib/shop/pause";
import { privateReplyToComment } from "./instagram-engage";
import { privateReplyToPageComment } from "./facebook-engage";
import { buildPrivateReply, privateReplyFailure, type PrivateReplyPlatform } from "./private-reply";

export type PrivateReplySend =
  | { ok: true }
  | { ok: false; reason: "no_comment" | "empty" | "too_long" | "both" | "image_on_instagram" | "bad_image_url" | "duplicate" | "window" | "reconnect" | "unreachable" | "refused" | "other" };

export interface PrivateReplyRequest {
  tenantId: string;
  platform: PrivateReplyPlatform;
  commentId: string;
  /** Text (Instagram and Messenger). Never together with imageUrl. */
  text?: string;
  /** Messenger only: an https image URL. */
  imageUrl?: string;
  /** The Page or Instagram account the owner is looking at (several accounts per platform). */
  accountId?: string;
}

export async function sendPrivateReply(req: PrivateReplyRequest): Promise<PrivateReplySend> {
  const built = buildPrivateReply(req.platform, req.commentId, { text: req.text, imageUrl: req.imageUrl });
  if (!built.ok) return { ok: false, reason: built.reason };
  const text = (req.text ?? "").trim();
  const r = await withAccounts(req.platform === "IG" ? { META_INSTAGRAM: req.accountId } : { META_FACEBOOK: req.accountId }, () =>
    req.platform === "IG"
      ? privateReplyToComment(req.tenantId, req.commentId, text)
      : privateReplyToPageComment(req.tenantId, req.commentId, req.imageUrl !== undefined ? { imageUrl: req.imageUrl } : { text }),
  );
  if (!r.ok) {
    // Meta's own words stay in the server log; the caller shows plain words.
    console.warn(`private reply ${req.platform} failed: ${r.error ?? "no detail"}`);
    return { ok: false, reason: privateReplyFailure(r.error ?? "") };
  }
  await pauseThread(req.tenantId, req.platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK", req.commentId, { forGood: true });
  return { ok: true };
}
