// A web push to a shop's own people, on the subscriptions they already made ("Notify me"). At most one an hour for the same
// matter of one workspace; the last one is remembered in the audit log, so a restart does not repeat it.

import { db } from "@/lib/db";
import { isLang, type Lang } from "@/lib/i18n/lang";
import { can } from "@/lib/workspace/roles";
import { sendPush } from "./send";

export type ShopMatter = "inbox" | `connection_${string}`;
export const SHOP_PUSH_GAP_MS = 3_600_000;

export interface ShopPush {
  title: string;
  body: string;
  /** A path inside the app. */
  url: string;
}

/** `make` gets the person's language and when this matter was last pushed (inside `lookBackMs`); null sends nothing. Never throws. */
export async function tellShop(tenantId: string, matter: ShopMatter, make: (lang: Lang, last: Date | null) => Promise<ShopPush | null> | ShopPush | null, now: Date = new Date(), lookBackMs: number = SHOP_PUSH_GAP_MS): Promise<boolean> {
  try {
    const action = `push.${matter}`;
    const subs = await db.pushSubscription.findMany({ where: { tenantId }, select: { userId: true }, distinct: ["userId"], take: 20 });
    if (!subs.length) return false;
    const last = await db.auditLog.findFirst({ where: { tenantId, action, createdAt: { gt: new Date(now.getTime() - lookBackMs) } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (last && now.getTime() - last.createdAt.getTime() < SHOP_PUSH_GAP_MS) return false;
    // Someone who left the workspace is told nothing.
    const members = await db.membership.findMany({ where: { tenantId, userId: { in: subs.map((s) => s.userId) } }, select: { userId: true, role: true } });
    const people = members.filter((m) => can(m.role, "engage"));
    if (!people.length) return false;
    const [stored, tenant] = await Promise.all([
      db.tenantUiLang.findUnique({ where: { tenantId }, select: { lang: true } }).catch(() => null),
      db.tenant.findUnique({ where: { id: tenantId }, select: { region: true } }),
    ]);
    const lang: Lang = stored && isLang(stored.lang) ? stored.lang : tenant?.region === "outside" ? "en" : "ckb";
    const push = await make(lang, last?.createdAt ?? null);
    if (!push) return false;
    // Claimed before it is sent. The row's id is the claim: of two runs at the same moment only one can write it.
    try {
      await db.auditLog.create({ data: { id: `${action}:${tenantId}:${Math.floor(now.getTime() / SHOP_PUSH_GAP_MS)}`, tenantId, actor: "SYSTEM", action, createdAt: now } });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") return false;
      throw e;
    }
    let sent = 0;
    for (const p of people) sent += await sendPush(p.userId, { ...push, tag: `${matter}-${tenantId}` }, { tenantId });
    return sent > 0;
  } catch (e) {
    console.error("[shop-push] failed:", e instanceof Error ? e.message : "unknown error");
    return false;
  }
}
