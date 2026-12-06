"use client";

// Warns the owner when WhatsApp reports no payment method on the business account (G-32). Checked once, when the screen opens.
// Shows nothing when the account has a payment method, when the answer does not say, or when the check fails: only a clear
// "no payment method" is shown, so a Meta hiccup never raises a false alarm.

import { useEffect, useState } from "react";

import { useLang } from "@/lib/i18n/client";
import { waPaymentCopy } from "@/lib/whatsapp/billing-copy";
import { loadPaymentStatusAction } from "./actions";

export function PaymentWarning() {
  const c = waPaymentCopy(useLang());
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    loadPaymentStatusAction()
      .then((r) => {
        if (alive && r.ok && r.missing === true) setMissing(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // Checked once, when the screen opens.
  }, []);

  if (!missing) return null;
  return (
    <div className="gm-note warn" dir="auto">
      <strong>{c.title}</strong>
      <p>{c.body}</p>
    </div>
  );
}
