// The shop pin for WhatsApp: saved on the shop's store, and sent to a buyer as a location message. The app screen and the
// chat assistant both call this core, so the rules are the same everywhere: the number must be connected, the pin must be set,
// the buyer's last message must be inside the 24-hour window, and a buyer whose newest message is STOP is never written to.
// The bot stays out of the chat after a manual send, like any other manual WhatsApp message.

import { db } from "@/lib/db";
import { accountFor } from "@/lib/shop/meta-client";
import { pauseThread } from "@/lib/shop/pause";
import { sendWaLocation } from "@/lib/whatsapp/cloud";
import { cleanShopPlace, parseShopPin, type ShopPin } from "@/lib/whatsapp/shop-location";
import { askedToStopShop } from "@/lib/whatsapp/stop";

const DAY = 86_400_000;

export type ShopLocationFailure = "not_connected" | "no_pin" | "bad_pin" | "outside_window" | "opted_out" | "failed";

/** The WhatsApp store of a workspace (the one that holds the number), with its shop pin. */
async function waStoreWithPin(tenantId: string) {
  return db.store.findFirst({
    where: { tenantId, waPhoneNumberId: { not: null } },
    select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true, shopLat: true, shopLng: true, shopPlace: true },
  });
}

/** The shop pin of this workspace, or null when no pin is set (or WhatsApp is not connected). */
export async function shopPinOf(tenantId: string): Promise<ShopPin | null> {
  const store = await waStoreWithPin(tenantId);
  if (!store || store.shopLat == null || store.shopLng == null) return null;
  return { lat: store.shopLat, lng: store.shopLng, place: store.shopPlace ?? null };
}

/**
 * Save (or, with an empty input, clear) the shop pin on the workspace's WhatsApp store. `input` is what the owner pasted:
 * coordinates or a Google Maps link (see parseShopPin).
 */
export async function setShopPin(tenantId: string, input: string, place: string): Promise<{ ok: true } | { ok: false; reason: "not_connected" | "bad_pin" }> {
  const store = await waStoreWithPin(tenantId);
  if (!store) return { ok: false, reason: "not_connected" };
  const text = (input ?? "").trim();
  if (!text) {
    await db.store.update({ where: { id: store.id }, data: { shopLat: null, shopLng: null, shopPlace: null } });
    return { ok: true };
  }
  const pin = parseShopPin(text);
  if (!pin) return { ok: false, reason: "bad_pin" };
  await db.store.update({ where: { id: store.id }, data: { shopLat: pin.lat, shopLng: pin.lng, shopPlace: cleanShopPlace(place) } });
  return { ok: true };
}

/**
 * Send the shop pin to one buyer (`to` is their phone digits or BSUID, as in the WhatsApp screen). `logText` is the line the
 * chat shows for it. Every refusal is a reason code; the callers turn it into their own words.
 */
export async function sendShopLocation(req: { tenantId: string; to: string; logText: string; now?: number }): Promise<{ ok: true; id: string | null } | { ok: false; reason: ShopLocationFailure; error?: string }> {
  const store = await waStoreWithPin(req.tenantId);
  if (!store?.waPhoneNumberId || !store.waBusinessId) return { ok: false, reason: "not_connected" };
  const acc = await accountFor(store, "WHATSAPP");
  if (!acc) return { ok: false, reason: "not_connected" };
  if (store.shopLat == null || store.shopLng == null) return { ok: false, reason: "no_pin" };

  const last = await db.conversationMessage.findFirst({
    where: { storeId: store.id, platform: "WHATSAPP", direction: "INBOUND", authorId: req.to },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, content: true, intent: true },
  });
  const now = req.now ?? Date.now();
  if (!last || now - last.createdAt.getTime() > DAY) return { ok: false, reason: "outside_window" };
  if (await askedToStopShop(req.tenantId, last.content ?? "", last.intent)) return { ok: false, reason: "opted_out" };

  const pin: ShopPin = { lat: store.shopLat, lng: store.shopLng, place: store.shopPlace ?? null };
  const r = await sendWaLocation(acc.accountId, acc.token, req.to, pin);
  if (!r.ok) return r.failure === "window" ? { ok: false, reason: "outside_window" } : { ok: false, reason: "failed", error: r.error };

  await db.conversationMessage.create({
    data: { storeId: store.id, platform: "WHATSAPP", channelType: "DM", direction: "OUTBOUND", status: "SENT", content: req.logText, externalMessageId: r.id, externalThreadId: req.to, authorId: req.to },
  });
  await pauseThread(req.tenantId, "WHATSAPP", req.to);
  await db.auditLog.create({
    data: { tenantId: req.tenantId, actor: "USER", action: "app.whatsapp_send_location", reasoning: "Sent the shop location to a WhatsApp buyer.", metadata: {} },
  });
  return { ok: true, id: r.id };
}
