"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { CopyButton } from "@/app/partner/copy-button";
import { EarningsView } from "@/app/partner/earnings-view";
import { Ltr } from "@/app/partner/ltr";
import type { Lang } from "@/lib/i18n/lang";
import { PARTNER_WORDS, partnerIqd, partnerNum } from "@/lib/i18n/partner-words";
import { suggestCode } from "@/lib/partners/code";
import type { PartnerEarnings, SaleRow } from "@/lib/partners/earnings";
import { createPartnerAction, recordPayoutAction, setPartnerActiveAction, voidSaleAction } from "./actions";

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
  /** The commission of this partner (null when it could not be loaded). */
  earnings: PartnerEarnings | null;
}
export interface OwnerTotals {
  clicks: number;
  signups: number;
  paidCustomers: number;
  paidIqd: number;
}

/** "Void sale": the owner refunded this customer, so the sale earns the partner nothing. Asks for a short reason; the server writes it once. */
function VoidSale({ lang, partnerId, sale }: { lang: Lang; partnerId: string; sale: SaleRow }) {
  const w = PARTNER_WORDS[lang].earn;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (sale.status === "voided" || !sale.ref) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await voidSaleAction({ partnerId, ref: sale.ref, reason });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  if (!open)
    return (
      <button type="button" className="gm-btn quiet small" style={{ marginTop: 6 }} onClick={() => setOpen(true)}>
        {w.voidSale}
      </button>
    );
  return (
    <form className="gm-stack" onSubmit={submit} noValidate style={{ marginTop: 6 }}>
      <div className="gm-field">
        <label htmlFor={`vo-${sale.ref}`}>{w.voidReason}</label>
        <input id={`vo-${sale.ref}`} className="gm-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} autoComplete="off" required />
      </div>
      {error && <p className="gm-err" role="alert" style={{ margin: 0 }}>{error}</p>}
      <div className="gm-row">
        <button type="submit" className="gm-btn danger small" disabled={pending || !reason.trim()}>
          {pending ? w.voiding : w.voidConfirm}
        </button>
        <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setOpen(false)}>
          ×
        </button>
      </div>
    </form>
  );
}

/** "Mark paid": what the owner paid to one partner, written down by hand. The server refuses more than the balance. */
function PayoutForm({ lang, partnerId, balance }: { lang: Lang; partnerId: string; balance: number }) {
  const w = PARTNER_WORDS[lang].earn;
  const router = useRouter();
  const [today] = useState(() => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10)); // the Baghdad day when the form opened
  const [amount, setAmount] = useState(balance > 0 ? String(balance) : "");
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);
    start(async () => {
      const r = await recordPayoutAction({ partnerId, amountIqd: Number(amount.replace(/[^\d]/g, "")), paidOn, note });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setNote("");
      setAmount("");
      setDone(true);
      router.refresh();
    });
  }

  return (
    <form className="gm-stack" onSubmit={submit} noValidate style={{ marginTop: 12 }}>
      <p className="gm-sec">{w.markPaid}</p>
      <div className="gm-field">
        <label htmlFor={`po-amount-${partnerId}`}>{w.amount}</label>
        <input id={`po-amount-${partnerId}`} className="gm-input gm-ltr" dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" required />
      </div>
      <div className="gm-field">
        <label htmlFor={`po-date-${partnerId}`}>{w.paidOn}</label>
        <input id={`po-date-${partnerId}`} type="date" className="gm-input gm-ltr" dir="ltr" value={paidOn} max={today} onChange={(e) => setPaidOn(e.target.value)} required />
      </div>
      <div className="gm-field">
        <label htmlFor={`po-note-${partnerId}`}>{w.note}</label>
        <input id={`po-note-${partnerId}`} className="gm-input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
      </div>
      {error && <p className="gm-err" role="alert" style={{ margin: 0 }}>{error}</p>}
      {done && !error && <p className="gm-ok" role="status" style={{ margin: 0 }}>{w.saved}</p>}
      <button type="submit" className="gm-btn" disabled={pending || !amount.trim() || !paidOn}>
        {pending ? w.saving : w.save}
      </button>
    </form>
  );
}

export function PartnersClient({ lang, rows, totals, earningsFailed = false }: { lang: Lang; rows: OwnerRow[]; totals: OwnerTotals; earningsFailed?: boolean }) {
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
            // The suggested code is selected on focus, so typing replaces it instead of adding to it.
            onFocus={(e) => {
              if (!codeTouched) e.target.select();
            }}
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
                <th scope="col" className="pt-num">{PARTNER_WORDS[lang].earn.owedNow}</th>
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
                  <td className="pt-num">{r.earnings ? iqd(r.earnings.totals.balanceIqd) : "-"}</td>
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
                <th className="pt-num">{iqd(rows.reduce((sum, r) => sum + (r.earnings?.totals.balanceIqd ?? 0), 0))}</th>
                <th colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {rows.some((r) => r.earnings) && <p className="gm-note" style={{ marginTop: 12 }}>{PARTNER_WORDS[lang].earn.voidNote}</p>}
      {earningsFailed && <p className="gm-note warn" role="alert">{PARTNER_WORDS[lang].earn.unavailable}</p>}
      {rows.map((r) =>
        r.earnings ? (
          <details key={r.id} className="gm-card" style={{ marginTop: 12 }}>
            <summary>
              <b>{r.name}</b> · {PARTNER_WORDS[lang].earn.owedNow}: {iqd(r.earnings.totals.balanceIqd)}
            </summary>
            <EarningsView lang={lang} earnings={r.earnings} heading="h3" owner saleExtra={(s) => <VoidSale lang={lang} partnerId={r.id} sale={s} />} />
            <PayoutForm lang={lang} partnerId={r.id} balance={Math.max(0, r.earnings.totals.balanceIqd)} />
          </details>
        ) : null,
      )}
      <p className="gm-note" style={{ marginTop: 16 }}>{w.note}</p>
    </div>
  );
}
