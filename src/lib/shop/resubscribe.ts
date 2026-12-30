// A Page or Instagram account whose notifications Meta did not switch on at connect (oauth/gaps.ts) is asked for again by the
// minute cron, later after every refusal. Without them no comment or message ever arrives. What was tried is kept in audit rows.

import { db } from "@/lib/db";
import { CONNECTED, NOT_SUBSCRIBED, SUBSCRIBED } from "@/lib/oauth/gaps";
import { accountFor, subscribeWebhooks, type MetaPlatform } from "./meta-client";

const RETRY = "integrations.webhook_retry";
const HOUR = 3_600_000;
/** How long after the failure, and then after each try, the next one comes. After the last one the person connects again. */
const WAIT_MS = [HOUR / 6, HOUR, 4 * HOUR, 12 * HOUR, 24 * HOUR, 24 * HOUR];
const BACK_MS = 7 * 24 * HOUR;
const PER_RUN = 3;

type Meta = { provider?: MetaPlatform; accountId?: string } | null;

export async function retrySubscriptions(now: Date = new Date()): Promise<number> {
  const failures = await db.auditLog.findMany({
    where: { action: NOT_SUBSCRIBED, createdAt: { gt: new Date(now.getTime() - BACK_MS) } },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, tenantId: true, metadata: true, createdAt: true },
  });
  const seen = new Set<string>();
  let tried = 0;
  for (const f of failures) {
    if (tried >= PER_RUN) break;
    const { provider, accountId } = (f.metadata as Meta) ?? {};
    // Newest first: the newest failure of an account stands.
    if (!provider || !accountId || seen.has(`${f.tenantId}:${accountId}`)) continue;
    seen.add(`${f.tenantId}:${accountId}`);
    const later = (
      await db.auditLog.findMany({
        where: { tenantId: f.tenantId, action: { in: [CONNECTED, SUBSCRIBED, RETRY] }, createdAt: { gt: f.createdAt } },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { action: true, metadata: true, createdAt: true },
      })
    ).filter((e) => (e.metadata as Meta)?.accountId === accountId);
    if (later.some((e) => e.action !== RETRY) || later.length >= WAIT_MS.length) continue;
    if (now.getTime() - (later[0]?.createdAt ?? f.createdAt).getTime() < WAIT_MS[later.length]) continue;
    // Moved or disconnected since: there is nothing to switch on.
    const store = await db.store.findFirst({
      where: { tenantId: f.tenantId, ...(provider === "META_FACEBOOK" ? { fbPageId: accountId } : { igUserId: accountId }) },
      select: { id: true, tenantId: true, fbPageId: true, igUserId: true },
    });
    if (!store) continue;
    const row = (action: string, id?: string) => db.auditLog.create({ data: { ...(id ? { id } : {}), tenantId: f.tenantId, actor: "SYSTEM", action, createdAt: now, metadata: { provider, accountId } } });
    // The row's id is the claim: a run at the same moment cannot write it a second time.
    if (!(await row(RETRY, `${RETRY}:${f.id}:${later.length}`).then(() => true, () => false))) continue;
    tried++;
    const acc = await accountFor(store, provider);
    if (!acc || !(await subscribeWebhooks(acc)).ok) continue;
    await db.store.update({ where: { id: store.id }, data: { webhooksAt: now } });
    await row(SUBSCRIBED);
  }
  return tried;
}
