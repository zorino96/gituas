import { auth } from "@/auth";
import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { currentWorkspace, loadAccountLists, loadConnections, loadTikTokAds, requireWorkspace } from "../data";
import { can } from "@/lib/newsroom/roles";
import { profileEnabled } from "@/lib/shop/profile";
import { isUnlimited } from "@/lib/shop/redeem";
import { chatEnabled, newsChatEnabled } from "@/lib/chat/enabled";
import { loadDeskAccess } from "@/app/newsroom/desk-access";
import { getChatStateAction } from "../assistant/chat-actions";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { tiktokAdsConfigured } from "@/lib/ads/tiktok-config";
import { tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { SettingsClient } from "./settings-client";
import type { McpCardState } from "./mcp-card";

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
  const redeem = can(ws.role, "team") ? { unlimited: await isUnlimited(ws.id) } : null;

  // The Chat card (how far the chat may act by itself, delete my chats) is for the owner and admins of a shop, or of a news desk
  // once the desk's chat is on.
  const desk = ws.kind === "NEWS";
  const chatOn = desk ? newsChatEnabled(ws.id) : chatEnabled();
  const chatState = chatOn && can(ws.role, "configure") ? await getChatStateAction().catch(() => null) : null;
  // A desk whose trial or plan has ended: its chat can only read, and the card says so.
  const frozen = desk && chatState?.ok ? (await loadDeskAccess(ws.id).catch(() => null))?.active === false : false;
  const chat = chatState?.ok
    ? {
        workspaceId: ws.id,
        kind: desk ? ("news" as const) : ("shop" as const),
        autonomy: chatState.autonomy,
        canSetAutonomy: chatState.canSetAutonomy,
        remaining: chatState.remaining,
        // A desk's chat is bounded by plan turns, not by an AI allowance: there is no percentage to show.
        allowancePercent: desk ? null : chatState.allowancePercent,
        frozen,
      }
    : null;

  // Connected AI apps and API keys (shop owners and admins, only while the MCP server is on for this shop).
  const mcp: McpCardState | null =
    ws.kind === "MERCHANT" && can(ws.role, "configure") && mcpEnabled() && mcpTenantAllowed(ws.id) ? await loadMcpCard(ws.id) : null;

  // The Instagram quick questions and menu (shop owners and admins, only while Instagram is connected).
  const igProfile = ws.kind === "MERCHANT" && can(ws.role, "configure") && conns.META_INSTAGRAM.connected ? { workspaceId: ws.id } : null;

  return (
    <SettingsClient
      mcp={mcp}
      igProfile={igProfile}
      redeem={redeem}
      chat={chat}
      setupPending={setupPending}
      setupStores={setupStores.map((s) => ({ id: s.id, name: s.name || (s.igUsername ? `@${s.igUsername}` : "") }))}
      slug={ws.slug}
      whatsappNumber={ws.whatsappNumber}
      connected={sp.connected}
      connectError={sp.error}
      account={{ email: me?.email ?? null, hasPassword: !!me?.passwordHash }}
      desk={ws.kind === "NEWS"}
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
