"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { CopyButton } from "@/app/partner/copy-button";
import { Ltr } from "@/app/partner/ltr";
import type { Lang } from "@/lib/i18n/lang";
import { PARTNER_WORDS, partnerIqd, partnerNum } from "@/lib/i18n/partner-words";
import { suggestCode } from "@/lib/partners/code";
import { createPartnerAction, setPartnerActiveAction } from "./actions";

export interface OwnerRow {
  id: string;
  name: string;
  email: string;
  code: string;
  active: boolean;
  link: string;
  clicks: number;
  signups: number;
  paidCustomers: number;
  paidIqd: number;
}
export interface OwnerTotals {
  clicks: number;
  signups: number;
  paidCustomers: number;
  paidIqd: number;
}

export function PartnersClient({ lang, rows, totals }: { lang: Lang; rows: OwnerRow[]; totals: OwnerTotals }) {
  const w = PARTNER_WORDS[lang].owner;
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const n = (v: number) => partnerNum(lang, v);
  const iqd = (v: number) => partnerIqd(lang, v, w);
  const taken = rows.map((r) => r.code);

  function onName(value: string) {
    setName(value);
    // The code follows the name until the owner types in the code box.
    if (!codeTouched) setCode(value.trim() ? suggestCode(value, taken) : "");
  }

  function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);
    start(async () => {
      const r = await createPartnerAction({ name, email, code });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setName("");
      setEmail("");
      setCode("");
      setCodeTouched(false);
      setDone(true);
      router.refresh();
    });
  }

  function toggle(row: OwnerRow) {
    setError(null);
    start(async () => {
      const r = await setPartnerActiveAction(row.id, !row.active);
      if (!r.ok) setError(r.error);
      router.refresh();
    });
  }

  return (
    <div className="gm-narrow">
      <h1 className="gm-title">{w.title}</h1>
      <p className="gm-sub">{w.sub}</p>

      <p className="gm-sec">{w.createTitle}</p>
      <form className="gm-card gm-stack" onSubmit={create} noValidate>
        <div className="gm-field">
          <label htmlFor="pa-name">{w.name}</label>
          <input id="pa-name" className="gm-input" value={name} maxLength={80} onChange={(e) => onName(e.target.value)} autoComplete="off" required />
        </div>
        <div className="gm-field">
          <label htmlFor="pa-email">{w.email}</label>
          <input id="pa-email" type="email" className="gm-input gm-ltr" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" required />
          <p className="gm-hint">{w.emailHint}</p>
        </div>
        <div className="gm-field">
          <label htmlFor="pa-code">{w.code}</label>
          <input
            id="pa-code"
            className="gm-input gm-ltr"
            dir="ltr"
            value={code}
            maxLength={32}
            onChange={(e) => {
              setCodeTouched(true);
              setCode(e.target.value.toLowerCase());
            }}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <p className="gm-hint">{w.codeHint}</p>
        </div>
        {error && <p className="gm-err" role="alert" style={{ margin: 0 }}>{error}</p>}
        {done && !error && <p className="gm-ok" role="status" style={{ margin: 0 }}>{w.added}</p>}
        <button type="submit" className="gm-btn" disabled={pending || !name.trim() || !email.trim() || !code.trim()}>
          {pending ? w.adding : w.add}
        </button>
      </form>

      <p className="gm-sec">{w.title}</p>
      {rows.length === 0 ? (
        <p className="gm-note">{w.none}</p>
      ) : (
        <div className="gm-card pt-scroll">
          <table className="pt-table">
            <thead>
              <tr>
                <th scope="col">{w.colPartner}</th>
                <th scope="col">{w.colCode}</th>
                <th scope="col" className="pt-num">{w.colVisits}</th>
                <th scope="col" className="pt-num">{w.colSignups}</th>
                <th scope="col" className="pt-num">{w.colPaying}</th>
                <th scope="col" className="pt-num">{w.colAmount}</th>
                <th scope="col">{w.colStatus}</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b>{r.name}</b>
                    <br />
                    <span className="gm-hint">
                      <Ltr>{r.email}</Ltr>
                    </span>
                  </td>
                  <td>
                    <Ltr>{r.code}</Ltr>
                  </td>
                  <td className="pt-num">{n(r.clicks)}</td>
                  <td className="pt-num">{n(r.signups)}</td>
                  <td className="pt-num">{n(r.paidCustomers)}</td>
                  <td className="pt-num">{iqd(r.paidIqd)}</td>
                  <td>
                    <div className="gm-row">
                      <button type="button" role="switch" aria-checked={r.active} aria-label={`${r.name}: ${r.active ? w.active : w.off}`} className="gm-knob" disabled={pending} onClick={() => toggle(r)}>
                        <i />
                      </button>
                      <span className={r.active ? "gm-badge" : "gm-badge ghost"}>{r.active ? w.active : w.off}</span>
                    </div>
                  </td>
                  <td>
                    <CopyButton text={r.link} label={w.copy} doneLabel={w.copied} failLabel={w.copyFailed} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>{w.total}</th>
                <th className="pt-num">{n(totals.clicks)}</th>
                <th className="pt-num">{n(totals.signups)}</th>
                <th className="pt-num">{n(totals.paidCustomers)}</th>
                <th className="pt-num">{iqd(totals.paidIqd)}</th>
                <th colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="gm-note" style={{ marginTop: 16 }}>{w.note}</p>
    </div>
  );
}
