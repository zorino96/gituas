"use client";

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { connectTelegramAction, disconnectTelegramAction } from "./actions";

// "@BotFather" and "/newbot" inside Kurdish or Arabic text: isolate the Latin bits, or the browser
// moves the @ and / to the wrong end ("BotFather@").
function Ltr({ text }: { text: string }) {
  return text.split(/([@/]?[A-Za-z][\w.]*)/).map((part, i) => (i % 2 ? <bdi key={i} dir="ltr">{part}</bdi> : part));
}

export function ConnectCard({ connected }: { connected: { username: string } | null }) {
  const w = telegramWords(useLang());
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
        </>
      ) : (
        <>
          <p className="gm-hint">{w.stepsTitle}</p>
          <ol className="gm-hint">
            <li><Ltr text={w.step1} /></li>
            <li><Ltr text={w.step2} /></li>
            <li><Ltr text={w.step3} /></li>
          </ol>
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
          <p className="gm-hint">{w.privacy}</p>
        </>
      )}
      {error ? <p className="gm-err">{error}</p> : null}
    </div>
  );
}
