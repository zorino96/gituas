// One core for every free-form WhatsApp message the owner sends from the chat or from /mcp (OC-3-WA, G-63, G-64, G-70): the number must be connected,
// the buyer's newest message must be inside the 24-hour window, a buyer whose newest message is STOP is never written to, the message is stored the way
// the WhatsApp screen stores a manual one, and the bot stays out of that chat afterwards (a reaction is the one exception: it is not an answer).
// Nothing here is a template and nothing here is a broadcast: every message goes to ONE buyer who wrote to the shop first.

import { db } from "@/lib/db";
import { accountFor, type StoreAccount } from "@/lib/shop/meta-client";
import { ownedPathname } from "@/lib/shop/dm-media-send";
import { pauseThread } from "@/lib/shop/pause";
import { head } from "@/lib/storage";
import { sendWa } from "@/lib/whatsapp/cloud";
import { documentBody, DOCUMENT_TYPES, logLine, STICKER_MAX_BYTES, STICKER_TYPE, stickerBody } from "@/lib/whatsapp/rich-bodies";
import { askedToStopShop } from "@/lib/whatsapp/stop";

const DAY = 86_400_000;
const DOCUMENT_MAX_BYTES = 12 * 1024 * 1024;

export type SendFailure = "not_connected" | "outside_window" | "opted_out" | "bad_url" | "missing" | "type" | "too_big" | "failed";

export interface WaStore {
  id: string;
  tenantId: string;
  waPhoneNumberId: string;
  waBusinessId: string;
  /** No two-step PIN was stored: the number stays on the WhatsApp Business app (coexistence). Meta hides the profile and commerce features there. */
  coexistence: boolean;
  acc: StoreAccount;
}

/** The workspace's connected WhatsApp number and its token, or null when WhatsApp is not connected. */
export async function waStoreOf(tenantId: string): Promise<WaStore | null> {
  const store = await db.store.findFirst({
    where: { tenantId, waPhoneNumberId: { not: null } },
    select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true, waPinEncrypted: true },
  });
  if (!store?.waPhoneNumberId || !store.waBusinessId) return null;
  const acc = await accountFor(store, "WHATSAPP");
  if (!acc) return null;
  return { id: store.id, tenantId: store.tenantId, waPhoneNumberId: store.waPhoneNumberId, waBusinessId: store.waBusinessId, coexistence: !store.waPinEncrypted, acc };
}

/** The buyer's newest message, to check the window and STOP (and to quote or react to). */
export async function lastInbound(storeId: string, to: string): Promise<{ id: string; messageId: string | null; at: Date; content: string; intent?: string } | null> {
  const last = await db.conversationMessage.findFirst({
    where: { storeId, platform: "WHATSAPP", direction: "INBOUND", authorId: to },
    orderBy: { createdAt: "desc" },
    select: { id: true, externalMessageId: true, createdAt: true, content: true, intent: true },
  });
  return last ? { id: last.id, messageId: last.externalMessageId, at: last.createdAt, content: last.content ?? "", ...(last.intent ? { intent: last.intent } : {}) } : null;
}

export interface FreeformRequest {
  tenantId: string;
  /** The buyer's wa_id (phone digits) or BSUID, as the conversation stores it. */
  to: string;
  /** The Cloud API message body (type and its content), without `to`. */
  /** A function gets the buyer's newest message id (to quote or react to) and returns null when there is nothing to build. */
  body: Record<string, unknown> | ((last: { messageId: string | null }) => Record<string, unknown> | null);
  /** The line the chat shows for it; null = nothing is stored (a reaction). */
  logText: string | null;
  audioUrl?: string | null;
  /** The audit row's action and a plain sentence. */
  audit: string;
  note: string;
  /** A reaction: the bot is not silenced by it. */
  keepBot?: boolean;
  now?: number;
}

export type FreeformResult = { ok: true; id: string | null } | { ok: false; reason: SendFailure; error?: string };

