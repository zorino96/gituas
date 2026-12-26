// WhatsApp Cloud API webhooks for the shop (the Gituas Chat Meta app).
//
//   GET  — subscription handshake: hub.verify_token must equal WA_VERIFY_TOKEN.
//   POST — X-Hub-Signature-256 HMAC with WHATSAPP_APP_SECRET; each buyer message
//          is stored once and handed to the shop pipeline, and a reply the
//          merchant sent from the WhatsApp Business app pauses that thread.
//
// Configure in the Gituas Chat app → WhatsApp → Configuration, field `messages`
// (and `smb_message_echoes`, `history` and `smb_app_state_sync` for numbers that stay on the WhatsApp Business app: G-30). Template changes (G-26) come on the fields
// `message_template_status_update`, `message_template_quality_update` and `template_category_update`. Delivery statuses and reactions (G-66, G-67) arrive on `messages` too.

import { createHmac, timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { opsLog } from "@/lib/ops-log";
import { buyerMediaOn, pendingMedia, readBuyerMedia } from "@/lib/shop/buyer-media";
import { pauseThread } from "@/lib/shop/pause";
import { processMessage } from "@/lib/shop/pipeline";
import { transcribeVoiceNote } from "@/lib/shop/voice-note";
import type { DmMedia } from "@/lib/shop/webhook-parse";
import { WA_VERIFY_TOKEN } from "@/lib/whatsapp/cloud";
import { applyContacts, importHistory, recordEcho } from "@/lib/whatsapp/history-import";
import { applyIdentityChange, resolveThreadKey } from "@/lib/whatsapp/identity";
import { storeWaMedia } from "@/lib/whatsapp/media";
import { recordReaction, recordStatus } from "@/lib/whatsapp/status";
import { recordTemplateEvent } from "@/lib/whatsapp/template-events";
import { parseWaPayload, type WaEvent } from "@/lib/whatsapp/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === WA_VERIFY_TOKEN) {
    return new NextResponse(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("forbidden", { status: 403 });
}

function signatureValid(raw: string, header: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!secret || !header?.startsWith("sha256=")) return false;
  const got = Buffer.from(header.slice("sha256=".length), "hex");
  const expected = Buffer.from(createHmac("sha256", secret).update(raw).digest("hex"), "hex");
  return expected.length === got.length && timingSafeEqual(expected, got);
}

