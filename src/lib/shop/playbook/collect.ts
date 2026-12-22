// What one shop's playbook is built from: the last 30 days of its chats and orders, or less when the owner reset it.
// Every text is scrubbed here, so nothing that identifies a buyer goes further.
import { db } from "@/lib/db";
import { scrub } from "@/lib/orders/ai-audience";
import { zoneOf } from "@/lib/time-zone";

const WINDOW_MS = 30 * 86_400_000;
const ROWS = 200;

export type Collected = {
  zone: string;
  messages: { text: string; intent: string | null; at: number; from: string | null; reason: string | null }[];
  /** Buyer keys of the orders the chats opened. */
  orderKeys: Set<string>;
  replies: { text: string; to: string | null }[];
  shop: { noDeliveryFee: boolean; noLocation: boolean; noPaymentInfo: boolean; noSizes: boolean; noPhotos: boolean };
};

export async function collectPlaybook(tenantId: string, storeId: string, resetAt: Date | null, now: Date): Promise<Collected> {
  const since = new Date(Math.max(now.getTime() - WINDOW_MS, resetAt?.getTime() ?? 0));
  const [store, messages, orders, jobs] = await Promise.all([
    db.store.findUnique({
      where: { id: storeId },
      select: {
        deliveryFeeMinor: true,
        deliveryCityFees: true,
        shopLat: true,
        shopPlace: true,
        tenant: { select: { region: true, timeZone: true } },
        profile: { select: { facts: true } },
        products: { where: { active: true }, select: { photos: true, variants: { select: { label: true } } }, take: 100 },
      },
    }),
    db.conversationMessage.findMany({
      where: { storeId, direction: "INBOUND", content: { not: null }, createdAt: { gt: since } },
      orderBy: { createdAt: "desc" },
      take: ROWS,
      select: { content: true, intent: true, createdAt: true, authorId: true, outcomeReason: true },
    }),
    db.order.findMany({
      where: { tenantId, storeId, source: { not: "MANUAL" }, status: { notIn: ["CANCELLED", "RETURNED"] }, buyerKey: { not: null }, createdAt: { gt: since } },
      select: { buyerKey: true },
    }),
    db.outboxJob.findMany({
      where: { storeId, status: "SENT", kind: { in: ["PUBLIC_REPLY", "PRIVATE_REPLY", "DM_ANSWER"] }, updatedAt: { gt: since } },
      orderBy: { updatedAt: "desc" },
      take: ROWS,
      select: { payload: true, recipientId: true },
    }),
  ]);
  const products = store?.products ?? [];
  const facts = Array.isArray(store?.profile?.facts) ? (store.profile.facts as { k?: unknown; on?: unknown }[]) : [];
  return {
    zone: zoneOf(store?.tenant),
    messages: messages
      .map((m) => ({ text: scrub(m.content ?? ""), intent: m.intent, at: m.createdAt.getTime(), from: m.authorId, reason: m.outcomeReason }))
      .filter((m) => m.text),
    orderKeys: new Set(orders.flatMap((o) => (o.buyerKey ? [o.buyerKey] : []))),
    replies: jobs
      .map((j) => {
        const p = (j.payload ?? {}) as { message?: { text?: unknown }; fallbackText?: unknown };
        const text = typeof p.message?.text === "string" ? p.message.text : typeof p.fallbackText === "string" ? p.fallbackText : "";
        return { text: scrub(text), to: j.recipientId };
      })
      .filter((r) => r.text),
    shop: {
      noDeliveryFee: store?.deliveryFeeMinor == null && !store?.deliveryCityFees,
      noLocation: store?.shopLat == null && !store?.shopPlace,
      noPaymentInfo: !facts.some((f) => f?.k === "payment" && f.on !== false),
      noSizes: products.some((p) => !p.variants.some((v) => v.label.trim())),
      noPhotos: products.some((p) => !p.photos.length),
    },
  };
}
