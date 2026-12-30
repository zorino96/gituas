import type { Metadata } from "next";
import { cookies } from "next/headers";

import "@/app/app/app.css";
import { hasTelegramBot } from "@/app/app/assistant/chat-connections";
import { auth, googleEnabled } from "@/auth";
import { currentWorkspace } from "@/app/app/data";
import { gmFontVars } from "@/app/app/fonts";
import { LangSwitch } from "@/app/app/lang-switch";
import { dirOf, getLang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { authorizeCallbackUrl, authorizeSignupUrl, consentWorkspaces, parseAuthorize, rememberedWorkspaceId } from "@/lib/mcp/consent";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { consentConnections } from "@/lib/mcp/consent-connections";
import { connectGaps } from "@/lib/oauth/gaps";
import { mcpEnabled } from "@/lib/mcp/flags";
import { consentRequestHash, PENDING_COOKIE, pendingIsValid } from "@/lib/mcp/pending-consent";
import { WA_APP_ID, WA_CONFIG_ID, WA_GRAPH } from "@/lib/whatsapp/cloud";
import { AutoConsent } from "./auto-consent";
import { ConsentForm } from "./consent-form";
import { SignInStep } from "./sign-in-step";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? "" : v ?? "");

/** Consent page of the MCP OAuth flow. A bad client or redirect shows an error and never redirects. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  const lang = await getLang({ mcpFlow: true });
  const w = mcpWords(lang).consent;
  const req = mcpEnabled() ? await parseAuthorize(sp) : null;

  let body: React.ReactNode;
  if (!req) {
    body = <p className="gm-err">{w.badRequest}</p>;
  } else {
    const userId = (await auth())?.user?.id;
    const fields: Record<string, string> = {
      client_id: req.clientId, redirect_uri: req.redirectUri, code_challenge: req.challenge, scope: req.scope, state: req.state,
    };
    // Sent only if the app sent it, so a platform round trip returns to the same request.
    const resource = Array.isArray(sp.resource) ? sp.resource[0] : sp.resource;
    if (resource) fields.resource = resource;
    let host = req.redirectUri;
    try {
      const u = new URL(req.redirectUri);
      host = u.host || `${u.protocol}//`;
    } catch {
      /* shown as typed */
    }
    // Isolated as left-to-right text so the address and the sentence's full stop keep their places inside Arabic and Kurdish text.
    host = `${String.fromCodePoint(0x2066)}${host}${String.fromCodePoint(0x2069)}`;
    // No session: sign in is part of this page (Google here, or email), and the person comes straight back to this request.
    const workspaces = userId ? await consentWorkspaces(userId) : null;
    if (!workspaces) {
      body = (
        <SignInStep
          fields={fields}
          clientName={req.clientName}
          host={host}
          scopes={req.scopes}
          callbackUrl={authorizeCallbackUrl(sp)}
          signupHref={authorizeSignupUrl(sp)}
          googleEnabled={googleEnabled}
        />
      );
    } else if (workspaces.length === 0) {
      body = <p className="gm-hint">{w.noWorkspace}</p>;
    } else if (
      // Remembered: this person already allowed this exact app (same client_id and scopes) and has not revoked it. Asking again
      // is skipped unless a platform round trip is coming back (error) or the app itself asked to be asked (prompt=consent).
      !sp.error &&
      one(sp.prompt) !== "consent" &&
      (await rememberedWorkspaceId(req, userId!, workspaces))
    ) {
      body = <AutoConsent fields={fields} clientName={req.clientName} host={host} remembered />;
    } else {
      const connections = await consentConnections(workspaces.map((x) => x.id));
      // A Telegram bot is a connected account too, and the list above does not carry it.
      const telegram: Record<string, boolean> = Object.fromEntries(
        await Promise.all(workspaces.map(async (x) => [x.id, await hasTelegramBot(x.id)] as const)),
      );
      const pressed = !sp.error && pendingIsValid((await cookies()).get(PENDING_COOKIE)?.value, consentRequestHash(sp));
      // What the connect just made did not give is shown before the person goes back, not after.
      const gapsOfOne = workspaces.length === 1 ? await connectGaps(workspaces[0].id) : [];
      if (
        // One click: this person pressed "continue and allow" for exactly this request a moment ago and has one workspace.
        // Several workspaces, a platform round trip coming back with an error, or no (valid) cookie show the normal Allow page.
        // So does a workspace with nothing connected: the app would return to an empty one, so the connect buttons come first.
        // The cookie stays unused there, so a connect that works finishes by itself.
        workspaces.length === 1 &&
        (Object.keys(connections[workspaces[0].id] ?? {}).length > 0 || telegram[workspaces[0].id]) &&
        gapsOfOne.length === 0 &&
        pressed
      ) {
        body = <AutoConsent fields={fields} clientName={req.clientName} host={host} />;
      } else {
        // After a platform sends the person back, the workspace they were working in is the one shown.
        const active = (await currentWorkspace().catch(() => null))?.id ?? "";
        const initial = workspaces.some((x) => x.id === active) ? active : workspaces[0].id;
        const gaps = workspaces.length === 1 ? gapsOfOne : await connectGaps(initial);
        const tiktokSoon: Record<string, boolean> = Object.fromEntries(
          await Promise.all(workspaces.map(async (x) => [x.id, await tiktokConnectSoon(x.id).catch(() => true)] as const)),
        );
        body = (
          <ConsentForm
            fields={fields}
            clientName={req.clientName}
            host={host}
            scopes={req.scopes}
            workspaces={workspaces}
            initialTenantId={initial}
            activeId={active}
            connections={connections}
            telegram={telegram}
            tiktokSoon={tiktokSoon}
            wa={WA_CONFIG_ID ? { appId: WA_APP_ID, configId: WA_CONFIG_ID, version: WA_GRAPH } : null}
            connectFailed={!!sp.error}
            connectError={typeof sp.error === "string" ? sp.error : undefined}
            gaps={gaps}
            // A reconnect goes into the workspace being worked in, so the button is offered only when that is the one shown.
            gapsNext={initial === active ? authorizeCallbackUrl(sp) : null}
            // With nothing connected yet, the first connect finishes the whole request by itself: said before it happens.
            returnsByItself={pressed && workspaces.length === 1 && Object.keys(connections[initial] ?? {}).length === 0 && !telegram[initial]}
          />
        );
      }
    }
  }

  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <LangProvider lang={lang}>
        <LangSwitch mcp />
        <div className="gm-auth">
          <div className="gm-card">{body}</div>
        </div>
      </LangProvider>
    </div>
  );
}
