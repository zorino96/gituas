"use client";

// The Telegram Business card: whether the bot is connected to the owner's own Telegram account, what it may do, and how to connect it.
// The page mounts it only when TELEGRAM_BUSINESS is on and the person may configure; the state is read when the card opens.
import { useEffect, useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramBusinessWords } from "@/lib/i18n/telegram-business";
import { BUSINESS_RIGHT_KEYS } from "@/lib/telegram/business-rights";
import { loadBusinessStateAction, type BusinessStateResult } from "./business-actions";
import { Ltr } from "./ltr";

export function BusinessCard() {
  const lang = useLang();
  const w = telegramBusinessWords(lang);
  const [result, setResult] = useState<BusinessStateResult | null>(null);
  const [pending, start] = useTransition();

  function load() {
    start(async () => setResult(await loadBusinessStateAction()));
  }
  // The first read happens once, when the card appears.
  useEffect(() => {
    let live = true;
    loadBusinessStateAction().then((r) => {
      if (live) setResult(r);
    });
    return () => {
      live = false;
    };
  }, []);

  const state = result?.ok ? result.state : null;
  return (
    <section className="gm-card" aria-labelledby="tg-business-title">
      <h3 id="tg-business-title">{w.title}</h3>
      <p className="gm-hint">{w.intro}</p>
      {!result ? <p className="gm-hint">{w.loading}</p> : null}
      {result && !result.ok ? <p role="status" className="gm-note warn">{result.error}</p> : null}
      {state ? (
        <>
          <h4>{w.statusTitle}</h4>
          <p>
            <span className={state.answering ? "gm-badge" : "gm-badge ghost"}>{state.connections.length ? (state.answering ? w.answering : w.notAnswering) : w.notConnected}</span>
          </p>
          {state.connections.length && !state.automationOn ? <p className="gm-hint">{w.automationOff}</p> : null}
          {state.connections.length && state.connections.every((c) => !c.enabled) ? <p className="gm-hint">{w.connectionOff}</p> : null}
          {state.connections.length && state.connections.every((c) => !c.canReply) ? <p className="gm-hint">{w.cannotReply}</p> : null}
          {state.connections.length ? (
            <>
              <p className="gm-hint">{w.connected}</p>
              <h4>{w.rightsTitle}</h4>
              <ul>
                {BUSINESS_RIGHT_KEYS.filter((k) => state.connections.some((c) => c.rights.includes(k))).map((k) => (
                  <li key={k}>{w.rights[k]}</li>
                ))}
              </ul>
              {BUSINESS_RIGHT_KEYS.every((k) => !state.connections.some((c) => c.rights.includes(k))) ? <p className="gm-hint">{w.noRights}</p> : null}
              <p className="gm-hint">{state.canStories ? w.storiesOn : w.storiesOff}</p>
            </>
          ) : null}
        </>
      ) : null}
      <h4>{w.stepsTitle}</h4>
      <ol>
        {w.steps.map((s) => (
          <li key={s}>
            <Ltr text={s} />
          </li>
        ))}
      </ol>
      <h4>{w.switchTitle}</h4>
      <p className="gm-hint">{w.switchHint}</p>
      <p className="gm-hint">{w.restNote}</p>
      <p className="gm-hint">{w.premiumNote}</p>
      <button type="button" className="gm-btn ghost" onClick={load} disabled={pending}>
        {w.refresh}
      </button>
    </section>
  );
}
