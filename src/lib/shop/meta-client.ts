import { db } from "@/lib/db";
import { newestFirst, unexpired } from "@/lib/oauth/pick";
import { FB_V } from "@/lib/publishers/facebook";
import { lazyRefresh, V as IG_V } from "@/lib/publishers/instagram";
import { vaultDecrypt } from "@/lib/vault";
import type { FbElement } from "./compose";
import type { WaButton } from "@/lib/whatsapp/buttons";
import type { QuickReplyWire } from "./quick-replies";
import { classifyMetaError, describeThrown, type MetaFailure } from "./meta-errors";
import { sendWaMessage } from "@/lib/whatsapp/cloud";
import { tgTokenFor } from "@/lib/telegram/account";
import { isBusinessThread, sendBusinessThread } from "@/lib/telegram/business-send";
import { sendTgMessage } from "@/lib/telegram/send";
import type { MetaPlatform, ShopPlatform } from "./webhook-parse";

export type { MetaPlatform, ShopPlatform };

export interface StoreAccount {
  platform: ShopPlatform;
  /** Facebook Page id, Instagram user id or WhatsApp phone number id. */
  accountId: string;
  token: string;
}

export type MetaMessage =
  | { text: string; quick_replies?: QuickReplyWire[]; /** WhatsApp only: up to 3 reply buttons. */ wa_buttons?: WaButton[] }
  | { attachment: { type: "template"; payload: { template_type: "generic"; elements: FbElement[] } } }
  | { attachment: { type: "image"; payload: { url: string; is_reusable?: boolean } } };

export type SendResult = { ok: true; id: string | null; recipientId: string | null } | { ok: false; failure: MetaFailure; error: string };

const base = (acc: StoreAccount) => (acc.platform === "META_FACEBOOK" ? FB_V : IG_V);
const url = (acc: StoreAccount, path: string, extra: Record<string, string> = {}) =>
  `${base(acc)}/${path}?${new URLSearchParams({ access_token: acc.token, ...extra })}`;

