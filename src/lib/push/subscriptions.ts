// Saving and removing a browser's push subscription. The person and the workspace come from the session, never from the body.

import { z } from "zod";

import { db } from "@/lib/db";

/** The browsers' own push services. The server later POSTs to the saved endpoint, so any other host would be an open request relay. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];

export function isPushServiceUrl(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
    return PUSH_HOSTS.some((re) => re.test(u.hostname.toLowerCase()));
  } catch {
    return false;
  }
}

/** What the browser's PushSubscription.toJSON() gives. The endpoint must be https on a known push service. */
export const SubscribeBody = z.object({
  endpoint: z.string().url().max(1000).startsWith("https://").refine(isPushServiceUrl, "Unknown push service"),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(10).max(100) }),
});
export const UnsubscribeBody = z.object({ endpoint: z.string().url().max(1000) });

/** A person may have this many browsers; the oldest are dropped past it. */
export const MAX_PER_USER = 10;

/**
 * Saves the browser for this person and workspace. The endpoint is unique: the same browser subscribing again (or another person
 * signing in on the same browser) updates the one row instead of making a second.
 */
export async function saveSubscription(who: { tenantId: string; userId: string }, sub: z.infer<typeof SubscribeBody>, userAgent: string | null): Promise<void> {
  const data = { tenantId: who.tenantId, userId: who.userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent: userAgent?.slice(0, 300) ?? null, failCount: 0 };
  await db.pushSubscription.upsert({ where: { endpoint: sub.endpoint }, create: { endpoint: sub.endpoint, ...data }, update: data });
  const rows = await db.pushSubscription.findMany({ where: { userId: who.userId }, orderBy: { createdAt: "desc" }, select: { id: true }, skip: MAX_PER_USER });
  if (rows.length) await db.pushSubscription.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
}

/** Removes this person's row for the endpoint (another person's is never touched). */
export async function removeSubscription(who: { userId: string }, endpoint: string): Promise<void> {
  await db.pushSubscription.deleteMany({ where: { endpoint, userId: who.userId } });
}
