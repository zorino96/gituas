// What the chat screens (a new chat, and a stored one) and the Today page know about the connected accounts: the four social
// accounts, the WhatsApp number, and where the first Facebook or Instagram connection goes on to.

import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { connectFirstMode, type FirstScreenConnections } from "@/lib/chat/connect-first";
import { db } from "@/lib/db";
import { profileEnabled } from "@/lib/shop/profile-shared";
import { loadConnections } from "../data";

/** Whether the workspace has a WhatsApp number connected. A read that fails counts as connected: nobody is nagged on a guess. */
export async function hasWhatsAppNumber(tenantId: string): Promise<boolean> {
  try {
    return !!(await db.store.findFirst({ where: { tenantId, waPhoneNumberId: { not: null } }, select: { id: true } }));
  } catch {
    return true;
  }
}

export async function loadChatConnections(tenantId: string, conns?: Awaited<ReturnType<typeof loadConnections>>, opts: { light?: boolean } = {}): Promise<FirstScreenConnections> {
  const [c, whatsapp] = await Promise.all([conns ?? loadConnections(tenantId), hasWhatsAppNumber(tenantId)]);
  const base = { facebook: !!c.META_FACEBOOK.connected, instagram: !!c.META_INSTAGRAM.connected, tiktok: !!c.TIKTOK?.connected, youtube: !!c.YOUTUBE?.connected, whatsapp };
  // A screen that only needs to know "is the connect step shown?" (a stored chat) stops here when something is connected: no more queries.
  if (opts.light && connectFirstMode(base) === null) return base;
  const [noStoreYet, tiktokSoon] = await Promise.all([
    // The first Facebook or Instagram connection of a shop with no store yet goes on to the setup interview (when it is switched on);
    // a count that cannot be read just keeps the old landing place.
    profileEnabled() ? db.store.count({ where: { tenantId } }).then((n) => n === 0, () => false) : false,
    tiktokConnectSoon(tenantId).catch(() => true),
  ]);
  return { ...base, setupFirst: noStoreYet, tiktokSoon };
}
