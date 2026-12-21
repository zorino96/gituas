// How much of the Telegram tool set a workspace's chat is offered: nothing while the switch is off (no query is made), the two base reads
// while no bot is connected, the whole set once one is.
import { telegramEnabledFor } from "@/lib/telegram/flag";

export type TelegramTier = false | "base" | "full";

export async function telegramToolTier(tenantId: string): Promise<TelegramTier> {
  if (!telegramEnabledFor(tenantId)) return false;
  try {
    const { db } = await import("@/lib/db");
    const bot = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true } });
    return bot ? "full" : "base";
  } catch {
    // A failed look-up never costs the turn its tools: the person can still ask how to connect.
    return "base";
  }
}
