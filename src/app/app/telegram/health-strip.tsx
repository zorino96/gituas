"use client";

// The health line at the top of the Telegram page: bot link, state chip, one sentence, and (token revoked) a form to paste a new token.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramPageWords, type PageStateKey } from "@/lib/i18n/telegram-page";
import { connectTelegramAction } from "./actions";
import { Ltr } from "./ltr";

export function HealthStrip({ state, username, canConfigure }: { state: PageStateKey; username: string; canConfigure: boolean }) {
  const lang = useLang();
  const p = telegramPageWords(lang);
  const w = telegramWords(lang);
  const router = useRouter();
  const [token, setToken] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function reconnect() {
    setNote(null);
    start(async () => {
      const r = await connectTelegramAction(token);
      if (r.ok) {
        setToken("");
        setNote({ ok: true, text: p.reconnected });
        router.refresh();
      } else {
        setNote({ ok: false, text: r.error === "off" ? w.errors.off : r.error });
      }
    });
  }

  return (
    <section className="gm-card" aria-labelledby="tg-health-title">
      <h3 id="tg-health-title">{p.healthTitle}</h3>
      <p>
        <span className={state === "ok" ? "gm-badge" : "gm-badge ghost"}>{p.state[state]}</span>
        {username ? (
          <>
            {" "}
            <a href={`https://t.me/${username}`} target="_blank" rel="noopener noreferrer">
              <bdi dir="ltr">https://t.me/{username}</bdi>
            </a>
          </>
        ) : null}
      </p>
      {p.hint[state] ? <p className="gm-hint"><Ltr text={p.hint[state]} /></p> : null}
      {state === "token_revoked" && canConfigure ? (
        <div className="gm-field">
          <label htmlFor="tg-new-token">{p.newTokenLabel}</label>
          <input
            id="tg-new-token"
            className="gm-input gm-ltr"
            dir="ltr"
            type="password"
            autoComplete="off"
            placeholder={w.tokenPlaceholder}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <button type="button" className="gm-btn" onClick={reconnect} disabled={pending || !token.trim()}>
            {pending ? p.reconnecting : p.reconnect}
          </button>
        </div>
      ) : null}
      {note ? <p role="status" className={note.ok ? "gm-ok" : "gm-err"}>{note.text}</p> : null}
    </section>
  );
}
