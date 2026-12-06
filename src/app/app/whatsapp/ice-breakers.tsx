"use client";

// Quick questions and "/" commands on the WhatsApp number (G-28). The card reads what WhatsApp holds when it opens, so the shop
// always sees the live list. If WhatsApp refuses to return it (for example, the number does not support it), the form is replaced
// by the reason. Mobile-first: one column of full-width fields; the command names stay left-to-right.

import { useEffect, useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { waIceBreakerCopy } from "@/lib/whatsapp/ice-breaker-copy";
import { COMMAND_MAX, COMMAND_NAME_CHARS, ICE_BREAKER_CHARS, ICE_BREAKER_MAX, COMMAND_HINT_CHARS } from "@/lib/whatsapp/ice-breakers";
import { loadIceBreakersAction, saveIceBreakersAction } from "./actions";

type Note = { ok: boolean; text: string } | null;
type Cmd = { name: string; hint: string };

export function IceBreakers() {
  const c = waIceBreakerCopy(useLang());
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<string[]>([]);
  const [commands, setCommands] = useState<Cmd[]>([]);
  const [note, setNote] = useState<Note>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    loadIceBreakersAction()
      .then((r) => {
        if (!alive) return;
        if (r.ok) {
          setPrompts(r.value.prompts);
          setCommands(r.value.commands);
        } else {
          setLoadError(r.error);
        }
      })
      .catch(() => {
        if (alive) setLoadError(c.unavailable);
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
    // Loaded once, when the card opens.
  }, []);

  const setPrompt = (i: number, v: string) => setPrompts((prev) => prev.map((p, j) => (j === i ? v : p)));
  const setCommand = (i: number, patch: Partial<Cmd>) => setCommands((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <>
      <p className="gm-sec">{c.sec}</p>
      <div className="gm-card">
        <p className="gm-hint">{c.hint}</p>
        {!loaded ? (
          <p className="gm-sub">{c.loading}</p>
        ) : loadError ? (
          <>
            <p className="gm-sub">{c.unavailable}</p>
            <p className="gm-hint" dir="auto">{loadError}</p>
          </>
        ) : (
          <>
            <label className="gm-hint">{c.promptsLabel}</label>
            <p className="gm-hint">{c.promptHint}</p>
            {prompts.map((p, i) => (
              <div key={i} className="gm-row" style={{ gap: 6, marginBottom: 6 }}>
                <input
                  className="gm-input"
                  dir="auto"
                  maxLength={ICE_BREAKER_CHARS}
                  aria-label={`${c.promptsLabel} ${i + 1}`}
                  value={p}
                  disabled={pending}
                  style={{ flex: 1, minWidth: 0 }}
                  onChange={(e) => setPrompt(i, e.target.value)}
                />
                <button type="button" className="gm-btn small quiet" disabled={pending} onClick={() => setPrompts((prev) => prev.filter((_, j) => j !== i))}>
                  {c.remove}
                </button>
              </div>
            ))}
            {prompts.length < ICE_BREAKER_MAX ? (
              <button type="button" className="gm-btn small quiet" disabled={pending} onClick={() => setPrompts((prev) => [...prev, ""])}>
                {c.addPrompt}
              </button>
            ) : null}

            <label className="gm-hint" style={{ display: "block", marginTop: 14 }}>{c.commandsLabel}</label>
            <p className="gm-hint">{c.commandHint}</p>
            {commands.map((cmd, i) => (
              <div key={i} style={{ marginBottom: 10 }}>
                <label className="gm-hint" htmlFor={`wa-cmd-name-${i}`}>{c.commandName}</label>
                <input
                  id={`wa-cmd-name-${i}`}
                  className="gm-input gm-ltr"
                  dir="ltr"
                  maxLength={COMMAND_NAME_CHARS}
                  value={cmd.name}
                  disabled={pending}
                  placeholder="price"
                  style={{ display: "block", width: "100%", marginBottom: 4 }}
                  onChange={(e) => setCommand(i, { name: e.target.value })}
                />
                <label className="gm-hint" htmlFor={`wa-cmd-hint-${i}`}>{c.commandDesc}</label>
                <input
                  id={`wa-cmd-hint-${i}`}
                  className="gm-input"
                  dir="auto"
                  maxLength={COMMAND_HINT_CHARS}
                  value={cmd.hint}
                  disabled={pending}
                  style={{ display: "block", width: "100%", marginBottom: 4 }}
                  onChange={(e) => setCommand(i, { hint: e.target.value })}
                />
                <button type="button" className="gm-btn small quiet" disabled={pending} onClick={() => setCommands((prev) => prev.filter((_, j) => j !== i))}>
                  {c.remove}
                </button>
              </div>
            ))}
            {commands.length < COMMAND_MAX ? (
              <button type="button" className="gm-btn small quiet" disabled={pending} onClick={() => setCommands((prev) => [...prev, { name: "", hint: "" }])}>
                {c.addCommand}
              </button>
            ) : null}

            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="gm-btn"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await saveIceBreakersAction({ prompts, commands });
                    setNote(r.ok ? { ok: true, text: c.saved } : { ok: false, text: r.error });
                  })
                }
              >
                {c.save}
              </button>
            </div>
            {note ? <p className={note.ok ? "gm-ok" : "gm-err"} dir="auto">{note.text}</p> : null}
          </>
        )}
      </div>
    </>
  );
}
