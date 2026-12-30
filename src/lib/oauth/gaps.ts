// What a finished connect did not give: a permission left off, notifications Meta would not switch on, an account that moved
// between workspaces. Nothing new is stored in columns: the permissions are the ones saved with the account, the rest are
// audit rows, and a later connect of the same account (its "integrations.connected" row) clears them. Notifications that
// Meta switched on at a later try (shop/resubscribe.ts) clear theirs too.

import { db } from "@/lib/db";
import { ENTRY_WORDS, type MissingFeature } from "@/lib/i18n/entry-fix-words";
import { isLang } from "@/lib/i18n/lang";
import { sendPush } from "@/lib/push/send";

export const CONNECTED = "integrations.connected";
export const NOT_SUBSCRIBED = "integrations.webhook_failed";
export const SUBSCRIBED = "integrations.webhook_ok";
/** WhatsApp's own connect row; it names the account `phoneNumberId`. */
const WA_CONNECTED = "app.whatsapp_connect";
const MOVED_AWAY = "integrations.account_moved_away";
const MOVED_HERE = "integrations.account_moved_here";

/** "This account now works here" is news, not a standing warning. */
const MOVED_HERE_MS = 24 * 3_600_000;
const PUSH_EVERY_MS = 3_600_000;

const NEEDS: Record<string, readonly (readonly [string, MissingFeature])[]> = {
  META_FACEBOOK: [["pages_messaging", "messages"], ["pages_manage_engagement", "comments"], ["pages_manage_posts", "publish"]],
  META_INSTAGRAM: [["instagram_business_manage_messages", "messages"], ["instagram_business_manage_comments", "comments"], ["instagram_business_content_publish", "publish"]],
  YOUTUBE: [["https://www.googleapis.com/auth/youtube.upload", "publish"]],
};

/** What the saved permissions of an account do not cover. No saved permissions at all says nothing. */
export function missingFeatures(provider: string, scopes: readonly string[]): MissingFeature[] {
  if (!scopes.length) return [];
  return (NEEDS[provider] ?? []).filter(([scope]) => !scopes.includes(scope)).map(([, feature]) => feature);
}

export interface ConnectGap {
  provider: string;
  accountId: string;
  name: string;
  missing: MissingFeature[];
  notSubscribed: boolean;
  movedAway: boolean;
  movedHere: boolean;
  /** TikTok Ads: how many more ad accounts TikTok listed beside the one kept. */
  otherAdAccounts: number;
}

/** The connected accounts of a workspace that have something to say. Never throws: an unreadable database says nothing. */
export async function connectGaps(tenantId: string, now = Date.now()): Promise<ConnectGap[]> {
  try {
    const [creds, events] = await Promise.all([
      db.oAuthCredential.findMany({
        where: { tenantId, provider: { in: ["META_FACEBOOK", "META_INSTAGRAM", "YOUTUBE", "TIKTOK_ADS", "META_WHATSAPP"] } },
        select: { provider: true, providerAccountId: true, providerAccountName: true, scopes: true },
      }),
      db.auditLog.findMany({
        where: { tenantId, action: { in: [CONNECTED, NOT_SUBSCRIBED, SUBSCRIBED, MOVED_AWAY, MOVED_HERE, WA_CONNECTED] } },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: { action: true, metadata: true, createdAt: true },
      }),
    ]);
    const last = new Map<string, { at: number; others: number }>();
    for (const e of events) {
      const m = e.metadata as { accountId?: unknown; phoneNumberId?: unknown; others?: unknown } | null;
      const id = e.action === WA_CONNECTED ? m?.phoneNumberId : m?.accountId;
      if (typeof id !== "string") continue;
      const key = `${e.action}|${id}`;
      // Newest first: the first one seen stands.
      if (!last.has(key)) last.set(key, { at: e.createdAt.getTime(), others: typeof m?.others === "number" ? m.others : 0 });
    }
    const out: ConnectGap[] = [];
    for (const c of creds) {
      if (c.providerAccountId === "unknown" || c.providerAccountId.startsWith("act_")) continue;
      const of = (action: string) => last.get(`${action}|${c.providerAccountId}`);
      const connectedAt = of(CONNECTED)?.at ?? 0;
      const since = (action: string) => {
        const e = of(action);
        return !!e && e.at >= connectedAt;
      };
      // A WhatsApp number taken back by connecting it here again is here.
      const movedAway = since(MOVED_AWAY) && !((of(WA_CONNECTED)?.at ?? 0) >= of(MOVED_AWAY)!.at);
      const gap: ConnectGap = {
        provider: c.provider,
        accountId: c.providerAccountId,
        name: c.providerAccountName ?? c.providerAccountId,
        missing: movedAway ? [] : missingFeatures(c.provider, c.scopes ?? []),
        notSubscribed: !movedAway && since(NOT_SUBSCRIBED) && !((of(SUBSCRIBED)?.at ?? 0) >= of(NOT_SUBSCRIBED)!.at),
        movedAway,
        movedHere: !movedAway && since(MOVED_HERE) && now - of(MOVED_HERE)!.at < MOVED_HERE_MS,
        otherAdAccounts: c.provider === "TIKTOK_ADS" ? (of(CONNECTED)?.others ?? 0) : 0,
      };
      if (gap.missing.length || gap.notSubscribed || gap.movedAway || gap.movedHere || gap.otherAdAccounts) out.push(gap);
    }
    return out;
  } catch {
    return [];
  }
}

const row = (tenantId: string, action: string, reasoning: string, provider: string, accountId: string) =>
  db.auditLog.create({ data: { tenantId, actor: "SYSTEM", action, reasoning, metadata: { provider, accountId } } });

/** Meta refused (or did not answer) the notification subscription of a connect. */
export async function noteNotSubscribed(tenantId: string, provider: string, accountId: string, name: string): Promise<void> {
  await row(tenantId, NOT_SUBSCRIBED, `Meta did not switch on notifications for ${name}: comments and messages do not arrive.`, provider, accountId).catch(() => undefined);
}

/**
 * An account that one workspace's shop held was connected in another one (the newest connection wins). Both get a row, and the
 * owner who lost it gets one push an hour at most. Never stops the connect that is going on.
 */
export async function noteAccountMoved(from: string, to: string, provider: string, accountId: string, name: string): Promise<void> {
  try {
    const recent = await db.auditLog.findFirst({ where: { tenantId: from, action: MOVED_AWAY, createdAt: { gte: new Date(Date.now() - PUSH_EVERY_MS) } }, select: { id: true } });
    await row(from, MOVED_AWAY, `${name} was connected in another workspace: automation for it stopped here.`, provider, accountId);
    await row(to, MOVED_HERE, `${name} was held by another workspace and now works here.`, provider, accountId);
    if (recent) return;
    const [tenant, saved] = await Promise.all([
      db.tenant.findUnique({ where: { id: from }, select: { ownerId: true } }),
      db.tenantUiLang.findUnique({ where: { tenantId: from }, select: { lang: true } }).catch(() => null),
    ]);
    if (!tenant?.ownerId) return;
    const w = ENTRY_WORDS[isLang(saved?.lang) ? saved.lang : "ckb"];
    await sendPush(tenant.ownerId, { title: w.pushMovedTitle, body: w.pushMovedBody(name), url: "/app/settings", tag: "account-moved" }, { tenantId: from });
  } catch (e) {
    console.error("[shop] account move not noted:", e instanceof Error ? e.message.slice(0, 160) : "unknown error");
  }
}
