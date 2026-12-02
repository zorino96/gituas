import type { Metadata } from "next";
import { redirect } from "next/navigation";

import "@/app/app/app.css";
import { auth } from "@/auth";
import { gmFontVars } from "@/app/app/fonts";
import { LangSwitch } from "@/app/app/lang-switch";
import { db } from "@/lib/db";
import { dirOf, getLang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { parseAuthorize } from "@/lib/mcp/consent";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { can } from "@/lib/newsroom/roles";
import { ConsentForm } from "./consent-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type Sp = Record<string, string | string[] | undefined>;
const KEYS = ["client_id", "redirect_uri", "code_challenge", "scope", "state", "resource", "response_type", "code_challenge_method"];

/** Consent page of the MCP OAuth flow. A bad client or redirect shows an error and never redirects. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  const lang = await getLang();
  const w = mcpWords(lang).consent;
  const req = mcpEnabled() ? await parseAuthorize(sp) : null;

  let body: React.ReactNode;
  if (!req) {
    body = <p className="gm-err">{w.badRequest}</p>;
  } else {
    const userId = (await auth())?.user?.id;
    if (!userId) {
      const q = new URLSearchParams();
      for (const k of KEYS) {
        const v = sp[k];
        const s = Array.isArray(v) ? v[0] : v;
        if (s) q.set(k, s);
      }
      redirect(`/login?next=${encodeURIComponent(`/mcp-oauth/authorize?${q.toString()}`)}`);
    }
    const rows = await db.membership.findMany({
      where: { userId, tenant: { kind: "MERCHANT" } },
      select: { tenantId: true, role: true, tenant: { select: { name: true } } },
      take: 50,
    });
    const workspaces = rows
      .filter((m) => can(m.role, "configure") && mcpTenantAllowed(m.tenantId))
      .map((m) => ({ id: m.tenantId, name: m.tenant.name }));
    if (workspaces.length === 0) {
      body = <p className="gm-hint">{w.noWorkspace}</p>;
    } else {
      const fields: Record<string, string> = {
        client_id: req.clientId, redirect_uri: req.redirectUri, code_challenge: req.challenge, scope: req.scope, state: req.state,
      };
      let host = req.redirectUri;
      try {
        const u = new URL(req.redirectUri);
        host = u.host || `${u.protocol}//`;
      } catch {
        /* shown as typed */
      }
      body = <ConsentForm fields={fields} clientName={req.clientName} host={host} scopes={req.scopes} workspaces={workspaces} />;
    }
  }

  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <LangProvider lang={lang}>
        <LangSwitch />
        <div className="gm-auth">
          <div className="gm-card">{body}</div>
        </div>
      </LangProvider>
    </div>
  );
}
