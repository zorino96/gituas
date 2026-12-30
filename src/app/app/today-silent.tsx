import Link from "next/link";

import { db } from "@/lib/db";
import { BOT_FIX, sideNames } from "@/lib/i18n/bot-fix-words";
import type { Lang } from "@/lib/i18n/lang";
import { brokenSides } from "@/lib/shop/broken";

/** The reasons for silence that the owner can end with one tap. */
const WHY = ["ai_limit", "no_product", "daily_cap", "post_slots", "post_expired"];

async function load(tenantId: string, storeId?: string) {
  const stores = await db.store.findMany({ where: { tenantId, ...(storeId ? { id: storeId } : {}) }, select: { id: true, pausedReason: true, aiReplies: true, automationEnabled: true }, take: 20 });
  if (!stores.length) return null;
  const rows = await db.conversationMessage.groupBy({
    by: ["outcomeReason", "channelType"],
    where: { storeId: { in: stores.map((s) => s.id) }, direction: "INBOUND", outcomeReason: { in: WHY }, createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) } },
    _count: { _all: true },
  });
  return { stores, rows };
}

/**
 * Why the bot is silent and what to press: a refused Meta connection (Today only; Automation has its own line), and the last
 * week's messages left without an answer for a reason the owner can end. A read that fails shows nothing.
 */
export async function TodaySilent({ tenantId, lang, storeId, connection = true }: { tenantId: string; lang: Lang; storeId?: string; connection?: boolean }) {
  const data = await load(tenantId, storeId).catch(() => null);
  if (!data) return null;
  const w = BOT_FIX[lang];
  const broken = connection ? [...new Set(data.stores.flatMap((s) => brokenSides(s.pausedReason)))] : [];
  const count = (reason: string, comment?: boolean) =>
    data.rows.filter((r) => r.outcomeReason === reason && (comment === undefined || (r.channelType === "COMMENT") === comment)).reduce((n, r) => n + r._count._all, 0);

  const smartOff = data.stores.find((s) => s.automationEnabled && !s.aiReplies);
  const automation = smartOff ? `/app/automation?store=${encodeURIComponent(smartOff.id)}` : "/app/automation";
  const noProduct = smartOff
    ? { href: automation, cta: w.noProductSmart }
    : count("no_product", true)
      ? { href: "/app/automation", cta: w.noProductPost }
      : { href: "/app/products", cta: w.noProductProducts };
  const lines = [
    { n: count("ai_limit"), text: w.aiLimit, href: "/app/billing", cta: w.aiLimitCta },
    { n: count("no_product"), text: w.noProduct, ...noProduct },
    { n: count("daily_cap"), text: w.dailyCap, href: "/app/billing", cta: w.plansCta },
    { n: count("post_slots"), text: w.postSlots, href: "/app/billing", cta: w.plansCta },
    { n: count("post_expired"), text: w.postExpired, href: "/app/automation", cta: w.daysCta },
  ].filter((l) => l.n > 0);

  return (
    <>
      {broken.length > 0 && (
        <div className="gm-card" style={{ marginBottom: 14 }}>
          <b className="kufi">{w.stoppedTitle(sideNames(lang, broken))}</b>
          <p className="gm-sub" style={{ margin: "4px 0 10px" }}>{w.stoppedBody(sideNames(lang, broken))}</p>
          <Link href="/app/settings" className="gm-btn">{w.reconnect}</Link>
        </div>
      )}
      {lines.length > 0 && (
        <div className="gm-card" style={{ marginBottom: 14 }}>
          <b className="kufi">{w.silentTitle}</b>
          {lines.map((l) => (
            <p key={l.text(0)} className="gm-sub" style={{ margin: "6px 0 0" }}>
              {l.text(l.n)}{" "}
              <Link href={l.href} className="gm-link">
                {l.cta}
              </Link>
            </p>
          ))}
        </div>
      )}
    </>
  );
}
