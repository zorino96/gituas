"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import type { ConsentConnections } from "@/lib/mcp/consent-connections";
import { imitatedBrand } from "@/lib/mcp/client-trust";
import type { McpScope } from "@/lib/mcp/tokens";
import { GapNotes } from "@/app/connect/gap-notes";
import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";
import type { ConnectGap } from "@/lib/oauth/gaps";
import { decideAction } from "./actions";
import { ConnectStep } from "./connect-step";

/** Allow / Deny. On success the browser goes to the app's own address (it may be an app scheme, so not a server redirect). */
export function ConsentForm({
  fields, clientName, host, scopes, workspaces, initialTenantId, activeId, connections, telegram, tiktokSoon, wa, connectFailed, connectError, gaps = [], gapsNext = null, returnsByItself = false,
}: {
  fields: Record<string, string>;
  clientName: string;
  host: string;
  scopes: McpScope[];
  workspaces: { id: string; name: string }[];
  /** The workspace to start on: the one the person was working in, e.g. after a platform sent them back here. */
  initialTenantId?: string;
  activeId?: string;
  /** Connected accounts per workspace; absent hides the "Connect your accounts" step. */
  connections?: ConsentConnections;
  /** Per workspace id: a Telegram bot is connected there. */
  telegram?: Record<string, boolean>;
  /** Per workspace id: connecting a new TikTok account is still coming soon there. */
  tiktokSoon?: Record<string, boolean>;
  wa?: { appId: string; configId: string; version: string } | null;
  connectFailed?: boolean;
  /** The opaque ?error= code a platform round trip came back with (shown as its own sentence). */
  connectError?: string;
  /** What a connect did not give, in the workspace shown first, and where its reconnect button comes back to. */
  gaps?: ConnectGap[];
  gapsNext?: string | null;
  /** The first connect finishes this request by itself. */
  returnsByItself?: boolean;
}) {
  const lang = useLang();
  const words = mcpWords(lang);
  const w = words.consent;
  const sc = words.scopes;
  const [tenantId, setTenantId] = useState(initialTenantId ?? workspaces[0]?.id ?? "");
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const imitated = imitatedBrand(clientName, fields.redirect_uri ?? "");
  const [done, setDone] = useState<"denied" | "allowed" | null>(null);

  function go(allow: boolean) {
    setFailed(false);
    start(async () => {
      const r = await decideAction(fields, tenantId, allow);
      if (!r.ok) {
        setFailed(true);
        return;
      }
      setDone(allow ? "allowed" : "denied");
      window.location.assign(r.url);
    });
  }

  if (done === "denied") return <p className="gm-hint">{w.denied}</p>;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.title}</h1>
      <p style={{ margin: 0 }}>{w.appWants(clientName)}</p>

      {workspaces.length > 1 ? (
        <div className="gm-field">
          <label htmlFor="mcp-ws">{w.pickWorkspace}</label>
          <select id="mcp-ws" className="gm-input" value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
            {workspaces.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        </div>
      ) : (
        <p className="gm-hint" style={{ margin: 0 }}>
          {w.workspace}: <bdi>{workspaces[0]?.name}</bdi>
        </p>
      )}

      <div>
        <p className="gm-sec" style={{ marginTop: 0 }}>{w.scopesTitle}</p>
        <ul style={{ margin: 0, paddingInlineStart: 18, display: "flex", flexDirection: "column", gap: 6 }}>
          {scopes.map((s) => (
            <li key={s}>
              <strong>{sc[s].title}</strong>
              <div className="gm-hint" style={{ margin: 0 }}>{sc[s].hint}</div>
            </li>
          ))}
        </ul>
      </div>

      {tenantId === (initialTenantId ?? workspaces[0]?.id) && <GapNotes gaps={gaps} lang={lang} next={gapsNext} />}
      {returnsByItself && <p className="gm-hint" style={{ margin: 0 }}>{ENTRY_WORDS[lang].returnsByItself(clientName)}</p>}

      {connections && (
        <ConnectStep
          fields={fields}
          appName={clientName}
          tenantId={tenantId}
          activeId={activeId ?? tenantId}
          connections={connections}
          telegram={telegram}
          tiktokSoon={tiktokSoon}
          wa={wa ?? null}
          failed={connectFailed === true}
          errorCode={connectError}
        />
      )}

      <div style={{ border: "1px solid currentColor", borderRadius: 8, padding: "8px 12px", overflowWrap: "anywhere" }}>
        <div className="gm-hint" style={{ margin: 0 }}>{w.redirectLabel}</div>
        <strong dir="ltr" style={{ display: "block" }}>{host}</strong>
      </div>
      {imitated && <p className="gm-err" role="alert">{w.unverifiedApp(clientName, host)}</p>}
      <p className="gm-hint" style={{ margin: 0 }}>{w.afterAllow(host)}</p>
      <p className="gm-hint" style={{ margin: 0 }}>{words.privacy} <Link href="/privacy" className="gm-link" target="_blank">{words.privacyLink}</Link></p>
      {failed && <p className="gm-err">{w.badRequest}</p>}
      <div className="gm-row" style={{ flexWrap: "wrap" }}>
        <button type="button" className="gm-btn" disabled={pending || done !== null || !tenantId} onClick={() => go(true)}>{w.allow}</button>
        <button type="button" className="gm-btn quiet" disabled={pending || done !== null} onClick={() => go(false)}>{w.deny}</button>
      </div>
    </div>
  );
}