async function call(target: string, init: RequestInit = {}): Promise<SendResult> {
  try {
    const res = await fetch(target, {
      ...init,
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: { code?: number; message?: string }; id?: string; message_id?: string; recipient_id?: string };
    if (!res.ok || body.error) {
      const failure = classifyMetaError(res.status, body);
      return { ok: false, failure, error: `${res.status} ${body.error?.code ?? ""} ${body.error?.message ?? ""}`.replace(/\s+/g, " ").trim().slice(0, 300) };
    }
    return { ok: true, id: body.message_id ?? body.id ?? null, recipientId: body.recipient_id ?? null };
  } catch (e) {
    // A timeout or dropped connection after the request left may still have been delivered: tagged so the outbox never resends it.
    return { ok: false, failure: "other", error: describeThrown(e) };
  }
}

const post = (target: string, body?: unknown) => call(target, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

/** The store's token for one platform, or null when it must be reconnected. */
export async function accountFor(
  store: { tenantId: string; fbPageId: string | null; igUserId: string | null; waPhoneNumberId?: string | null; tgBotId?: string | null },
  platform: ShopPlatform,
): Promise<StoreAccount | null> {
  // A Telegram bot token lives in its own credential (provider TELEGRAM, no expiry); the Meta branches below stay as they were.
  if (platform === "TELEGRAM") {
    if (!store.tgBotId) return null;
    const token = await tgTokenFor({ tenantId: store.tenantId, tgBotId: store.tgBotId });
    return token ? { platform, accountId: store.tgBotId, token } : null;
  }
  const accountId = platform === "META_FACEBOOK" ? store.fbPageId : platform === "WHATSAPP" ? store.waPhoneNumberId : store.igUserId;
  if (!accountId) return null;
  const cred = await db.oAuthCredential.findFirst({
    where: { tenantId: store.tenantId, provider: platform === "WHATSAPP" ? "META_WHATSAPP" : platform, providerAccountId: accountId, ...unexpired() },
    orderBy: newestFirst,
  });
  if (!cred) return null;
  try {
    const token = vaultDecrypt(cred.tokenEncrypted);
    if (platform !== "META_INSTAGRAM") return { platform, accountId, token };
    const fresh = await lazyRefresh({ id: cred.id, igUserId: accountId, token, expiresAt: cred.expiresAt });
    return { platform, accountId, token: fresh.token };
  } catch {
    return null;
  }
}

export function replyToComment(acc: StoreAccount, commentId: string, text: string): Promise<SendResult> {
  return acc.platform === "META_FACEBOOK"
    ? post(url(acc, `${commentId}/comments`), { message: text.slice(0, 8000) })
    : post(url(acc, `${commentId}/replies`), { message: text.slice(0, 2200) });
}

/** One message per comment, within 7 days of it. Instagram accepts text only. */
export function privateReply(acc: StoreAccount, commentId: string, message: MetaMessage): Promise<SendResult> {
  return post(url(acc, `${acc.accountId}/messages`), { recipient: { comment_id: commentId }, message });
}

export async function likeComment(acc: StoreAccount, commentId: string): Promise<SendResult> {
  if (acc.platform !== "META_FACEBOOK") return { ok: false, failure: "gone", error: "Instagram has no API to like a comment" };
  return post(url(acc, `${commentId}/likes`));
}

export function hideComment(acc: StoreAccount, commentId: string): Promise<SendResult> {
  return post(url(acc, commentId), acc.platform === "META_FACEBOOK" ? { is_hidden: true } : { hide: true });
}

/** Inside the 24-hour window only (the buyer wrote to us). */
export function sendDm(acc: StoreAccount, recipientId: string, message: MetaMessage): Promise<SendResult> {
  // Telegram Business thread ("<connection>|<chat>"): answer through the owner's connection (TELEGRAM_BUSINESS only).
  if (acc.platform === "TELEGRAM" && isBusinessThread(recipientId)) return sendBusinessThread(acc.token, recipientId, message);
  if (acc.platform === "TELEGRAM") return sendTgMessage(acc.token, recipientId, message);
  if (acc.platform === "WHATSAPP") return sendWaMessage(acc.accountId, acc.token, recipientId, message);
  const body = acc.platform === "META_FACEBOOK" ? { recipient: { id: recipientId }, messaging_type: "RESPONSE", message } : { recipient: { id: recipientId }, message };
  return post(url(acc, `${acc.accountId}/messages`), body);
}

/** When the post was published, or null if Graph will not say. */
export async function fetchPostCreatedAt(acc: StoreAccount, postId: string): Promise<Date | null> {
  const field = acc.platform === "META_FACEBOOK" ? "created_time" : "timestamp";
  try {
    const res = await fetch(url(acc, postId, { fields: field }), { signal: AbortSignal.timeout(10_000) });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const raw = typeof body[field] === "string" ? (body[field] as string) : null;
    const d = raw ? new Date(raw) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  } catch {
    return null;
  }
}

/**
 * A post, reel or story a buyer shared, asked with the shop's own token: Instagram gives `owner.id` only to the creator, Facebook
 * names the Page in `from`. Null on any error: without proof it is not the shop's. `postIds`: the forms PostAutomation may know it by.
 */
export async function fetchSharedPost(acc: StoreAccount, id: string, reel: boolean, timeoutMs: number): Promise<{ caption: string | null; postedAt: string | null; postIds: string[] } | null> {
  if (!/^\w{1,80}$/.test(id)) return null;
  const ig = acc.platform === "META_INSTAGRAM";
  const full = id.includes("_") ? id : `${acc.accountId}_${id}`;
  const fields = ig ? "id,owner,caption,timestamp" : reel ? "from,description,created_time,post_id" : "id,from,message,created_time";
  try {
    const res = await fetch(url(acc, ig || reel ? id : full, { fields }), { signal: AbortSignal.timeout(Math.min(10_000, Math.max(1, timeoutMs))) });
    const body = (await res.json().catch(() => ({}))) as { error?: unknown; owner?: { id?: string }; from?: { id?: string } } & Record<string, unknown>;
    if (!res.ok || body.error || !(ig ? body.owner?.id : body.from?.id === acc.accountId)) return null;
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);
    const postId = str(body.post_id);
    const postIds = ig ? [id] : [...new Set([full, id, ...(postId ? [postId, postId.includes("_") ? postId : `${acc.accountId}_${postId}`] : [])])];
    return { caption: str(ig ? body.caption : reel ? body.description : body.message), postedAt: str(ig ? body.timestamp : body.created_time), postIds };
  } catch {
    return null;
  }
}

/** Without this, Meta sends no comment or message webhooks for the account. */
export function subscribeWebhooks(acc: StoreAccount): Promise<SendResult> {
  return acc.platform === "META_FACEBOOK"
    ? post(url(acc, `${acc.accountId}/subscribed_apps`, { subscribed_fields: "feed,messages,messaging_postbacks" }))
    : post(url(acc, "me/subscribed_apps", { subscribed_fields: "comments,messages,messaging_postbacks" }));
}