/** Store a buyer message once; Meta redelivers, and the unique key makes the second copy a no-op. */
async function ingest(storeId: string, ev: Extract<WaEvent, { kind: "message" }>, shared: DmMedia | null): Promise<string | null> {
  // The thread key is the buyer's phone; a buyer WhatsApp shows only by BSUID is keyed on that (and joins its phone thread later).
  const key = await resolveThreadKey(storeId, { phone: ev.from, userId: ev.userId });
  if (!key) return null;
  try {
    const row = await db.conversationMessage.create({
      data: {
        storeId,
        platform: "WHATSAPP",
        channelType: "DM",
        direction: "INBOUND",
        status: "RECEIVED",
        content: ev.text,
        externalMessageId: ev.messageId,
        // The BSUID rides in externalThreadId so a BSUID-only message can find this thread again.
        externalThreadId: ev.userId ?? key,
        authorId: key,
        authorHandle: ev.from ?? ev.username ?? ev.name,
        authorName: ev.name,
        // The Click-to-WhatsApp ad the buyer tapped, on the message that started the chat (null for every other message).
        ...(ev.referral ? { referral: ev.referral as unknown as Prisma.InputJsonValue } : {}),
        ...(shared ? { transcript: pendingMedia(shared) } : {}),
      },
      select: { id: true },
    });
    return row.id;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return null;
    throw e;
  }
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (!signatureValid(raw, req.headers.get("x-hub-signature-256"))) {
    await opsLog("webhook_bad_signature", "Webhook POST rejected: bad or missing signature.", { source: "whatsapp" });
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const stores = new Map<string, { id: string; tenantId: string } | null>();
  const wabas = new Map<string, string | null>();
  for (const ev of parseWaPayload(body)) {
    if (ev.kind === "template") {
      // A template changed (status, quality, category): it belongs to the account, not to a phone number.
      if (!wabas.has(ev.wabaId)) wabas.set(ev.wabaId, (await db.store.findFirst({ where: { waBusinessId: ev.wabaId }, select: { tenantId: true } }))?.tenantId ?? null);
      const tenantId = wabas.get(ev.wabaId);
      if (tenantId) await recordTemplateEvent(tenantId, ev).catch((e) => console.error("[whatsapp] template event failed:", e instanceof Error ? e.message : "unknown error"));
      continue;
    }
    if (!stores.has(ev.phoneNumberId)) {
      stores.set(ev.phoneNumberId, await db.store.findFirst({ where: { waPhoneNumberId: ev.phoneNumberId }, select: { id: true, tenantId: true } }));
    }
    const store = stores.get(ev.phoneNumberId);
    if (!store) continue;
    if (ev.kind === "echo") {
      // The merchant answered on the phone: the bot rests in that chat (pause.ts). A buyer shown only by BSUID is found by their thread key.
      const key = await resolveThreadKey(store.id, { phone: ev.to, userId: ev.toUserId ?? null });
      if (key) await pauseThread(store.tenantId, "WHATSAPP", key);
      continue;
    }
    if (ev.kind === "echoed") {
      // What the merchant typed on the phone (or deleted, or edited) shows in the inbox; a picture is copied like a buyer's.
      const id = await recordEcho(store.id, ev).catch((e) => {
        console.error("[whatsapp] echo failed:", e instanceof Error ? e.message : "unknown error");
        return null;
      });
      const media = ev.change.op === "add" ? ev.change.media : undefined;
      if (id && media) after(async () => void (await storeWaMedia(id, store.id, media)));
      continue;
    }
    if (ev.kind === "history") {
      // The 180 days of chats the business app shares once after onboarding. Stored settled: the bot never answers them.
      await importHistory(store.id, ev).catch((e) => console.error("[whatsapp] history import failed:", e instanceof Error ? e.message : "unknown error"));
      continue;
    }
    if (ev.kind === "contacts") {
      await applyContacts(store.id, ev).catch((e) => console.error("[whatsapp] contacts sync failed:", e instanceof Error ? e.message : "unknown error"));
      continue;
    }
    if (ev.kind === "status") {
      // Sent / delivered / read / failed for a message we sent (G-66): recorded, never answered.
      await recordStatus(store.id, ev);
      continue;
    }
    if (ev.kind === "reaction") {
      // A buyer's emoji on one of our messages (G-67): not a message, opens no window, is never answered.
      await recordReaction(store.id, ev);
      continue;
    }
    if (ev.kind === "identity") {
      await applyIdentityChange(store.id, ev).catch((e) => console.error("[whatsapp] identity change failed:", e instanceof Error ? e.message : "unknown error"));
      continue;
    }
    const mediaOn = buyerMediaOn(store.tenantId);
    const shared: DmMedia | null = mediaOn && ev.media ? { kind: ev.media.type === "document" ? "other" : ev.media.type } : null;
    const id = await ingest(store.id, ev, shared);
    if (id) {
      const audioId = ev.audioId;
      const media = ev.media;
      const payload = ev.payload ?? null;
      after(async () => {
        // A photo, video, document or sticker is copied to our storage (WhatsApp's media id expires) while the answer is worked out.
        // storeWaMedia never throws.
        const kept = media ? storeWaMedia(id, store.id, media) : null;
        // A voice note is read first, so the AI answers its words.
        if (audioId) await transcribeVoiceNote(id, store.id, { kind: "wa", mediaId: audioId });
        // A picture is read from our own copy, once it is there.
        if (shared) await readBuyerMedia(id, store.id, shared, { kept: kept ?? undefined });
        await processMessage(id, { payload, ...(mediaOn ? { wait: true } : {}) }).catch((e) => console.error("[shop] whatsapp processing failed:", e instanceof Error ? e.message : "unknown error"));
        await kept;
      });
    }
  }
  // Always 200 quickly so Meta doesn't retry/back off.
  return NextResponse.json({ received: true });
}
