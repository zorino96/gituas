"use client";

import { useEffect, useRef, useState } from "react";

import { formatUsd } from "@/lib/billing/prices";
import { useLang } from "@/lib/i18n/client";
import { OPEN_PAYMENT_WORDS } from "@/lib/i18n/open-payment-words";

/** At least 44 px to tap; each control takes its own line when the two do not fit side by side. */
const CONTROL = { minHeight: 44, flex: "1 1 180px" } as const;

/** A payment that was started and not finished (open-payment.ts): finish it, or copy its link for someone who has a card. */
export function OpenPaymentCard({ name, usd, url }: { name: string; usd: number | null; url: string }) {
  const w = OPEN_PAYMENT_WORDS[useLang()];
  const [copied, setCopied] = useState(false);
  // The clipboard refused (some in-app browsers): the link itself is shown, selected.
  const [manual, setManual] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => { if (manual) field.current?.select(); }, [manual]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setManual(false);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setManual(true);
      field.current?.select(); // already shown by an earlier try
    }
  }

  const [before, after] = w.title.split("{plan}");
  return (
    <div className="gm-card">
      <p className="gm-plan-name kufi">
        {before}
        {name}
        {/* Left to right by itself, so the dollar sign stays in front of the number in Kurdish and Arabic. */}
        {usd != null && <>&nbsp;— <bdi dir="ltr">{formatUsd(usd)}</bdi></>}
        {after}
      </p>
      <p className="gm-sub" style={{ margin: "6px 0 12px" }}>{w.line}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <a className="gm-btn" style={CONTROL} href={url}>
          {w.finish}
        </a>
        <button type="button" className="gm-btn quiet" style={CONTROL} onClick={copy}>
          {copied ? w.copied : w.copy}
        </button>
      </div>
      <span role="status" className="sr-only">{copied ? w.copied : ""}</span>
      {manual && <input ref={field} readOnly dir="ltr" className="gm-input" style={{ marginTop: 8 }} value={url} aria-label={w.copy} onFocus={(e) => e.currentTarget.select()} />}
    </div>
  );
}
