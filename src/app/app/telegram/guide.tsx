"use client";

import Link from "next/link";
import { useState } from "react";

import { useLang } from "@/lib/i18n/client";
import { dirOf } from "@/lib/i18n/lang";
import { BOTFATHER_URL, stepsOf, TELEGRAM_GUIDE_ORDER, telegramGuideWords, type GuidePartId } from "@/lib/i18n/telegram-guide";
import { Ltr } from "./ltr";

export type GuideProps = {
  part?: GuidePartId | "all";
  compact?: boolean;
  /** The connected bot's username; no username means the person has not connected yet. */
  username?: string | null;
  /** Overrides "first part open when not connected" (a bot without a username is still connected). */
  open?: boolean;
  /** Owner alerts are on for this workspace: the "alerts" step is added at the end of the test part. */
  ownerAlerts?: boolean;
};

// The third step of the "test" part tells the person to turn Auto replies on: it links to that screen.
const AUTO_REPLIES_STEP = { part: "test", index: 2 } as const;

function CopyButton({ text }: { text: string }) {
  const w = telegramGuideWords(useLang());
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="gm-btn small quiet"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? w.copied : w.copy}
    </button>
  );
}

export function Guide({ part = "all", compact = false, username = null, open, ownerAlerts = false }: GuideProps) {
  const lang = useLang();
  const w = telegramGuideWords(lang);
  const ids: readonly GuidePartId[] = part === "all" ? TELEGRAM_GUIDE_ORDER : [part];
  const firstOpen = open ?? !username;

  return (
    <div className="gm-guide" dir={dirOf(lang)}>
      {compact ? null : <p className="gm-hint">{w.intro}</p>}
      {ids.includes("create") ? (
      <p>
        <a className="gm-btn small" href={BOTFATHER_URL} target="_blank" rel="noopener noreferrer">
          <Ltr text={w.openBotFather} />
        </a>
      </p>
      ) : null}
      {ids.map((id, n) => {
        const p = w.parts[id];
        return (
          <details key={id} open={n === 0 && firstOpen}>
            <summary>
              <b>{p.title}</b>
            </summary>
            {compact ? null : <p className="gm-hint">{p.intro}</p>}
            <ol>
              {stepsOf(w, id, ownerAlerts).map((s, i) => (
                <li key={i}>
                  <b>
                    <Ltr text={s.title} />
                  </b>
                  <p>
                    <Ltr text={s.body} />
                  </p>
                  {s.copy ? (
                    <p>
                      <code dir="ltr">{s.copy}</code> <CopyButton text={s.copy} />
                    </p>
                  ) : null}
                  {s.warn ? (
                    <p className="gm-note warn">
                      <Ltr text={s.warn} />
                    </p>
                  ) : null}
                  {s.tip ? (
                    <p className="gm-hint">
                      <Ltr text={s.tip} />
                    </p>
                  ) : null}
                  {id === AUTO_REPLIES_STEP.part && i === AUTO_REPLIES_STEP.index ? (
                    <p>
                      <Link className="gm-btn small quiet" href="/app/automation" prefetch={false}>
                        {s.title}
                      </Link>
                    </p>
                  ) : null}
                  {ownerAlerts && id === "test" && s === w.ownerAlertsStep ? (
                    <p>
                      <Link className="gm-btn small quiet" href="/app/telegram#owner-alerts" prefetch={false}>
                        {s.title}
                      </Link>
                    </p>
                  ) : null}
                  {username && id === "test" && i === 0 ? (
                    <p>
                      <a href={`https://t.me/${username}`} target="_blank" rel="noopener noreferrer">
                        <bdi dir="ltr">@{username}</bdi>
                      </a>
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          </details>
        );
      })}
    </div>
  );
}
