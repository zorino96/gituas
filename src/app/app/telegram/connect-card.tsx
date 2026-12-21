"use client";

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramGuideWords } from "@/lib/i18n/telegram-guide";
import { connectTelegramAction, disconnectTelegramAction } from "./actions";
import { Guide } from "./guide";
import { Ltr } from "./ltr";

export function ConnectCard({ connected, ownerAlerts = false }: { connected: { username: string } | null; ownerAlerts?: boolean }) {
  const lang = useLang();
  const w = telegramWords(lang);
  const g = telegramGuideWords(lang);
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // The action returns ready words, or "off" when the flag is off for this workspace.
  const show = (e: string) => setError(e === "off" ? w.errors.off : e);

  function connect() {
    setError(null);
    start(async () => {
      const r = await connectTelegramAction(token);
      if (r.ok) setToken("");
      else show(r.error);
    });
  }

  function disconnect() {
    if (!window.confirm(w.disconnectConfirm)) return;
    setError(null);
    start(async () => {
      const r = await disconnectTelegramAction();
      if (!r.ok) show(r.error);
    });
  }

  return (
    <div className="gm-card">
      <p className="gm-hint">{w.intro}</p>
      {connected ? (
        <>
          <p className="gm-ok">{connected.username ? w.connectedAs(connected.username) : w.connectedNoName}</p>
          <button type="button" className="gm-btn quiet" onClick={disconnect} disabled={pending}>
            {w.disconnect}
          </button>
          <Guide part="test" username={connected.username} open={false} compact ownerAlerts={ownerAlerts} />
          <Guide part="channel" username={connected.username} open={false} compact />
          <Guide part="help" username={connected.username} open={false} compact />
        </>
      ) : (
        <>
          <Guide part="create" />
          <div className="gm-note warn">
            <b>{g.tokenWarning.title}</b>
            <p><Ltr text={g.tokenWarning.body} /></p>
          </div>
          <div className="gm-field">
            <label htmlFor="tg-token">{w.tokenLabel}</label>
            <input
              id="tg-token"
              className="gm-input gm-ltr"
              dir="ltr"
              type="password"
              autoComplete="off"
              placeholder={w.tokenPlaceholder}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          <button type="button" className="gm-btn" onClick={connect} disabled={pending || !token.trim()}>
            {pending ? w.connecting : w.connect}
          </button>
          <p className="gm-hint">{g.consent}</p>
        </>
      )}
      {error ? <p className="gm-err">{error}</p> : null}
    </div>
  );
}
