// ---------------------------------------------------------------------------
//  Private reply to a comment (on demand), shared by the app and, later, MCP.
// ---------------------------------------------------------------------------
//
//  Meta lets the Page or Instagram account send ONE private message to the
//  person who commented, within 7 days of the comment. The request is the same
//  on both platforms:
//    POST /{account-id}/messages
//    { "recipient": { "comment_id": "<id>" }, "message": { ... } }
//  Instagram takes text only. Facebook Messenger also takes an image attachment
//  (the Send API shape, not shown on Meta's private-reply page: verify live).
//  Docs: developers.facebook.com/documentation/instagram-platform/private-replies
//        developers.facebook.com/docs/messenger-platform/discovery/private-replies
//
//  This module only builds and classifies. The HTTP calls live in
//  instagram-engage.ts and facebook-engage.ts.

export type PrivateReplyPlatform = "IG" | "FB";

/** Instagram: 1000 characters (the same limit the DM send uses). Messenger: 2000. */
export const PRIVATE_REPLY_MAX_CHARS: Record<PrivateReplyPlatform, number> = { IG: 1000, FB: 2000 };

export type PrivateReplyInput = { text?: string; imageUrl?: string };

export type PrivateReplyBody = {
  recipient: { comment_id: string };
  message: { text: string } | { attachment: { type: "image"; payload: { url: string } } };
};

export type PrivateReplyBuild =
  | { ok: true; body: PrivateReplyBody }
  | { ok: false; reason: "no_comment" | "empty" | "too_long" | "both" | "image_on_instagram" | "bad_image_url" };

/** Builds the request body, or says why the message can never go through. Nothing is truncated. */
export function buildPrivateReply(platform: PrivateReplyPlatform, commentId: string, input: PrivateReplyInput): PrivateReplyBuild {
  if (!commentId.trim()) return { ok: false, reason: "no_comment" };
  const hasText = input.text !== undefined;
  const hasImage = input.imageUrl !== undefined;
  if (hasText && hasImage) return { ok: false, reason: "both" };
  if (hasImage) {
    if (platform === "IG") return { ok: false, reason: "image_on_instagram" };
    if (!/^https:\/\/[^\s]+$/.test(input.imageUrl!)) return { ok: false, reason: "bad_image_url" };
    return { ok: true, body: { recipient: { comment_id: commentId }, message: { attachment: { type: "image", payload: { url: input.imageUrl! } } } } };
  }
  const text = (input.text ?? "").trim();
  if (!text) return { ok: false, reason: "empty" };
  if ([...text].length > PRIVATE_REPLY_MAX_CHARS[platform]) return { ok: false, reason: "too_long" };
  return { ok: true, body: { recipient: { comment_id: commentId }, message: { text } } };
}

/**
 * What a failed private-reply call means for the owner. Meta documents no code for a second
 * private reply to the same person, so the message text is the signal. The 7-day rule has
 * its own text. "other" passes by itself (try again); the rest do not: the account must be
 * connected again ("reconnect"), the person or the comment cannot be reached ("unreachable"),
 * or Meta refused it ("refused").
 */
export function privateReplyFailure(raw: string): "duplicate" | "window" | "reconnect" | "unreachable" | "refused" | "other" {
  if (/only one|already|one message/i.test(raw)) return "duplicate";
  if (/7 days|seven days|allowed window|outside of allowed|2018278|2534022/i.test(raw)) return "window";
  if (/not connected|token expired|"code":\s*(?:190|102|10|2\d\d)\b/i.test(raw)) return "reconnect";
  if (/"code":\s*(?:-1|1|2|4|17|32|613)\b|"is_transient":\s*true|\b(?:429|5\d\d):|did not answer|took too long|fetch failed|timeout|timed out|aborted|network|ECONN|rate limit/i.test(raw)) return "other";
  if (/"code":\s*551\b|cannot be found|can'?t receive|does not exist|not available|isn'?t available/i.test(raw)) return "unreachable";
  return "refused";
}
