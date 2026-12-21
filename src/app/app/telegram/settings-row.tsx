"use client";

// The Telegram row in Settings > connections: bot name, health chip, link to the Telegram page, Disconnect.
// The page passes it only when the Telegram flag is on for the workspace.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramPageWords, type PageStateKey } from "@/lib/i18n/telegram-page";
import { disconnectTelegramAction } from "./actions";

export type TelegramSettings = { connected: boolean; username: string; state: PageStateKey };

export function TelegramSettingsRow({ connected, username, state }: TelegramSettings) {
  const lang = useLang();
  const p = telegramPageWords(lang);
  const w = telegramWords(lang);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function disconnect() {
    if (!window.confirm(w.disconnectConfirm)) return;
    setError(null);
    start(async () => {
      const r = await disconnectTelegramAction().catch(() => null);
      if (r?.ok) router.refresh();
      else setError(r && !r.ok && r.error !== "off" ? r.error : p.settings.disconnectFailed);
    });
  }

  return (
    <>
      <div className="gm-target">
        <p>
          {p.settings.name}{" "}
          {connected ? (
            <span className={state === "ok" ? "gm-badge" : "gm-badge ghost"}>{p.state[state]}</span>
          ) : (
            <span className="gm-badge ghost">{p.settings.notConnected}</span>
          )}
        </p>
        <Link href="/app/telegram" className={`gm-btn small ${connected ? "quiet" : ""}`}>
          {connected ? p.settings.open : p.settings.connect}
        </Link>
      </div>
      {connected && (
        <div className="gm-target" style={{ paddingInlineStart: 18 }}>
          <small>{username ? <bdi dir="ltr">@{username}</bdi> : w.connectedNoName}</small>
          <button type="button" className="gm-btn small quiet" disabled={pending} onClick={disconnect}>
            {w.disconnect}
          </button>
        </div>
      )}
      {error ? <p className="gm-err">{error}</p> : null}
    </>
  );
}
