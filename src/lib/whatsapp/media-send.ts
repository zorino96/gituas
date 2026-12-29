// A picture or video (with an optional caption) from the shop's number to a WhatsApp buyer (G-7). The WhatsApp screen and the chat
// assistant call this one core, so the rules are the same everywhere: the number must be connected, the buyer's last message must be
// inside the 24-hour window, a buyer whose newest message is STOP is never written to, and the file must be one this workspace
// already has on Gituas storage (type and size are read from the stored file BEFORE Meta is asked). The bot stays out of the chat
// after a manual send, like any other manual WhatsApp message.
//
// WhatsApp's limits (Cloud API, image and video messages): image JPEG/PNG/WebP up to 5 MB, video MP4 or 3GPP up to 16 MB (H.264 + AAC),
// caption up to 1024 characters. The file goes as a link (our public storage address), like the product photos the bot already sends.

import { db } from "@/lib/db";
import { accountFor } from "@/lib/shop/meta-client";
import { ownedPathname } from "@/lib/shop/dm-media-send";
import { pauseThread } from "@/lib/shop/pause";
import { head } from "@/lib/storage";
import { sendWa } from "@/lib/whatsapp/cloud";
import { checkWaMedia, cleanWaCaption, waMediaBody, waMediaLogText, type WaSendKind } from "@/lib/whatsapp/media-rules";
import { askedToStopShop } from "@/lib/whatsapp/stop";

const DAY = 86_400_000;

export type WaMediaReason =
  | "not_connected"
  | "outside_window"
  | "opted_out"
  | "no_media"
  | "both"
  | "bad_url"
  | "missing"
  | "type"
  | "too_big"
  | "caption_too_long"
  | "failed";

export interface WaMediaRequest {
  tenantId: string;
  /** The buyer's wa_id (phone digits) or BSUID, as the WhatsApp conversation stores it (authorId). */
  to: string;
  /** A file of this workspace's media library (McpMedia id), or ... */
  mediaId?: string;
  /** ... an address on Gituas storage under this workspace (what the app's upload gives). Exactly one of the two. */
  url?: string;
  caption?: string;
  now?: number;
}

export type WaMediaSend = { ok: true; id: string | null; kind: WaSendKind } | { ok: false; reason: WaMediaReason; maxMb?: number; error?: string };

export async function sendWaMedia(req: WaMediaRequest): Promise<WaMediaSend> {
  const id = req.mediaId?.trim() ?? "";
  const raw = req.url?.trim() ?? "";
  if (id && raw) return { ok: false, reason: "both" };
  if (!id && !raw) return { ok: false, reason: "no_media" };
  const cap = cleanWaCaption(req.caption);
  if (!cap.ok) return { ok: false, reason: "caption_too_long" };

  const store = await db.store.findFirst({
    where: { tenantId: req.tenantId, waPhoneNumberId: { not: null } },
    select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true },
  });
  if (!store?.waPhoneNumberId || !store.waBusinessId) return { ok: false, reason: "not_connected" };
  const acc = await accountFor(store, "WHATSAPP");
  if (!acc) return { ok: false, reason: "not_connected" };

  // The 24-hour window and STOP, exactly as for a text: STOP is never written to.
  const last = await db.conversationMessage.findFirst({
    where: { storeId: store.id, platform: "WHATSAPP", direction: "INBOUND", authorId: req.to },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, content: true, intent: true },
  });
  const now = req.now ?? Date.now();
  if (!last || now - last.createdAt.getTime() > DAY) return { ok: false, reason: "outside_window" };
  if (await askedToStopShop(req.tenantId, last.content ?? "", last.intent)) return { ok: false, reason: "opted_out" };

  let url: string;
  let pathname: string | null;
  if (id) {
    const row = await db.mcpMedia.findFirst({ where: { id, tenantId: req.tenantId }, select: { url: true, pathname: true } });
    if (!row) return { ok: false, reason: "missing" };
    url = row.url;
    pathname = row.pathname;
  } else {
    url = raw;
    pathname = ownedPathname(req.tenantId, raw);
    if (!pathname) return { ok: false, reason: "bad_url" };
  }
  // Type and size come from what is really stored, never from what the caller says.
  let stored: { contentType: string; size: number };
  try {
    stored = await head(pathname);
  } catch {
    return { ok: false, reason: "missing" };
  }
  const check = checkWaMedia(stored.contentType, stored.size);
  if (!check.ok) return { ok: false, reason: check.reason, maxMb: check.maxMb };

  const r = await sendWa(acc.accountId, acc.token, req.to, waMediaBody(check.kind, url, cap.caption));
  if (!r.ok) return r.failure === "window" ? { ok: false, reason: "outside_window" } : { ok: false, reason: "failed", error: r.error };

  // The row looks like a buyer's media message ("[image] caption" + the file address in audioUrl), so the WhatsApp screen shows the picture.
  await db.conversationMessage.create({
    data: {
      storeId: store.id,
      platform: "WHATSAPP",
      channelType: "DM",
      direction: "OUTBOUND",
      status: "SENT",
      content: waMediaLogText(check.kind, cap.caption),
      audioUrl: url,
      externalMessageId: r.id,
      externalThreadId: req.to,
      authorId: req.to,
    },
  });
  await pauseThread(req.tenantId, "WHATSAPP", req.to);
  await db.auditLog.create({
    data: { tenantId: req.tenantId, actor: "USER", action: "app.whatsapp_send_media", reasoning: `Sent a WhatsApp ${check.kind}.`, metadata: { kind: check.kind, caption: !!cap.caption } },
  });
  return { ok: true, id: r.id, kind: check.kind };
}
