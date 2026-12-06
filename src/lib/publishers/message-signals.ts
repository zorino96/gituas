// ---------------------------------------------------------------------------
//  Typing, "seen" and reactions in a Messenger or Instagram chat (OC-3-FB, G-46). Scopes held: pages_messaging, instagram_business_manage_messages.
// ---------------------------------------------------------------------------
//
//  Docs read 2026-12-07:
//    Messenger  POST /{page-id}/messages  { recipient:{id:PSID}, sender_action: "typing_on" | "typing_off" | "mark_seen" }
//                                         { recipient, sender_action: "react",   payload: { message_id, reaction: "<emoji>" } }
//                                         { recipient, sender_action: "unreact", payload: { message_id } }
//    Instagram  POST graph.instagram.com/{ig-id}/messages  react / unreact with the same payload (documented for Instagram Login).
//               typing_on / typing_off / mark_seen are documented only on the Facebook-Login route (graph.facebook.com/{page-id}); here they are
//               tried on the Instagram-Login route and any refusal from Instagram is handed back as it is.
//  A sender action must be sent alone (no message in the same request) and the person must have written first: the 24-hour window is checked by
//  the caller, as for a reply. Nothing is sent to anybody who did not write to the account.

import { FB_V, loadFbCred } from "./facebook";
import { getIgCred, V } from "./instagram";

export type SenderAction = "typing_on" | "typing_off" | "mark_seen" | "react" | "unreact";
export type SignalResult = { ok: true } | { ok: false; error: string };

export const DEFAULT_REACTION = "❤️";

function body(recipientId: string, action: SenderAction, opts: { messageId?: string; reaction?: string }) {
  const base: Record<string, unknown> = { recipient: { id: recipientId }, sender_action: action };
  if (action === "react") base.payload = { message_id: opts.messageId, reaction: opts.reaction || DEFAULT_REACTION };
  if (action === "unreact") base.payload = { message_id: opts.messageId };
  return base;
}

/** One sender action to a person who wrote to the account. `messageId` is needed for react / unreact. */
export async function sendSenderAction(tenantId: string, platform: "FB" | "IG", recipientId: string, action: SenderAction, opts: { messageId?: string; reaction?: string } = {}): Promise<SignalResult> {
  if ((action === "react" || action === "unreact") && !opts.messageId) return { ok: false, error: "A reaction needs the message to react to." };
  try {
    if (platform === "FB") {
      const cred = await loadFbCred(tenantId);
      if (!cred) return { ok: false, error: "Facebook Page not connected (or token expired — reconnect)" };
      const r = await fetch(`${FB_V}/${cred.pageId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body(recipientId, action, opts), access_token: cred.token }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j?.error) return { ok: false, error: `FB ${action} ${r.status}: ${JSON.stringify(j?.error ?? j).slice(0, 250)}` };
      return { ok: true };
    }
    const cred = await getIgCred(tenantId);
    if (!cred) return { ok: false, error: "Instagram not connected (or token expired — reconnect)" };
    const r = await fetch(`${V}/${cred.igUserId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body(recipientId, action, opts), access_token: cred.token }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return { ok: false, error: `IG ${action} ${r.status}: ${JSON.stringify(j?.error ?? j).slice(0, 250)}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "request failed" };
  }
}
