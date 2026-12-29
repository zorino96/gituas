// "Shall I turn your bot on?": a shop that connected a Page, an Instagram account or a WhatsApp number and never switched automatic
// replies on (they start off). 28 of the first 36 shops stopped there (2026-12-13), so the chat and the Today page ask, and one tap does it.

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { SHOP_LIMITS } from "@/lib/shop/plans";
import { workspacePlan } from "@/lib/shop/tenant-plans";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { isOutsideShop } from "@/lib/workspace/outside";

export interface BotOff {
  /** Different people whose comment or message got no automatic answer in the last 7 days because the switch is off. */
  waiting: number;
  /**
   * Outside Iraq only, with a Page or an Instagram account to comment on: after "yes" the card says how to see the first answer.
   * `posts` is how many of the newest posts the Free plan answers; null when the plan is not Free.
   * `days` is how old a post may be and still get automatic replies.
   */
  first?: { posts: number | null; days: number };
}

/**
 * Connected shops of the workspace whose switch is off, or where only the owner's rules answer (Store.rulesOnly). A paused one is
 * left out: it has to be reconnected, not switched on.
 */
const offStores = (tenantId: string) => ({
  tenantId,
  AND: [{ OR: [{ automationEnabled: false }, { rulesOnly: true }] }],
  pausedReason: null,
  OR: [
    { fbPageId: { not: null } },
    { igUserId: { not: null } },
    { waPhoneNumberId: { not: null } },
    // A shop with only a Telegram bot is connected too, while Telegram is on for the workspace.
    ...(telegramEnabledFor(tenantId) ? [{ tgBotId: { not: null } }] : []),
  ],
});

async function firstResultOf(tenantId: string): Promise<BotOff["first"]> {
  if (!(await isOutsideShop(tenantId))) return undefined;
  // A WhatsApp number or a Telegram bot alone has no post to comment under.
  // With several such shops the shortest time is said, so the post works whichever Page it is on.
  const commented = await db.store.findFirst({ where: { ...offStores(tenantId), OR: [{ fbPageId: { not: null } }, { igUserId: { not: null } }] }, orderBy: { expiryDays: "asc" }, select: { expiryDays: true } });
  if (!commented) return undefined;
  const plan = await workspacePlan(tenantId).catch(() => null);
  return { posts: plan?.name === "FREE" ? SHOP_LIMITS.FREE.posts : null, days: commented.expiryDays };
}

/** Null when there is nothing to ask. A read that fails asks nothing. */
export async function botOffOf(tenantId: string, now = Date.now()): Promise<BotOff | null> {
  try {
    const stores = await db.store.findMany({ where: offStores(tenantId), select: { id: true }, take: 20 });
    if (!stores.length) return null;
    const people = await db.conversationMessage
      .groupBy({
        by: ["authorId"],
        where: { storeId: { in: stores.map((s) => s.id) }, direction: "INBOUND", outcomeReason: { in: ["store_off", "rules_only"] }, authorId: { not: null }, createdAt: { gt: new Date(now - 7 * 86_400_000) } },
      })
      .catch(() => []);
    const first = await firstResultOf(tenantId).catch(() => undefined);
    return { waiting: people.length, ...(first ? { first } : {}) };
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
  const stores = await db.store.findMany({ where: offStores(tenantId), select: { id: true, defaultDm: true, rulesOnly: true }, take: 20 });
  for (const s of stores) {
    await db.store.update({ where: { id: s.id }, data: { automationEnabled: true, commentRepliesOff: false, aiReplies: true, ...(s.rulesOnly ? { rulesOnly: false } : {}), ...(s.defaultDm?.trim() ? {} : { defaultDm: FIRST_DM[lang] }) } });
  }
  return stores.length;
}
