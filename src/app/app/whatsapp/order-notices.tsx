"use client";

// Automatic order notices (G-27): the switch, one UTILITY template per order status, and what fills each of its variables.
// Mobile-first: one column of full-width controls; text direction follows the language (the template names stay left-to-right).

import { useState, useTransition } from "react";

import { useLang, useT } from "@/lib/i18n/client";
import { waOrderNoticeCopy } from "@/lib/i18n/wa-order-notice";
import { NOTICE_FIELDS, NOTICE_STATUSES, type NoticeEvent, type NoticeSettings, type NoticeStatus } from "@/lib/orders/notice-rules";
import type { NoticeRow } from "@/lib/orders/notice";
import type { WaTemplate } from "@/lib/whatsapp/cloud";
import { ago } from "../format";
import { saveOrderNoticeAction, sendOrderNoticeAction } from "./actions";

type Note = { ok: boolean; text: string } | null;
const key = (x: { name: string; language: string }) => `${x.name}|${x.language}`;

export function OrderNotices({ settings, templates, recent, canConfigure }: { settings: NoticeSettings; templates: WaTemplate[] | null; recent: NoticeRow[]; canConfigure: boolean }) {
  const lang = useLang();
  const all = useT();
  const c = waOrderNoticeCopy(lang);
  const [enabled, setEnabled] = useState(settings.enabled);
  const [events, setEvents] = useState<Partial<Record<NoticeStatus, NoticeEvent>>>(settings.events);
  const [note, setNote] = useState<Note>(null);
  const [rowNote, setRowNote] = useState<Note>(null);
  const [pending, start] = useTransition();

  // Only what the app can send on its own: approved, utility, no media header or valued button.
  const usable = (templates ?? []).filter((x) => x.status === "APPROVED" && x.category === "UTILITY" && x.sendable);
  const find = (e: NoticeEvent | undefined) => (e ? usable.find((x) => x.name === e.name && x.language === e.language) : undefined);

  const pick = (status: NoticeStatus, value: string) =>
    setEvents((prev) => {
      const next = { ...prev };
      const tpl = usable.find((x) => key(x) === value);
      if (!tpl) delete next[status];
      else next[status] = { name: tpl.name, language: tpl.language, fields: tpl.vars.map((_, i) => prev[status]?.fields[i] ?? NOTICE_FIELDS[Math.min(i, NOTICE_FIELDS.length - 1)]) };
      return next;
    });
  const setField = (status: NoticeStatus, i: number, f: string) =>
    setEvents((prev) => {
      const e = prev[status];
      if (!e) return prev;
      const fields = [...e.fields];
      fields[i] = f as NoticeEvent["fields"][number];
      return { ...prev, [status]: { ...e, fields } };
    });

  return (
    <>
      <p className="gm-sec">{c.sec}</p>
      <p className="gm-hint">{c.hint}</p>
      <div className="gm-card">
        <label className="gm-row" style={{ gap: 8, alignItems: "flex-start", marginBottom: 6 }}>
          <input type="checkbox" checked={enabled} disabled={!canConfigure || pending} onChange={(e) => setEnabled(e.target.checked)} style={{ marginTop: 4 }} />
          <span>{c.enabled}</span>
        </label>
        <p className="gm-hint">{c.enabledHint}</p>
        {templates !== null && usable.length === 0 ? <p className="gm-sub">{c.noApproved}</p> : null}

        {NOTICE_STATUSES.map((status) => {
          const e = events[status];
          const tpl = find(e);
          return (
            <div key={status} style={{ marginBottom: 12 }}>
              <label className="gm-hint" htmlFor={`wa-notice-${status}`}>{c.status[status]} · {c.pickTemplate}</label>
              <select
                id={`wa-notice-${status}`}
                className="gm-input"
                dir="ltr"
                style={{ display: "block", width: "100%" }}
                disabled={!canConfigure || pending}
                value={e ? key(e) : ""}
                onChange={(ev) => pick(status, ev.target.value)}
              >
                <option value="">{c.noTemplate}</option>
                {usable.map((x) => (
                  <option key={key(x)} value={key(x)}>{x.name} ({x.language})</option>
                ))}
                {e && !tpl ? <option value={key(e)}>{e.name} ({e.language})</option> : null}
              </select>
              {tpl ? (
                <>
                  <p className="gm-hint" dir="auto" style={{ margin: "4px 0" }}>{tpl.body}</p>
                  {tpl.vars.map((v, i) => (
                    <div key={v}>
                      <label className="gm-hint" htmlFor={`wa-notice-${status}-${i}`}>{c.fieldFor(v)}</label>
                      <select
                        id={`wa-notice-${status}-${i}`}
                        className="gm-input"
                        style={{ display: "block", width: "100%", marginBottom: 4 }}
                        disabled={!canConfigure || pending}
                        value={e?.fields[i] ?? ""}
                        onChange={(ev) => setField(status, i, ev.target.value)}
                      >
                        {NOTICE_FIELDS.map((f) => (
                          <option key={f} value={f}>{c.field[f]}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </>
              ) : null}
            </div>
          );
        })}

        {canConfigure ? (
          <button
            type="button"
            className="gm-btn"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await saveOrderNoticeAction({ enabled, events });
                setNote(r.ok ? { ok: true, text: c.saved } : { ok: false, text: r.error });
              })
            }
          >
            {c.save}
          </button>
        ) : null}
        {note ? <p className={note.ok ? "gm-ok" : "gm-err"}>{note.text}</p> : null}
      </div>

      <p className="gm-sec">{c.recent}</p>
      <div className="gm-card">
        {recent.length === 0 ? (
          <p className="gm-sub">{c.noRecent}</p>
        ) : (
          recent.map((r) => (
            <div key={r.id} className="gm-target">
              <div>
                <p dir="auto">
                  <bdi className="gm-ltr" dir="ltr">{r.ref}</bdi> · {r.customer || "—"} · {c.status[r.status]}
                </p>
                <small dir="auto">
                  {c.result[r.result] ?? r.result}
                  {r.reason ? ` · ${c.reasons[r.reason] ?? r.reason}` : ""} · {ago(r.at, all)}
                </small>
              </div>
              {(r.result === "FAILED" || r.result === "SKIPPED") && canConfigure ? (
                <button
                  type="button"
                  className="gm-btn small quiet"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const x = await sendOrderNoticeAction(r.orderId, r.status);
                      setRowNote(x.ok ? { ok: true, text: c.retried } : { ok: false, text: x.error });
                    })
                  }
                >
                  {c.retry}
                </button>
              ) : null}
            </div>
          ))
        )}
        {rowNote ? <p className={rowNote.ok ? "gm-ok" : "gm-err"}>{rowNote.text}</p> : null}
      </div>
    </>
  );
}
