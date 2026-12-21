"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import type { Lang } from "@/lib/i18n/lang";
import { PARTNER_WORDS, partnerNum } from "@/lib/i18n/partner-words";
import { requestPartnerCodeAction, verifyPartnerCodeAction } from "./actions";

const RESEND_WAIT_S = 60;

/** The partner's sign-in: the e-mail, then the code that was sent to it. It never says whether the address belongs to a partner. */
export function PartnerLoginForm({ lang }: { lang: Lang }) {
  const w = PARTNER_WORDS[lang].login;
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function request(address: string) {
    setError(null);
    start(async () => {
      const r = await requestPartnerCodeAction({ email: address });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setSentTo(r.email);
      setCode("");
      setWait(RESEND_WAIT_S);
    });
  }

  function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!sentTo) return;
    setError(null);
    start(async () => {
      const r = await verifyPartnerCodeAction({ email: sentTo, code });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.refresh();
    });
  }

  if (!sentTo) {
    return (
      <div className="gm-auth pt-auth">
        <h1 className="gm-title">{w.title}</h1>
        <p className="gm-sub">{w.sub}</p>
        <div className="gm-card">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              request(email);
            }}
            noValidate
          >
            <div className="gm-field">
              <label htmlFor="pt-email">{w.email}</label>
              <input id="pt-email" type="email" className="gm-input gm-ltr" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus required />
              <p className="gm-hint">{w.minuteHint}</p>
            </div>
            {error && <p className="gm-err" role="alert" style={{ margin: 0 }}>{error}</p>}
            <button type="submit" className="gm-btn block" disabled={pending || !email.trim()}>
              {pending ? w.sending : w.send}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="gm-auth pt-auth">
      <h1 className="gm-title">{w.title}</h1>
      <p className="gm-sub" style={{ marginBottom: 6 }}>{w.sentText}</p>
      <p className="gm-sub">
        <bdi className="pt-ltr" dir="ltr">{sentTo}</bdi>
      </p>
      <div className="gm-card">
        <form onSubmit={verify} noValidate>
          <div className="gm-field">
            <label htmlFor="pt-code">{w.code}</label>
            <input
              id="pt-code"
              className="gm-input gm-ltr gm-code"
              dir="ltr"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              autoFocus
              required
            />
          </div>
          {error && <p className="gm-err" role="alert" style={{ margin: 0 }}>{error}</p>}
          <button type="submit" className="gm-btn block" disabled={pending || !code.trim()}>
            {pending ? w.verifying : w.verify}
          </button>
        </form>
        <p className="gm-sub" style={{ marginTop: 12, marginBottom: 0 }}>
          {w.noMail}{" "}
          <button type="button" className="gm-link gm-linkbtn" onClick={() => request(sentTo)} disabled={pending || wait > 0}>
            {wait > 0 ? w.resendIn(partnerNum(lang, wait)) : w.resend}
          </button>
        </p>
      </div>
      <p className="gm-sub" style={{ textAlign: "center", marginTop: 16 }}>
        <button
          type="button"
          className="gm-link gm-linkbtn"
          onClick={() => {
            setSentTo(null);
            setError(null);
          }}
        >
          {w.changeEmail}
        </button>
      </p>
    </div>
  );
}
