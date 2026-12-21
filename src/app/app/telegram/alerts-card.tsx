"use client";

// The owner alerts card on the Telegram page (PLAN-3): link the owner's own Telegram to the shop's bot, switch the kinds, switch off.
// The page mounts it only for people with the `configure` right and only while TELEGRAM_OWNER_ALERTS is on for the workspace.
// The one-time link lives only in this component's state (it is never stored or logged) and is dropped when it runs out.
import { useEffect, useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramAlertsWords, type AlertKindKey } from "@/lib/i18n/telegram-alerts";
import { createOwnerLinkAction, ownerAlertStateAction, setOwnerAlertKindsAction, unlinkOwnerAction } from "./alerts-actions";
import { Ltr } from "./ltr";

const KINDS: AlertKindKey[] = ["needs_you", "order", "fault", "plan"];
const POLL_MS = 3000;

export type AlertsInitial = { linked: boolean; kinds: Record<AlertKindKey, boolean> };
type Open = { link: string; qr: { path: string; size: number }; expiresAt: number };

export function AlertsCard({ storeId, initial }: { storeId: string | null; initial: AlertsInitial | null }) {
  const w = telegramAlertsWords(useLang());
  const [linked, setLinked] = useState(initial?.linked ?? false);
  const [kinds, setKinds] = useState<Record<AlertKindKey, boolean>>(initial?.kinds ?? (Object.fromEntries(KINDS.map((k) => [k, true])) as Record<AlertKindKey, boolean>));
  const [open, setOpen] = useState<Open | null>(null);
  const [expired, setExpired] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  // While a link is open: look every 3 seconds whether the owner pressed Start; stop when linked or when the link ran out.
  useEffect(() => {
    if (!open || linked || !storeId) return;
    let live = true;
    const timer = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t > open.expiresAt) {
        setOpen(null);
        setExpired(true);
        return;
      }
      void ownerAlertStateAction(storeId).then((r) => {
        if (!live || !r.ok || !r.linked) return;
        setLinked(true);
        setKinds(r.kinds);
        setOpen(null);
      });
    }, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [open, linked, storeId]);

  // Not connected yet: a short teaser, no button.
  if (!storeId) {
    return (
      <section className="gm-card" id="owner-alerts" aria-labelledby="tg-alerts-title">
        <h3 id="tg-alerts-title">{w.title}</h3>
        <p className="gm-hint">{w.connectFirst}</p>
      </section>
    );
  }

  function fail(error: string) {
    setNote({ ok: false, text: error === "off" ? w.errors.failed : error });
  }

  function press() {
    setNote(null);
    setExpired(false);
    start(async () => {
      const r = await createOwnerLinkAction(storeId as string).catch(() => null);
      if (r?.ok) {
        setNow(Date.now());
        setOpen({ link: r.link, qr: r.qr, expiresAt: r.expiresAt });
      } else fail(r && !r.ok ? r.error : w.errors.failed);
    });
  }

  function toggle(kind: AlertKindKey, on: boolean) {
    setNote(null);
    const before = kinds;
    setKinds({ ...kinds, [kind]: on });
    start(async () => {
      const r = await setOwnerAlertKindsAction(storeId as string, { [kind]: on }).catch(() => null);
      if (r?.ok) {
        setKinds(r.kinds);
        setLinked(r.linked);
        setNote({ ok: true, text: w.saved });
      } else {
        setKinds(before);
        fail(r && !r.ok ? r.error : w.errors.failed);
      }
    });
  }

  function unlink() {
    if (!window.confirm(w.unlinkConfirm)) return;
    setNote(null);
    start(async () => {
      const r = await unlinkOwnerAction(storeId as string).catch(() => null);
      if (r?.ok) {
        setLinked(r.linked);
        setKinds(r.kinds);
        setNote({ ok: true, text: w.unlinked });
      } else fail(r && !r.ok ? r.error : w.errors.failed);
    });
  }

  const minutes = open ? Math.max(1, Math.ceil((open.expiresAt - now) / 60_000)) : 0;

  return (
    <section className="gm-card" id="owner-alerts" aria-labelledby="tg-alerts-title">
      <h3 id="tg-alerts-title">{w.title}</h3>

      {linked ? (
        <>
          <p>
            <span className="gm-badge">{w.linkedTitle}</span>
          </p>
          <p className="gm-hint"><Ltr text={w.linkedHint} /></p>
          <h4>{w.kindsTitle}</h4>
          {KINDS.map((k) => (
            <label key={k} className="gm-row" style={{ gap: 8, alignItems: "flex-start", marginBottom: 6 }}>
              <input type="checkbox" checked={kinds[k]} disabled={pending} onChange={(e) => toggle(k, e.target.checked)} style={{ marginTop: 4 }} />
              <span>
                {w.kinds[k].label}
                <br />
                <small className="gm-hint">{w.kinds[k].hint}</small>
              </span>
            </label>
          ))}
          <p>
            <button type="button" className="gm-btn quiet small" disabled={pending} onClick={unlink}>
              {pending ? w.unlinking : w.unlink}
            </button>
          </p>
        </>
      ) : (
        <>
          <p className="gm-hint">{w.intro}</p>
          <h4>{w.stepsTitle}</h4>
          <ol>
            {w.steps.map((s) => (
              <li key={s}><Ltr text={s} /></li>
            ))}
          </ol>
          {open ? (
            <div className="gm-field">
              <label>{w.linkLabel}</label>
              <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <bdi dir="ltr" className="gm-text" style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{open.link}</bdi>
                <button
                  type="button"
                  className="gm-btn quiet small"
                  onClick={() => {
                    void navigator.clipboard?.writeText(open.link).then(() => {
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1800);
                    });
                  }}
                >
                  {copied ? w.copied : w.copy}
                </button>
                <a className="gm-btn small" href={open.link} target="_blank" rel="noopener noreferrer">{w.openTelegram}</a>
              </div>
              <p className="gm-hint">{w.validFor(minutes)} {w.doNotShare}</p>
              {open.qr.path && (
                <svg viewBox={`0 0 ${open.qr.size} ${open.qr.size}`} role="img" aria-label={w.qrAlt} width={180} height={180} style={{ background: "#fff" }} shapeRendering="crispEdges">
                  <path d={open.qr.path} fill="#000" />
                </svg>
              )}
              <p className="gm-hint" role="status"><Ltr text={w.waiting} /></p>
            </div>
          ) : (
            <p>
              <button type="button" className="gm-btn" disabled={pending} onClick={press}>
                {pending ? w.working : w.button}
              </button>
            </p>
          )}
          {expired ? <p role="status" className="gm-hint">{w.expired}</p> : null}
        </>
      )}

      {note ? <p role="status" className="gm-hint" style={{ color: note.ok ? undefined : "var(--gm-danger, #b00020)" }}>{note.text}</p> : null}
      <p className="gm-hint">{w.limits}</p>
    </section>
  );
}
