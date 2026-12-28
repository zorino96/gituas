"use client";

// "Shall I turn your bot on?" One tap turns the automatic replies on (see src/lib/shop/bot-start.ts). Drawn in the chat and on the Today page
// for a shop that connected an account and never switched them on. "Not now" hides it on this device for a day. Outside Iraq the card
// that follows says how to see the first answer (off.first).

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";

import { useLang, useT } from "@/lib/i18n/client";
import { FIRST_RESULT_WORDS } from "@/lib/i18n/first-result-words";
import type { BotOff } from "@/lib/shop/bot-start";
import { startBotAction } from "./bot-start-actions";

const DAY = 86_400_000;
// The chat draws the card in another place once the first message is sent: the test card must not turn back into the question.
const turnedOn = new Set<string>();

export function BotStart({ workspaceId, off, compact = false, newestPostAt }: {
  workspaceId: string;
  off: BotOff;
  /** Above a chat that has messages. */
  compact?: boolean;
  /** When the screen already read the posts: the newest one's time, null for none. Left out where it is not known. */
  newestPostAt?: string | null;
}) {
  const t = useT().assistant.botStart;
  const w = FIRST_RESULT_WORDS[useLang()];
  const key = `gm_bot_later_${workspaceId}`;
  const [state, setState] = useState<"ask" | "later" | "on" | "failed">(off.first && turnedOn.has(workspaceId) ? "on" : "ask");
  const [pending, start] = useTransition();
  useEffect(() => {
    try {
      if (Date.now() - Number(window.localStorage.getItem(key) ?? 0) < DAY) setState("later");
    } catch {
      /* it asks */
    }
  }, [key]);

  if (state === "later") return null;
  if (state === "on" && off.first) {
    const { days, posts } = off.first;
    // Automatic replies cover only posts of the last `days` days. Undefined: nobody here knows how old the newest one is.
    const recent = newestPostAt === undefined ? undefined : newestPostAt !== null && Date.now() - Date.parse(newestPostAt) < days * DAY;
    return (
      <section className={`cf${compact ? " compact" : ""}`} role="status">
        <b className="cf-title kufi">{t.done}</b>
        <p className="cf-why">{recent === false ? w.none(days) : w.test(days)}</p>
        <div className="cf-more">
          {recent === false && <Link className="gm-btn small" href="/app/publish" prefetch={false}>{w.publish}</Link>}
          <Link className={`gm-btn small${recent === false ? " quiet" : ""}`} href="/app/comments" prefetch={false}>{w.see}</Link>
          {recent === undefined && <Link className="gm-btn small quiet" href="/app/publish" prefetch={false}>{w.firstPost}</Link>}
        </div>
        {posts != null && <p className="cf-nopage">{w.cap(posts)}</p>}
      </section>
    );
  }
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
              if (r.ok) turnedOn.add(workspaceId);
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
