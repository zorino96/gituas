import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import "./app.css";
import { claimKind, currentWorkspace } from "./data";
import { gmFontVars } from "./fonts";
import { AppFrame } from "./frame";
import { deleteThreadAction, listThreadsAction, pinThreadAction, renameThreadAction } from "./assistant/chat-actions";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { studioReadyFor } from "@/lib/studio/ready";
import { dict, dirOf, getLang, type Lang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { mcpFlowPath } from "@/lib/i18n/mcp-default";
import { chatEnabled, chatOnly } from "@/lib/chat/enabled";
import { safeNext } from "@/lib/safe-next";
import { can } from "@/lib/workspace/roles";
import { SUPPORT_WHATSAPP_DISPLAY, supportWhatsAppUrl } from "@/lib/support";
import { loadOwnerType } from "@/lib/shop/owner-type";
import { OwnerTypeProvider } from "./owner-type-context";
import { RenewalBanner } from "./renewal-banner";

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

  // The chat has its own frame (history sidebar, composer) on /app/assistant; it is for the people who may configure the shop.
  const chat =
    chatEnabled() && can(ws.role, "configure")
      ? {
          api: { list: listThreadsAction, rename: renameThreadAction, pin: pinThreadAction, remove: deleteThreadAction },
          support: { url: supportWhatsAppUrl(), display: SUPPORT_WHATSAPP_DISPLAY },
          slim: chatOnly(),
        }
      : null;

  // A creator (someone who earns from content, not from selling) gets a menu and a chat that do not talk about orders and products.
  const ownerType = await loadOwnerType(ws.id);

  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <OwnerTypeProvider value={ownerType}>
        <AppFrame workspace={ws.name} workspaceId={ws.id} studio={studioReadyFor(ws.id)} video={adVideoEnabled()} chat={chat} banner={<RenewalBanner tenantId={ws.id} role={ws.role} lang={lang} remember={!mcp} />}>
          {children}
        </AppFrame>
      </OwnerTypeProvider>
    </div>
  );
}
