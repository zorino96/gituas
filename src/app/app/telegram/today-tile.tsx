// The Today tile "Telegram: N chats need you". Rendered by the Today page only when the Telegram flag is on for the workspace;
// shows only when a bot is connected. Never throws: a failed read shows no tile.
import Link from "next/link";
import { Send } from "lucide-react";

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { telegramPageWords } from "@/lib/i18n/telegram-page";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { ownerAlertsEnabledFor } from "@/lib/telegram/owner-flag";
import { AlertsTip } from "./alerts-tip";

const NEEDS_YOU = new Set(["needs_you", "unclear", "ai_limit"]);
const SINCE_MS = 30 * 86_400_000;

/** Chats whose last message is a buyer's message the bot sent to the "needs you" pile (same rule as the inbox). */
export async function countTelegramNeedYou(storeId: string): Promise<number> {
  const rows = await db.conversationMessage.findMany({
    where: { storeId, platform: "TELEGRAM", createdAt: { gt: new Date(Date.now() - SINCE_MS) } },
    orderBy: { createdAt: "desc" },
    distinct: ["authorId"],
    take: 1000,
    select: { direction: true, outcomeReason: true },
  });
  return rows.filter((r) => r.direction === "INBOUND" && !!r.outcomeReason && NEEDS_YOU.has(r.outcomeReason)).length;
}

export async function TodayTelegram({ tenantId, lang }: { tenantId: string; lang: Lang }) {
  if (!telegramEnabledFor(tenantId)) return null;
  let n: number;
  let tip = false;
  try {
    // Owner alerts (PLAN-3): the owner chat is read only while the flag is on for this workspace.
    const alerts = ownerAlertsEnabledFor(tenantId);
    const store = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true, ...(alerts ? { tgOwnerChatId: true } : {}) } });
    if (!store) return null;
    n = await countTelegramNeedYou(store.id);
    tip = alerts && n > 0 && !store.tgOwnerChatId;
  } catch {
    return null;
  }
  const tile = (
    <div className="gm-stats" style={{ marginBottom: 14 }}>
      <Link href="/app/telegram" className={`gm-stat ${n ? "hot" : ""}`}>
        <span className="gm-stat-icon" aria-hidden="true"><Send /></span>
        <b>{n}</b>
        <span>{telegramPageWords(lang).today.needYou}</span>
      </Link>
    </div>
  );
  if (!tip) return tile;
  return (
    <>
      {tile}
      <AlertsTip />
    </>
  );
}
