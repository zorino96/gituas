"use client";

import { useState, useTransition } from "react";

import { useLang, useT } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { ago } from "../format";
import { MCP_MAX_KEYS } from "@/lib/mcp/flags";
import { MCP_URL } from "@/lib/mcp/connect-links";
import { KEY_NAME_MAX, keyNameOf } from "@/lib/mcp/key-name";
import { LANG_TO_SITE, sitePath } from "@/lib/site/langs";
import { createKeyAction, disconnectAppAction, revokeKeyAction } from "./mcp-actions";

export interface McpCardState {
  apps: { clientId: string; name: string; lastUsedAt: string | null }[];
  keys: { id: string; name: string; prefix: string; lastUsedAt: string | null }[];
  actions: { id: string; at: string; client: string; tool: string; ok: boolean }[];
}

/** Settings: connected AI apps (Disconnect), personal API keys (shown once), and the last 20 actions AI apps took. */
export function McpCard({ initial }: { initial: McpCardState }) {
  const t = useT();
  const lang = useLang();
  const w = mcpWords(lang).settings;
  const [apps, setApps] = useState(initial.apps);
  const [keys, setKeys] = useState(initial.keys);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function disconnect(clientId: string) {
    if (!window.confirm(w.disconnectConfirm)) return;
    start(async () => {
      const r = await disconnectAppAction(clientId);
      if (r.ok) setApps((a) => a.filter((x) => x.clientId !== clientId));
    });
  }
  function create(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    // A request to the AI or a pasted settings block is not a name: say what the field is for instead of making a key.
    if (keyNameOf(name) === null) {
      setErr(w.keyNameBad(KEY_NAME_MAX));
      return;
    }
    start(async () => {
      const r = await createKeyAction(name);
      if (!r.ok) {
        setErr(r.error === "limit" ? w.keyLimit(MCP_MAX_KEYS) : r.error === "name" ? w.keyNameBad(KEY_NAME_MAX) : mcpWords(lang).refuse.internal);
        return;
      }
      setFresh(r.key);
      setName("");
      setKeys((k) => [...k, { id: r.id, name: r.name, prefix: r.prefix, lastUsedAt: null }]);
    });
  }
  function revoke(id: string) {
    start(async () => {
      const r = await revokeKeyAction(id);
      if (r.ok) setKeys((k) => k.filter((x) => x.id !== id));
    });
  }

  const used = (iso: string | null) => (iso ? w.lastUsed(ago(iso, t)) : w.neverUsed);

  return (
    <div className="gm-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div>
        <strong>{w.connectedApps}</strong>
        <p className="gm-hint" style={{ margin: "4px 0 8px" }}>{w.connectedHint}</p>
        {apps.length === 0 && <p className="gm-hint" style={{ margin: 0 }}>{w.none}</p>}
        {apps.map((a) => (
          <div key={a.clientId} className="gm-row" style={{ justifyContent: "space-between", flexWrap: "wrap", padding: "6px 0" }}>
            <div>
              <bdi>{a.name}</bdi>
              <div className="gm-hint" style={{ margin: 0 }}>{used(a.lastUsedAt)}</div>
            </div>
            <button type="button" className="gm-btn danger small" disabled={pending} onClick={() => disconnect(a.clientId)}>{w.disconnect}</button>
          </div>
        ))}
      </div>

      <div>
        <strong>{w.apiKeys}</strong>
        <p className="gm-hint" style={{ margin: "4px 0 4px" }}>{w.apiKeysHint}</p>
        <p className="gm-hint" style={{ margin: "0 0 4px" }}>
          {w.noKeyNeeded}{" "}
          <a href={sitePath(LANG_TO_SITE[lang], "/connect-ai")} target="_blank" rel="noopener">{w.connectGuide}</a>
        </p>
        <p className="gm-hint" style={{ margin: "0 0 8px" }}>{w.notChat}</p>
        {fresh && (
          <div className="gm-field">
            <p className="gm-ok" style={{ margin: 0 }}>{w.keyCreated}</p>
            <input className="gm-input gm-ltr" dir="ltr" readOnly value={fresh} onFocus={(e) => e.currentTarget.select()} aria-label={w.apiKeys} />
            <p className="gm-hint" style={{ margin: "6px 0 2px" }}>{w.keyUse}</p>
            <textarea
              className="gm-input gm-ltr"
              dir="ltr"
              readOnly
              rows={8}
              style={{ fontFamily: "monospace", fontSize: 12 }}
              value={JSON.stringify({ mcpServers: { gituas: { type: "http", url: MCP_URL, headers: { Authorization: `Bearer ${fresh}` } } } }, null, 2)}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={w.keyUse}
            />
          </div>
        )}
        {keys.map((k) => (
          <div key={k.id} className="gm-row" style={{ justifyContent: "space-between", flexWrap: "wrap", padding: "6px 0" }}>
            <div>
              <bdi>{k.name}</bdi> <bdi className="gm-ltr gm-hint" dir="ltr">{k.prefix}…</bdi>
              <div className="gm-hint" style={{ margin: 0 }}>{used(k.lastUsedAt)}</div>
            </div>
            <button type="button" className="gm-btn danger small" disabled={pending} onClick={() => revoke(k.id)}>{w.revoke}</button>
          </div>
        ))}
        <form onSubmit={create} noValidate className="gm-row" style={{ flexWrap: "wrap", marginTop: 8 }}>
          <input className="gm-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={w.keyName} aria-label={w.keyName} maxLength={200} />
          <button type="submit" className="gm-btn small" disabled={pending}>{w.createKey}</button>
        </form>
        {err && <p className="gm-err">{err}</p>}
      </div>

      <div>
        <strong>{w.actionsTitle}</strong>
        {initial.actions.length === 0 && <p className="gm-hint" style={{ margin: "4px 0 0" }}>{w.noActions}</p>}
        {initial.actions.map((x) => (
          <div key={x.id} className="gm-hint" style={{ margin: "4px 0 0" }}>
            <bdi>{x.client}</bdi> · <bdi className="gm-ltr" dir="ltr">{x.tool}</bdi> · {x.ok ? w.actionOk : w.actionFailed} · {ago(x.at, t)}
          </div>
        ))}
      </div>
    </div>
  );
}
