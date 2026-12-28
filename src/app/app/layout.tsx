import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import "./app.css";
import { claimKind, currentWorkspace, listWorkspaces } from "./data";
import { gmFontVars } from "./fonts";
import { AppFrame } from "./frame";
import { deleteThreadAction, listThreadsAction, pinThreadAction, renameThreadAction } from "./assistant/chat-actions";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { studioReadyFor } from "@/lib/studio/ready";
import { dict, dirOf, getLang, type Lang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { mcpFlowPath } from "@/lib/i18n/mcp-default";
import { chatEnabled, chatOnly } from "@/lib/chat/enabled";
import { safeNext } from "@/lib/safe-next";
import { canUseAssistant } from "@/lib/workspace/roles";
import { SUPPORT_WHATSAPP_DISPLAY, supportWhatsAppUrl } from "@/lib/support";
import { loadOwnerType } from "@/lib/shop/owner-type";
import { OwnerTypeProvider } from "./owner-type-context";
import { RoleProvider } from "./role-context";
import { TimeZoneBeacon } from "./time-zone-beacon";
import { wantsTimeZone, zoneOf } from "@/lib/time-zone";
import { ZoneProvider } from "./zone-context";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { switcherChoices } from "@/lib/workspace/switcher";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { RenewalBanner } from "./renewal-banner";
import { AiRoomBanner } from "./ai-room-banner";

export async function generateMetadata(): Promise<Metadata> {
  const t = dict(await getLang());
  return { title: t.brand, description: t.layout.metaDescription };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#070a14" };
export const dynamic = "force-dynamic";

export default async function MerchantLayout({ children }: { children: React.ReactNode }) {
  // The page an AI app's connect ends on (/app/mcp-done) is part of that flow: English by default, whatever language the shop was saved in.
  const mcp = mcpFlowPath((await headers()).get("x-gituas-next"));
  const lang = await getLang({ mcpFlow: mcp });
  return (
    <LangProvider lang={lang}>
      <Shell lang={lang} mcp={mcp}>{children}</Shell>
    </LangProvider>
  );
}

/** Where a signed-out visitor returns after signing in: the shop page they asked for (kept on this site by safeNext), otherwise the app's start. */
async function signInNext(): Promise<string> {
  const asked = safeNext((await headers()).get("x-gituas-next"), "/app");
  return asked.startsWith("/app/") ? asked : "/app";
}

async function Shell({ lang, mcp, children }: { lang: Lang; mcp: boolean; children: React.ReactNode }) {
  let ws = await currentWorkspace();
  if (!ws) redirect(`/login?next=${encodeURIComponent(await signInNext())}`);
  if (!ws.kindChosen) ws = await claimKind(ws, "MERCHANT");

  // The chat has its own frame (history sidebar, composer) on /app/assistant; it is for every member (staff get the tools their role allows).
  const chat =
    chatEnabled() && canUseAssistant(ws.role)
      ? {
          api: { list: listThreadsAction, rename: renameThreadAction, pin: pinThreadAction, remove: deleteThreadAction },
          support: { url: supportWhatsAppUrl(), display: SUPPORT_WHATSAPP_DISPLAY },
          slim: chatOnly(),
        }
      : null;

  // A creator (someone who earns from content, not from selling) gets a menu and a chat that do not talk about orders and products.
  const ownerType = await loadOwnerType(ws.id);

  // A person who belongs to more than one workspace (their own shop and the one they were invited to) gets a switcher; one workspace, none.
  const choices = switcherChoices(await listWorkspaces().catch(() => []), ws.id);
  const switcher = choices.length > 1 ? <WorkspaceSwitcher choices={choices} currentId={ws.id} /> : null;

  // The billing notes above every screen. The one about the AI credit reads more, so it arrives on its own and never holds the page back.
  const banner = (
    <>
      <Suspense fallback={null}>
        <AiRoomBanner tenantId={ws.id} role={ws.role} lang={lang} />
      </Suspense>
      <RenewalBanner tenantId={ws.id} role={ws.role} lang={lang} remember={!mcp} />
    </>
  );

  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <OwnerTypeProvider value={ownerType}>
        <RoleProvider value={ws.role}>
        {ws.role === "OWNER" && wantsTimeZone(ws) && <TimeZoneBeacon />}
        <ZoneProvider value={zoneOf(ws)}>
        <AppFrame workspace={ws.name} workspaceId={ws.id} studio={studioReadyFor(ws.id)} video={adVideoEnabled()} telegram={telegramEnabledFor(ws.id)} mcp={mcpEnabled() && mcpTenantAllowed(ws.id)} chat={chat} switcher={switcher} banner={banner}>
          {children}
        </AppFrame>
        </ZoneProvider>
        </RoleProvider>
      </OwnerTypeProvider>
    </div>
  );
}
