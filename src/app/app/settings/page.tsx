import Link from "next/link";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { OWN_LINKS_WORDS } from "@/lib/i18n/own-links-words";
import { requireWorkspace } from "../data";
import { loadAccountsBlock } from "./accounts-data";
import { loadMcpCard } from "./mcp-card-data";
import { can } from "@/lib/workspace/roles";
import { profileEnabled } from "@/lib/shop/profile";
import { isUnlimited } from "@/lib/shop/redeem";
import { chatEnabled } from "@/lib/chat/enabled";
import { getChatStateAction } from "../assistant/chat-actions";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { teamView } from "@/lib/workspace/team-view";
import { SettingsClient } from "./settings-client";
import type { McpCardState } from "./mcp-card";
import { zoneOf, zoneOptions } from "@/lib/time-zone";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { isPlatformOwnerUser } from "@/lib/partners/owner";
import { GapNotes } from "@/app/connect/gap-notes";
import { connectGaps } from "@/lib/oauth/gaps";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const ws = await requireWorkspace();
  const session = await auth();
  const lang = await getLang();
  const [{ conns, connections, waNumber, telegram }, me] = await Promise.all([
    loadAccountsBlock(ws, lang),
    db.user.findUnique({ where: { id: session!.user!.id! }, select: { email: true, passwordHash: true } }),
  ]);

  // Permissions left off, notifications not switched on, an account moved to another workspace (for those who can reconnect).
  const gaps = can(ws.role, "configure") ? await connectGaps(ws.id) : [];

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

  // The owner's Partners link: only the platform owner, only while PARTNERS_ENABLED is on (isPlatformOwnerUser answers false at once otherwise, no query).
  const partners = await isPlatformOwnerUser(session?.user?.id);

  return (
    <>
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
        notes={<GapNotes gaps={gaps} lang={lang} next="/app/settings" />}
        account={{ email: me?.email ?? null, hasPassword: !!me?.passwordHash }}
        connections={connections}
      />
      {ws.kind === "MERCHANT" && can(ws.role, "configure") && <p className="gm-narrow" style={{ marginTop: 24 }}><Link href="/app/links" className="gm-link">{OWN_LINKS_WORDS[lang].title}</Link></p>}
    </>
  );
}