export async function sendWaFreeform(req: FreeformRequest): Promise<FreeformResult> {
  const s = await waStoreOf(req.tenantId);
  if (!s) return { ok: false, reason: "not_connected" };
  const last = await lastInbound(s.id, req.to);
  const now = req.now ?? Date.now();
  if (!last || now - last.at.getTime() > DAY) return { ok: false, reason: "outside_window" };
  if (await askedToStopShop(req.tenantId, last.content, last.intent)) return { ok: false, reason: "opted_out" };

  const built = typeof req.body === "function" ? req.body({ messageId: last.messageId }) : req.body;
  if (!built) return { ok: false, reason: "missing" };
  const r = await sendWa(s.acc.accountId, s.acc.token, req.to, built);
  if (!r.ok) return r.failure === "window" ? { ok: false, reason: "outside_window" } : { ok: false, reason: "failed", error: r.error };

  if (req.logText !== null) {
    await db.conversationMessage.create({
      data: {
        storeId: s.id,
        platform: "WHATSAPP",
        channelType: "DM",
        direction: "OUTBOUND",
        status: "SENT",
        content: req.logText,
        ...(req.audioUrl ? { audioUrl: req.audioUrl } : {}),
        externalMessageId: r.id,
        externalThreadId: req.to,
        authorId: req.to,
      },
    });
  }
  if (!req.keepBot) await pauseThread(req.tenantId, "WHATSAPP", req.to);
  await db.auditLog.create({ data: { tenantId: req.tenantId, actor: "USER", action: req.audit, reasoning: req.note, metadata: {} } });
  return { ok: true, id: r.id };
}

/** A file of this workspace's own storage: its address must be ours, and its type and size are read from what is stored, never from the caller. */
async function storedFile(tenantId: string, url: string): Promise<{ ok: true; url: string; type: string; size: number } | { ok: false; reason: "bad_url" | "missing" }> {
  const pathname = ownedPathname(tenantId, url);
  if (!pathname) return { ok: false, reason: "bad_url" };
  try {
    const stored = await head(pathname);
    return { ok: true, url, type: stored.contentType.split(";")[0].trim().toLowerCase(), size: stored.size };
  } catch {
    return { ok: false, reason: "missing" };
  }
}

/** A PDF or text document the owner attached, with an optional caption (G-63). Up to 12 MB (the chat's own limit; WhatsApp takes 100 MB). */
export async function sendWaDocument(req: { tenantId: string; to: string; url: string; caption?: string; filename?: string; now?: number }): Promise<FreeformResult | { ok: false; reason: "caption_long" | "filename_long" }> {
  const f = await storedFile(req.tenantId, req.url);
  if (!f.ok) return f;
  if (!(DOCUMENT_TYPES as readonly string[]).includes(f.type)) return { ok: false, reason: "type" };
  if (f.size <= 0 || f.size > DOCUMENT_MAX_BYTES) return { ok: false, reason: "too_big" };
  const built = documentBody({ url: f.url, caption: req.caption, filename: req.filename });
  if (!built.ok) return { ok: false, reason: built.reason === "caption_long" ? "caption_long" : "filename_long" };
  return sendWaFreeform({
    tenantId: req.tenantId,
    to: req.to,
    body: built.body,
    logText: logLine("document", [req.filename, req.caption].filter(Boolean).join(" - ")),
    audioUrl: f.url,
    audit: "app.whatsapp_send_document",
    note: "Sent a WhatsApp document.",
    now: req.now,
  });
}

/** A sticker: a WebP file of this workspace (up to 500 KB). */
export async function sendWaSticker(req: { tenantId: string; to: string; url: string; now?: number }): Promise<FreeformResult> {
  const f = await storedFile(req.tenantId, req.url);
  if (!f.ok) return f;
  if (f.type !== STICKER_TYPE) return { ok: false, reason: "type" };
  if (f.size <= 0 || f.size > STICKER_MAX_BYTES) return { ok: false, reason: "too_big" };
  const built = stickerBody(f.url);
  if (!built.ok) return { ok: false, reason: "failed" };
  return sendWaFreeform({ tenantId: req.tenantId, to: req.to, body: built.body, logText: logLine("sticker", ""), audioUrl: f.url, audit: "app.whatsapp_send_sticker", note: "Sent a WhatsApp sticker.", now: req.now });
}
