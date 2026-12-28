// What the chat screens (a new chat, and a stored one) and the Today page know about the connected accounts: the four social
// accounts, the WhatsApp number, and where the first Facebook or Instagram connection goes on to.

import { mediaNotInPlan } from "@/lib/ai/not-in-plan";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { connectFirstMode, type FirstScreenConnections } from "@/lib/chat/connect-first";
import { db } from "@/lib/db";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { profileEnabled } from "@/lib/shop/profile-shared";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { isOutsideShop } from "@/lib/workspace/outside";
import { loadConnections } from "../data";

/** Whether the workspace has a WhatsApp number connected. A read that fails counts as connected: nobody is nagged on a guess. */
export async function hasWhatsAppNumber(tenantId: string): Promise<boolean> {
  try {
    return !!(await db.store.findFirst({ where: { tenantId, waPhoneNumberId: { not: null } }, select: { id: true } }));
  } catch {
    return true;
  }
}

/** Whether the workspace has a Telegram bot connected. Only asked while Telegram is on for it; a failed read counts as not connected. */
export async function hasTelegramBot(tenantId: string): Promise<boolean> {
  if (!telegramEnabledFor(tenantId)) return false;
  try {
    return !!(await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true } }));
  } catch {
    return false;
  }
}

export async function loadChatConnections(tenantId: string, conns?: Awaited<ReturnType<typeof loadConnections>>, opts: { light?: boolean } = {}): Promise<FirstScreenConnections> {
  const [c, whatsapp, telegram] = await Promise.all([conns ?? loadConnections(tenantId), hasWhatsAppNumber(tenantId), hasTelegramBot(tenantId)]);
  // `telegram` is a key only for a workspace with a bot, so every other workspace gets exactly the old object.
  const base: FirstScreenConnections = { facebook: !!c.META_FACEBOOK.connected, instagram: !!c.META_INSTAGRAM.connected, tiktok: !!c.TIKTOK?.connected, youtube: !!c.YOUTUBE?.connected, whatsapp, ...(telegram ? { telegram } : {}), ...(telegramEnabledFor(tenantId) ? { telegramOn: true } : {}) };
  // A screen that only needs to know "is the connect step shown?" (a stored chat) stops here when something is connected: no more queries.
  if (opts.light && connectFirstMode(base) === null) return base;
  const [noStoreYet, tiktokSoon, outside] = await Promise.all([
    // The first Facebook or Instagram connection of a shop with no store yet goes on to the setup interview (when it is switched on);
    // a count that cannot be read just keeps the old landing place.
    profileEnabled() ? db.store.count({ where: { tenantId } }).then((n) => n === 0, () => false) : false,
    tiktokConnectSoon(tenantId).catch(() => true),
    isOutsideShop(tenantId),
  ]);
  return { ...base, setupFirst: noStoreYet, tiktokSoon, ...(outside ? { outside } : {}) };
}

/** Whether the plan has AI pictures and AI videos, for the example buttons of an empty chat. Limits that cannot be read hide nothing. */
export async function loadMediaInPlan(tenantId: string): Promise<{ pictures: boolean; videos: boolean }> {
  const none = mediaNotInPlan(await limitsOf(tenantId).catch(() => null));
  return { pictures: !none.pictures, videos: !none.videos };
}
