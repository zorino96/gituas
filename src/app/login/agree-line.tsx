"use client";

import Link from "next/link";

import { useT } from "@/lib/i18n/client";

/** Under the sign-up and sign-in buttons: what creating an account agrees to, with both texts one tap away. */
export function AgreeLine() {
  const a = useT().auth.common;
  return (
    <p className="gm-hint" style={{ textAlign: "center", margin: "10px 0 0" }}>
      {a.agreeLead}
      <Link href="/terms" className="gm-link" target="_blank">{a.agreeTerms}</Link>
      {a.agreeAnd}
      <Link href="/privacy" className="gm-link" target="_blank">{a.agreePrivacy}</Link>
    </p>
  );
}
