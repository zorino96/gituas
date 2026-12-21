"use client";

// The Telegram order notice switch: one checkbox, a one-line explanation and the exact sample text per status.
// The page (TP25) mounts it only for people with the `configure` right and passes the saved state.
import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramNoticeWords, type NoticeStatusKey } from "@/lib/i18n/telegram-notice";
import { setTelegramOrderNoticesAction } from "./notice-actions";

const STATUSES: NoticeStatusKey[] = ["CONFIRMED", "SENT", "DELIVERED"];

export function NoticeCard({ initialOn, canConfigure = true }: { initialOn: boolean; canConfigure?: boolean }) {
  const lang = useLang();
  const w = telegramNoticeWords(lang);
  const [on, setOn] = useState(initialOn);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function change(next: boolean) {
    setNote(null);
    start(async () => {
      const r = await setTelegramOrderNoticesAction(next);
      if (r.ok) {
        setOn(r.on);
        setNote({ ok: true, text: w.saved });
      } else {
        setNote({ ok: false, text: r.error === "off" ? w.errors.failed : r.error });
      }
    });
  }

  return (
    <section className="gm-card" aria-labelledby="tg-notice-title">
      <h3 id="tg-notice-title">{w.title}</h3>
      <p className="gm-hint">{w.hint}</p>
      <label className="gm-row" style={{ gap: 8, alignItems: "flex-start", marginBottom: 6 }}>
        <input type="checkbox" checked={on} disabled={!canConfigure || pending} onChange={(e) => change(e.target.checked)} style={{ marginTop: 4 }} />
        <span>{w.switchLabel}</span>
      </label>
      <p className="gm-hint">{w.switchHint}</p>
      <p className="gm-hint" style={{ marginTop: 12 }}>{w.sampleTitle}</p>
      {STATUSES.map((s) => (
        <div key={s} style={{ marginBottom: 8 }}>
          <div className="gm-hint">{w.statusName[s]}</div>
          <pre style={{ whiteSpace: "pre-wrap", margin: 0, font: "inherit" }}>{w.message(s, w.sample)}</pre>
        </div>
      ))}
      {note ? <p role="status" className="gm-hint" style={{ color: note.ok ? undefined : "var(--gm-danger, #b00020)" }}>{note.text}</p> : null}
    </section>
  );
}
