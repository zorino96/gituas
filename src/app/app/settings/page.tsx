import { auth } from "@/auth";
import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { currentWorkspace, loadAccountLists, loadConnections, loadTikTokAds, requireWorkspace } from "../data";
import { can } from "@/lib/workspace/roles";
import { profileEnabled } from "@/lib/shop/profile";
import { isUnlimited } from "@/lib/shop/redeem";
import { chatEnabled } from "@/lib/chat/enabled";
import { getChatStateAction } from "../assistant/chat-actions";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { tiktokAdsConfigured } from "@/lib/ads/tiktok-config";
import { tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { teamView } from "@/lib/workspace/team-view";
import { SettingsClient } from "./settings-client";
import type { McpCardState } from "./mcp-card";
import { zoneOf, zoneOptions } from "@/lib/time-zone";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { ownerAlertsEnabledFor } from "@/lib/telegram/owner-flag";
import { checkBot } from "@/lib/telegram/health";
import { isPlatformOwnerUser } from "@/lib/partners/owner";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const t = dict(await getLang());
  const ws = await requireWorkspace();
  const session = await auth();
  // TikTok Ads (the Marketing API) is offered to shops, and only where the app's id and secret are set: otherwise the option is hidden.
  const lang = await getLang();
  const adsOn = ws.kind === "MERCHANT" && tiktokAdsConfigured();
  const [tiktokSoon, conns, lists, me, tiktokAds] = await Promise.all([
    tiktokConnectSoon(ws.id).catch(() => true),
    loadConnections(ws.id),
    loadAccountLists(ws.id),
    db.user.findUnique({ where: { id: session!.user!.id! }, select: { email: true, passwordHash: true } }),
    adsOn ? loadTikTokAds(ws.id) : Promise.resolve([]),
  ]);

  // The setup interview (only while it is switched on): the FIRST Facebook or Instagram connection of a shop workspace goes on to it,
  // and every store can be reopened from here to change its answers.
  const setupStores =
    profileEnabled() && ws.kind === "MERCHANT"
      ? await db.store
          .findMany({ where: { tenantId: ws.id }, orderBy: { createdAt: "asc" }, take: 15, select: { id: true, name: true, igUsername: true } })
          .catch(() => [])
      : [];
  const setupPending = profileEnabled() && ws.kind === "MERCHANT" && setupStores.length === 0;

  // The test-code card is for the workspace owner only.
  // The Team card is for every member: they all see who is in it and can leave; the owner and admins also manage it.
  const team = await teamView(ws.id, { userId: session!.user!.id!, role: ws.role }).catch(() => null);

  const redeem = can(ws.role, "team") ? { unlimited: await isUnlimited(ws.id) } : null;

  // The Chat card (how far the chat may act by itself, delete my chats) is for the owner and admins.
  const chatState = chatEnabled() && can(ws.role, "configure") ? await getChatStateAction().catch(() => null) : null;
  const chat = chatState?.ok
    ? {
        workspaceId: ws.id,
        autonomy: chatState.autonomy,
        canSetAutonomy: chatState.canSetAutonomy,
        remaining: chatState.remaining,
        allowancePercent: chatState.allowancePercent,
      }
    : null;

  // Connected AI apps and API keys (shop owners and admins, only while the MCP server is on for this shop).
  const mcp: McpCardState | null =
    ws.kind === "MERCHANT" && can(ws.role, "configure") && mcpEnabled() && mcpTenantAllowed(ws.id) ? await loadMcpCard(ws.id) : null;

  // The Instagram quick questions and menu (shop owners and admins, only while Instagram is connected).
  const igProfile = ws.kind === "MERCHANT" && can(ws.role, "configure") && conns.META_INSTAGRAM.connected ? { workspaceId: ws.id } : null;

  // The time zone card: for the owner and admins, and not for a workspace opened in Iraq (it is on Baghdad time, zoneOf).
  const zone = can(ws.role, "configure") && ws.region !== "iraq" ? { current: zoneOf(ws), options: zoneOptions(zoneOf(ws)) } : null;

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

  // The owner's Partners link: only the platform owner, only while PARTNERS_ENABLED is on (isPlatformOwnerUser answers false at once otherwise, no query).
  const partners = await isPlatformOwnerUser(session?.user?.id);

  return (
    <SettingsClient
      mcp={mcp}
      zone={zone}
      igProfile={igProfile}
      redeem={redeem}
      partners={partners}
      team={team ? { view: team, workspaceName: ws.name } : null}
      staff={!can(ws.role, "configure")}
      canBill={can(ws.role, "billing")}
      chat={chat}
      setupPending={setupPending}
      setupStores={setupStores.map((s) => ({ id: s.id, name: s.name || (s.igUsername ? `@${s.igUsername}` : "") }))}
      slug={ws.slug}
      whatsappNumber={ws.whatsappNumber}
      outside={ws.region === "outside"}
      waNumber={waNumber}
      telegram={telegram}
      connected={sp.connected}
      connectError={sp.error}
      account={{ email: me?.email ?? null, hasPassword: !!me?.passwordHash }}
      connections={[
        { provider: "META_FACEBOOK", label: t.platform.FB, note: t.settings.connNote.META_FACEBOOK, ...conns.META_FACEBOOK, accounts: lists.META_FACEBOOK },
        { provider: "META_INSTAGRAM", label: t.platform.IG, note: t.settings.connNote.META_INSTAGRAM, ...conns.META_INSTAGRAM, accounts: lists.META_INSTAGRAM },
        { provider: "TIKTOK", label: t.platform.TT, note: t.settings.connNote.TIKTOK, ...conns.TIKTOK, accounts: lists.TIKTOK, soon: tiktokSoon },
        { provider: "YOUTUBE", label: t.platform.YT, note: t.settings.connNote.YOUTUBE, ...conns.YOUTUBE, accounts: lists.YOUTUBE },
        ...(adsOn
          ? [{ provider: "TIKTOK_ADS" as const, label: tiktokAdsWords(lang).connect.label, note: tiktokAdsWords(lang).connect.note, connected: tiktokAds.length > 0, name: tiktokAds[0]?.name, accounts: tiktokAds }]
          : []),
      ]}
    />
  );
}

