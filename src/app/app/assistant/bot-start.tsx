"use client";

// "Shall I turn your bot on?" One tap turns the automatic replies on (see src/lib/shop/bot-start.ts). Drawn in the chat and on the Today page
// for a shop that connected an account and never switched them on. "Not now" hides it on this device for a day.

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";

import { useT } from "@/lib/i18n/client";
import type { BotOff } from "@/lib/shop/bot-start";
import { startBotAction } from "./bot-start-actions";

const DAY = 86_400_000;

export function BotStart({ workspaceId, off, compact = false }: { workspaceId: string; off: BotOff; /** Above a chat that has messages. */ compact?: boolean }) {
  const t = useT().assistant.botStart;
  const key = `gm_bot_later_${workspaceId}`;
  const [state, setState] = useState<"ask" | "later" | "on" | "failed">("ask");
  const [pending, start] = useTransition();
  useEffect(() => {
    try {
      if (Date.now() - Number(window.localStorage.getItem(key) ?? 0) < DAY) setState("later");
    } catch {
      /* it asks */
    }
  }, [key]);

  if (state === "later") return null;
  if (state === "on")
    return (
      <section className={`cf${compact ? " compact" : ""}`} role="status">
        <b className="cf-title kufi">{t.done}</b>
        <p className="cf-why">{t.doneNext}</p>
        <div className="cf-more">
          <Link className="gm-btn small quiet" href="/app/products" prefetch={false}>{t.addProduct}</Link>
          <Link className="gm-btn small quiet" href="/app/automation" prefetch={false}>{t.settings}</Link>
        </div>
      </section>
    );
  return (
    <section className={`cf${compact ? " compact" : ""}`} aria-label={t.title}>
      <b className="cf-title kufi">{t.title}</b>
      <p className="cf-why">{off.waiting > 0 ? `${t.waiting(off.waiting)} ` : ""}{t.why}</p>
      {state === "failed" && <p className="ch-err cf-err" role="alert">{t.failed}</p>}
      <div className="cf-buttons">
        <button
          type="button"
          className="gm-btn cf-big"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await startBotAction(workspaceId).catch(() => ({ ok: false }));
              setState(r.ok ? "on" : "failed");
            })
          }
        >
          {t.yes}
        </button>
        <button
          type="button"
          className="gm-btn quiet"
          disabled={pending}
          onClick={() => {
            try {
              window.localStorage.setItem(key, String(Date.now()));
            } catch {
              /* hidden until the next visit */
            }
            setState("later");
          }}
        >
          {t.later}
        </button>
      </div>
    </section>
  );
}
