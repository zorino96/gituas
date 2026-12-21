// "Shall I turn your bot on?": a shop that connected a Page, an Instagram account or a WhatsApp number and never switched automatic
// replies on (they start off). 28 of the first 36 shops stopped there (2026-12-13), so the chat and the Today page ask, and one tap does it.

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { telegramEnabledFor } from "@/lib/telegram/flag";

export interface BotOff {
  /** Different people whose comment or message got no automatic answer in the last 7 days because the switch is off. */
  waiting: number;
}

/** Connected shops of the workspace whose switch is off. A paused one is left out: it has to be reconnected, not switched on. */
const offStores = (tenantId: string) => ({
  tenantId,
  automationEnabled: false,
  pausedReason: null,
  OR: [
    { fbPageId: { not: null } },
    { igUserId: { not: null } },
    { waPhoneNumberId: { not: null } },
    // A shop with only a Telegram bot is connected too, while Telegram is on for the workspace.
    ...(telegramEnabledFor(tenantId) ? [{ tgBotId: { not: null } }] : []),
  ],
});

/** Null when there is nothing to ask. A read that fails asks nothing. */
export async function botOffOf(tenantId: string, now = Date.now()): Promise<BotOff | null> {
  try {
    const stores = await db.store.findMany({ where: offStores(tenantId), select: { id: true }, take: 20 });
    if (!stores.length) return null;
    const people = await db.conversationMessage
      .groupBy({
        by: ["authorId"],
        where: { storeId: { in: stores.map((s) => s.id) }, direction: "INBOUND", outcomeReason: "store_off", authorId: { not: null }, createdAt: { gt: new Date(now - 7 * 86_400_000) } },
      })
      .catch(() => []);
    return { waiting: people.length };
  } catch {
    return null;
  }
}

/** What a buyer who asks under a post gets by message while the shop has no product on that post and wrote no text of its own. */
const FIRST_DM: Record<Lang, string> = {
  ckb: "سڵاو، بەخێربێیت! پرسیارەکەت گەیشت. تکایە بنووسە کام بەرهەمت دەوێت، تا وەڵامت بدەینەوە.",
  ar: "أهلاً وسهلاً! وصلنا سؤالك. اكتب لنا أي منتج تريد حتى نجيبك.",
  en: "Hello and welcome! We got your question. Tell us which product you want and we will answer you.",
};

/**
 * Turns the bot on in every connected shop of the workspace: automatic replies, the AI answers (without them a shop with no products
 * answers almost nothing) and, where the owner wrote none, the first message for a question under a post. Returns how many were turned on.
 */
export async function startBot(tenantId: string, lang: Lang): Promise<number> {
  const stores = await db.store.findMany({ where: offStores(tenantId), select: { id: true, defaultDm: true }, take: 20 });
  for (const s of stores) {
    await db.store.update({ where: { id: s.id }, data: { automationEnabled: true, commentRepliesOff: false, aiReplies: true, ...(s.defaultDm?.trim() ? {} : { defaultDm: FIRST_DM[lang] }) } });
  }
  return stores.length;
}