async function loadMcpCard(tenantId: string): Promise<McpCardState> {
  const now = new Date();
  const [grants, keys, audit] = await Promise.all([
    db.mcpGrant.findMany({ where: { tenantId, revokedAt: null, refreshExpiresAt: { gt: now } }, select: { clientId: true, lastUsedAt: true, createdAt: true }, take: 200 }),
    db.mcpApiKey.findMany({ where: { tenantId, revokedAt: null }, orderBy: { createdAt: "asc" }, take: 10, select: { id: true, name: true, prefix: true, lastUsedAt: true } }),
    db.auditLog.findMany({ where: { tenantId, action: "mcp.tool" }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, createdAt: true, metadata: true } }),
  ]);
  const clients = await db.mcpClient.findMany({ where: { clientId: { in: [...new Set(grants.map((g) => g.clientId))] } }, select: { clientId: true, name: true } });
  const names = new Map(clients.map((c) => [c.clientId, c.name]));
  const byClient = new Map<string, number>();
  for (const g of grants) {
    const at = (g.lastUsedAt ?? g.createdAt).getTime();
    byClient.set(g.clientId, Math.max(byClient.get(g.clientId) ?? 0, g.lastUsedAt ? at : 0));
  }
  return {
    apps: [...byClient].map(([clientId, last]) => ({ clientId, name: names.get(clientId) ?? "AI app", lastUsedAt: last ? new Date(last).toISOString() : null })),
    keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null })),
    actions: audit.map((a) => {
      const m = (a.metadata ?? {}) as { clientName?: unknown; tool?: unknown; ok?: unknown };
      return { id: a.id, at: a.createdAt.toISOString(), client: typeof m.clientName === "string" ? m.clientName : "", tool: typeof m.tool === "string" ? m.tool : "", ok: m.ok === true };
    }),
  };
}
