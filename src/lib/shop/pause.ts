import { db } from "@/lib/db";
import type { ShopPlatform } from "./meta-client";

/** How long the bot stays out of a chat after the merchant's own message. Every further message by hand starts it again. */
export const BOT_REST_MS = 30 * 60_000;

/** The pauses in force now: one with no end (a comment answered by hand, an owner's rule, "stay out of this chat") or one not over yet. */
export const activePause = (now: Date = new Date()) => ({ OR: [{ until: null }, { until: { gt: now } }] });

/**
 * The merchant answered this thread by hand. A chat: the bot rests for BOT_REST_MS and then answers again (owner, 2026-12-13: one
 * answer by hand used to silence it for good). A comment (`forGood`): automation stays out of it from now on.
 * A pause that has no end is never shortened; `createdAt` is always the latest answer by hand.
 */
export async function pauseThread(tenantId: string, platform: ShopPlatform, threadKey: string, opts: { forGood?: boolean } = {}): Promise<void> {
  const now = new Date();
  const until = opts.forGood ? null : new Date(now.getTime() + BOT_REST_MS);
  const row = await db.threadPause.upsert({
    where: { tenantId_platform_threadKey: { tenantId, platform, threadKey } },
    create: { tenantId, platform, threadKey, until },
    update: { createdAt: now, ...(opts.forGood ? { until: null } : {}) },
    select: { id: true },
  });
  if (!opts.forGood) await db.threadPause.updateMany({ where: { id: row.id, until: { not: null } }, data: { until } });
}

/** The owner asked for the bot back in this chat. */
export async function resumeThread(tenantId: string, platform: ShopPlatform, threadKey: string): Promise<void> {
  await db.threadPause.deleteMany({ where: { tenantId, platform, threadKey } });
}
