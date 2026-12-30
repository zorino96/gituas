// What the accounts block shows (accounts-card.tsx): read by Settings and by "Your AI app" (/app/mcp).

import { dict, type Lang } from "@/lib/i18n";
import { tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { tiktokAdsConfigured } from "@/lib/ads/tiktok-config";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { db } from "@/lib/db";
import { can } from "@/lib/workspace/roles";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { ownerAlertsEnabledFor } from "@/lib/telegram/owner-flag";
import { checkBot } from "@/lib/telegram/health";
import { loadAccountLists, loadConnections, loadTikTokAds, type Workspace } from "../data";

export async function loadAccountsBlock(ws: Workspace, lang: Lang) {
  const t = dict(lang);
  // TikTok Ads (the Marketing API) is offered to shops, and only where the app's id and secret are set: otherwise the option is hidden.
  const adsOn = ws.kind === "MERCHANT" && tiktokAdsConfigured();
  const [tiktokSoon, conns, lists, tiktokAds] = await Promise.all([
    tiktokConnectSoon(ws.id).catch(() => true),
    loadConnections(ws.id),
    loadAccountLists(ws.id),
    adsOn ? loadTikTokAds(ws.id) : Promise.resolve([]),
  ]);

  // The connected WhatsApp number, listed with the other accounts so it can be disconnected here too. Undefined: not a shop, or not readable.
  const waNumber =
    ws.kind === "MERCHANT" && can(ws.role, "configure")
      ? await db.store.findFirst({ where: { tenantId: ws.id, waPhoneNumberId: { not: null } }, select: { waDisplayPhone: true } }).then((s) => (s ? { phone: s.waDisplayPhone ?? "" } : null), () => undefined)
      : undefined;

  // TELEGRAM: the Telegram row (bot name, health) only while the flag is on for this workspace; owners and admins only.
  const telegram =
    ws.kind === "MERCHANT" && can(ws.role, "configure") && telegramEnabledFor(ws.id)
      ? await db.store
          .findFirst({ where: { tenantId: ws.id, tgBotId: { not: null } }, select: { id: true, tgBotUsername: true, ...(ownerAlertsEnabledFor(ws.id) ? { tgOwnerChatId: true } : {}) } })
          .then(async (s) =>
            s
              ? {
                  connected: true,
                  username: s.tgBotUsername ?? "",
                  state: (await checkBot(s.id)).state,
                  // Owner alerts (PLAN-3): only while the flag is on for this workspace; otherwise the key is absent and the line is not shown.
                  ...(ownerAlertsEnabledFor(ws.id) ? { alerts: s.tgOwnerChatId ? ("linked" as const) : ("not_linked" as const) } : {}),
                }
              : { connected: false, username: "", state: "off" as const },
          )
          .catch(() => null)
      : null;

  // A Meta account whose permission ran out is not in the lists above, yet it still counts toward the plan's limit: it is shown as
  // expired, so it can be connected again or removed.
  const dead = await Promise.resolve()
    .then(() =>
      db.oAuthCredential.findMany({
        where: { tenantId: ws.id, provider: { in: ["META_FACEBOOK", "META_INSTAGRAM"] }, expiresAt: { lte: new Date() } },
        select: { provider: true, providerAccountId: true, providerAccountName: true, avatarUrl: true },
      }),
    )
    .catch(() => []);
  const expired = (provider: "META_FACEBOOK" | "META_INSTAGRAM") =>
    dead
      .filter((r) => r.provider === provider && !r.providerAccountId.startsWith("act_") && !lists[provider].some((a) => a.id === r.providerAccountId))
      .map((r) => ({ id: r.providerAccountId, name: r.providerAccountName ?? r.providerAccountId, avatarUrl: r.avatarUrl ?? null }));

  const connections = [
    { provider: "META_FACEBOOK" as const, label: t.platform.FB, note: t.settings.connNote.META_FACEBOOK, ...conns.META_FACEBOOK, accounts: lists.META_FACEBOOK, expired: expired("META_FACEBOOK") },
    { provider: "META_INSTAGRAM" as const, label: t.platform.IG, note: t.settings.connNote.META_INSTAGRAM, ...conns.META_INSTAGRAM, accounts: lists.META_INSTAGRAM, expired: expired("META_INSTAGRAM") },
    { provider: "TIKTOK" as const, label: t.platform.TT, note: t.settings.connNote.TIKTOK, ...conns.TIKTOK, accounts: lists.TIKTOK, soon: tiktokSoon },
    { provider: "YOUTUBE" as const, label: t.platform.YT, note: t.settings.connNote.YOUTUBE, ...conns.YOUTUBE, accounts: lists.YOUTUBE },
    ...(adsOn
      ? [{ provider: "TIKTOK_ADS" as const, label: tiktokAdsWords(lang).connect.label, note: tiktokAdsWords(lang).connect.note, connected: tiktokAds.length > 0, name: tiktokAds[0]?.name, accounts: tiktokAds }]
      : []),
  ];

  return { conns, connections, waNumber, telegram };
}
